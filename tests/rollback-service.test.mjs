import test from 'node:test';
import assert from 'node:assert/strict';
import { RollbackError, ROLLBACK_EVENT, redactReason, createMemoryRollbackStore, createRollbackService } from '../website-builder/src/rollback-service.mjs';

const SITE_A = '00000000-0000-4000-8000-0000000000a1';
const SITE_B = '00000000-0000-4000-8000-0000000000b2';
const OWNER_A = 'owner-a', EDITOR_A = 'editor-a', OWNER_B = 'owner-b';
const T = (id, version_no, status, published_at = null, site_id = SITE_A) => ({ id, site_id, version_no, status, content_hash: String(version_no).padStart(64, 'a'), published_at });
function setup() {
  let clock = new Date('2026-12-16T16:00:00Z');
  const store = createMemoryRollbackStore({
    releases: {
      [SITE_A]: [T('r1', 1, 'superseded', '2026-12-01T00:00:00Z'), T('r2', 2, 'rolled_back', '2026-12-10T00:00:00Z'), T('r3', 3, 'published', '2026-12-16T00:00:00Z'), T('r4', 4, 'preview_ready')],
      [SITE_B]: [T('rb1', 1, 'published', '2026-12-16T00:00:00Z', SITE_B), T('rb2', 2, 'preview_ready', null, SITE_B)],
    },
    memberships: { [`${SITE_A}|${OWNER_A}`]: 'owner', [`${SITE_A}|${EDITOR_A}`]: 'editor', [`${SITE_B}|${OWNER_B}`]: 'owner' },
    live: { [SITE_A]: 'r3', [SITE_B]: 'rb1' },
  });
  const service = createRollbackService({ store, now: () => clock });
  return { store, service, setNow: (v) => { clock = new Date(v); } };
}
const eq = (a, b) => assert.deepEqual(a, b);

test('owner rolls back atomically to a previously healthy release with actor/action/time/reason', async () => {
  const { store, service } = setup();
  const res = await service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r2', reason: 'خطای نسخه ۳ در صفحه اصلی' });
  eq([res.rolled_back, res.from_release_id, res.to_release_id, res.version_no], [true, 'r3', 'r2', 2]);
  eq(await service.getLive(SITE_A).then((x) => [x.release_id, x.status]), ['r2', 'published']);
  eq([(await store.getRelease(SITE_A, 'r3')).status, (await store.getRelease(SITE_A, 'r2')).status], ['rolled_back', 'published']);
  const audit = await service.listAudit({ userId: OWNER_A, siteId: SITE_A });
  assert.equal(audit.length, 1);
  eq([audit[0].action, audit[0].actor_id, audit[0].from_release_id, audit[0].to_release_id], [ROLLBACK_EVENT, OWNER_A, 'r3', 'r2']);
  assert.equal(audit[0].at, '2026-12-16T16:00:00.000Z');
  assert.match(audit[0].event_id, /^[0-9a-f-]{36}$/);
  eq([store.deployments.at(-1).rollback_of_release_id, store.deployments.at(-1).previous_release_id], ['r2', 'r3']);
});

test('non-owner, cross-site, unpublished and live-target rollbacks are rejected', async () => {
  const { store, service } = setup();
  await assert.rejects(() => service.rollback({ userId: EDITOR_A, siteId: SITE_A, releaseId: 'r2', reason: 'دلیل تست' }), (e) => e.status === 403);
  await assert.rejects(() => service.rollback({ userId: OWNER_B, siteId: SITE_A, releaseId: 'r2', reason: 'دلیل تست' }), (e) => e.status === 404);
  await assert.rejects(() => service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'rb1', reason: 'دلیل تست' }), (e) => e.status === 404);
  await assert.rejects(() => service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r4', reason: 'دلیل تست' }), (e) => e.status === 409 && e.code === 'rollback_not_allowed');
  await assert.rejects(() => service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r3', reason: 'دلیل تست' }), (e) => e.status === 409 && e.code === 'already_live');
  await assert.rejects(() => service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r2', reason: 'x' }), (e) => e.status === 400);
  await assert.rejects(() => service.listAudit({ userId: EDITOR_A, siteId: SITE_A }), (e) => e.status === 403);
  eq([await store.getLivePointer(SITE_A), (await store.getRelease(SITE_A, 'r3')).status], ['r3', 'published']);
});

test('audit reason and output redact PII and secrets; cross-site data is isolated', async () => {
  const { store, service } = setup();
  const reason = 'خطا برای user@example.test یا 09121234567 https://x.example.test token=secret-abc ' + 'a'.repeat(40);
  const res = await service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r2', reason });
  const dump = JSON.stringify({ res, audit: await service.listAudit({ userId: OWNER_A, siteId: SITE_A }) });
  for (const raw of ['user@example.test', '09121234567', 'x.example.test', 'secret-abc', 'a'.repeat(40)]) {
    assert.equal(dump.includes(raw), false, raw);
  }
  assert.ok(dump.includes('[redacted-email]') && dump.includes('[redacted-secret]'));
  assert.equal(redactReason('ok').length, 2);
  // Site B is untouched and its owner cannot read site A audit events.
  eq([await store.getLivePointer(SITE_B), (await store.getRelease(SITE_B, 'rb1')).status, (await store.getRelease(SITE_B, 'rb2')).status], ['rb1', 'published', 'preview_ready']);
  await assert.rejects(() => service.listAudit({ userId: OWNER_B, siteId: SITE_A }), (e) => e.status === 404);
  eq((await service.listAudit({ userId: OWNER_B, siteId: SITE_B })).length, 0);
  eq(store.events.filter((e) => e.site_id === SITE_B).length, 0);
});

test('failed rollback keeps previous live release and audit empty; retry succeeds', async () => {
  const { store, service } = setup();
  store.failRollbackForTest = () => true;
  await assert.rejects(() => service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r2', reason: 'شکست تزریقی' }), (e) => e instanceof RollbackError && e.status === 500 && e.code === 'rollback_failed');
  eq([await store.getLivePointer(SITE_A), (await store.getRelease(SITE_A, 'r3')).status, (await store.getRelease(SITE_A, 'r2')).status], ['r3', 'published', 'rolled_back']);
  eq([(await service.listAudit({ userId: OWNER_A, siteId: SITE_A })).length, store.deployments.length], [0, 0]);
  eq(await store.getLivePointer(SITE_B), 'rb1');
  store.failRollbackForTest = null;
  const res = await service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r2', reason: 'پس از رفع خطا' });
  eq([res.to_release_id, await store.getLivePointer(SITE_A)], ['r2', 'r2']);
});

test('concurrent rollbacks allow only one winner and stale expected pointer is rejected', async () => {
  const { store, service } = setup();
  const results = await Promise.allSettled([
    service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r2', reason: 'بازگشت به نسخه دو', expectedLiveId: 'r3' }),
    service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r1', reason: 'بازگشت به نسخه یک', expectedLiveId: 'r3' }),
  ]);
  const ok = results.filter((r) => r.status === 'fulfilled');
  const bad = results.filter((r) => r.status === 'rejected');
  eq([ok.length, bad.length], [1, 1]);
  assert.equal(bad[0].reason.status, 409);
  const live = await service.getLive(SITE_A);
  eq(live.release_id, ok[0].value.to_release_id);
  const all = await store.listReleases(SITE_A);
  eq(all.filter((r) => r.status === 'published').length, 1);
  eq((await service.listAudit({ userId: OWNER_A, siteId: SITE_A })).length, 1);
  await assert.rejects(() => service.rollback({ userId: OWNER_A, siteId: SITE_A, releaseId: 'r1', reason: 'اشاره‌گر قدیمی', expectedLiveId: 'r3' }), (e) => e.status === 409 && e.code === 'concurrent_change');
});
