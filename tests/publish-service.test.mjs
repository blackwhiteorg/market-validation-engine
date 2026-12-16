import test from 'node:test';
import assert from 'node:assert/strict';
import { PublishError, createMemoryPublishStore, createPublishService, DEFAULT_APPROVAL_TTL_SECONDS } from '../website-builder/src/publish-service.mjs';

const SITE_A = '00000000-0000-4000-8000-0000000000a1';
const SITE_B = '00000000-0000-4000-8000-0000000000b2';
const OWNER = 'owner-a', EDITOR = 'editor-a', OTHER = 'owner-b';
const H1 = '1'.repeat(64), H2 = '2'.repeat(64);
const rel = (id, version_no, status, content_hash = H1, site_id = SITE_A) => ({ id, site_id, version_no, status, content_hash, snapshot_json: { pages: [] } });
function setup({ live = {} } = {}) {
  let clock = new Date('2026-12-16T06:00:00Z');
  const store = createMemoryPublishStore({
    releases: {
      [SITE_A]: [rel('r1', 1, 'published', H1), rel('r2', 2, 'preview_ready', H2), rel('r3', 3, 'preview_ready', H1)],
      [SITE_B]: [rel('rb', 1, 'preview_ready', H1, SITE_B)],
    },
    memberships: { [`${SITE_A}|${OWNER}`]: 'owner', [`${SITE_A}|${EDITOR}`]: 'editor', [`${SITE_B}|${OTHER}`]: 'owner' },
    live: { [SITE_A]: 'r1', ...live },
  });
  const service = createPublishService({ store, now: () => clock });
  return { store, service, setNow: (v) => { clock = new Date(v); } };
}
const eq = (a, b) => assert.deepEqual(a, b);

test('only owner can approve; approval is bound to site, release, version and hash', async () => {
  const { service } = setup();
  await assert.rejects(() => service.createApproval({ userId: EDITOR, siteId: SITE_A, releaseId: 'r2' }), (e) => e.status === 403);
  await assert.rejects(() => service.createApproval({ userId: OTHER, siteId: SITE_A, releaseId: 'r2' }), (e) => e.status === 404);
  await assert.rejects(() => service.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'missing' }), (e) => e.status === 404);
  const approval = await service.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'r2' });
  eq([approval.site_id, approval.release_id, approval.release_version_no, approval.content_hash, approval.approved_by, approval.status], [SITE_A, 'r2', 2, H2, OWNER, 'active']);
  eq(approval.expires_at, new Date(Date.parse('2026-12-16T06:00:00Z') + DEFAULT_APPROVAL_TTL_SECONDS * 1000).toISOString());
  await assert.rejects(() => service.getApproval({ userId: EDITOR, siteId: SITE_A, approvalId: approval.approval_id }), (e) => e.status === 403);
  await assert.rejects(() => service.getApproval({ userId: OWNER, siteId: SITE_B, approvalId: approval.approval_id }), (e) => e.status === 404);
});

test('publish atomically swaps live pointer, supersedes old release and blocks double publish', async () => {
  const { store, service } = setup();
  const approval = await service.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'r2' });
  const res = await service.publish({ userId: OWNER, siteId: SITE_A, approvalId: approval.approval_id });
  eq([res.published, res.release_id, res.previous_release_id, res.previous_status, res.version_no], [true, 'r2', 'r1', 'superseded', 2]);
  eq(await service.getLive(SITE_A).then((x) => [x.release_id, x.status]), ['r2', 'published']);
  eq((await store.getRelease(SITE_A, 'r1')).status, 'superseded');
  eq((await store.getApproval(approval.approval_id)).status, 'used');
  eq(store.deployments.length, 1);
  eq([store.deployments[0].previous_release_id, store.deployments[0].release_id], ['r1', 'r2']);
  assert.ok(store.events.some((e) => e.event_type === 'release.published' && e.release_id === 'r2' && e.previous_release_id === 'r1'));
  // Same approval cannot publish twice and pointer stays on r2.
  await assert.rejects(() => service.publish({ userId: OWNER, siteId: SITE_A, approvalId: approval.approval_id }), (e) => e.status === 409 && e.code === 'already_published');
  await assert.rejects(() => service.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'r2' }), (e) => e.code === 'release_not_publishable');
  assert.equal(await store.getLivePointer(SITE_A), 'r2');
  eq((await store.getRelease(SITE_A, 'r1')).status, 'superseded');
});

test('mismatched, expired, revoked and wrong-site approvals cannot publish', async () => {
  const { store, service, setNow } = setup();
  const a2 = await service.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'r2' });
  // Tamper release content hash after approval -> mismatch.
  await assert.rejects(() => service.publish({ userId: OTHER, siteId: SITE_A, approvalId: a2.approval_id }), (e) => e.status === 404);
  await assert.rejects(() => service.publish({ userId: OWNER, siteId: SITE_B, approvalId: a2.approval_id }), (e) => e.status === 404);
  // Revoked approval.
  const rv = await service.revokeApproval({ userId: OWNER, siteId: SITE_A, approvalId: a2.approval_id });
  eq(rv.revoked, true);
  await assert.rejects(() => service.publish({ userId: OWNER, siteId: SITE_A, approvalId: a2.approval_id }), (e) => e.status === 409 && e.code === 'approval_revoked');
  // Expired approval.
  const a3 = await service.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'r3', ttlSeconds: 60 });
  setNow('2026-12-16T06:01:01Z');
  await assert.rejects(() => service.publish({ userId: OWNER, siteId: SITE_A, approvalId: a3.approval_id }), (e) => e.status === 409 && e.code === 'approval_expired');
  assert.equal(await store.getLivePointer(SITE_A), 'r1');
  // Release changed after approval: content hash mismatch via tampered store record.
  const liveStore = createMemoryPublishStore({
    releases: { [SITE_A]: [rel('r1', 1, 'published', H1), rel('r2', 2, 'preview_ready', H2)] },
    memberships: { [`${SITE_A}|${OWNER}`]: 'owner' }, live: { [SITE_A]: 'r1' },
  });
  const svc2 = createPublishService({ store: liveStore });
  const ap = await svc2.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'r2' });
  liveStore.mutateReleaseForTest(SITE_A, 'r2', { content_hash: H1 });
  await assert.rejects(() => svc2.publish({ userId: OWNER, siteId: SITE_A, approvalId: ap.approval_id }), (e) => e.status === 409 && e.code === 'approval_mismatch');
  eq([await liveStore.getLivePointer(SITE_A), (await liveStore.getRelease(SITE_A, 'r2')).status], ['r1', 'preview_ready']);
});

test('concurrent publishes allow exactly one winner and leave one live release', async () => {
  const { store, service } = setup();
  const a2 = await service.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'r2' });
  const a3 = await service.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'r3' });
  const results = await Promise.allSettled([
    service.publish({ userId: OWNER, siteId: SITE_A, approvalId: a2.approval_id }),
    service.publish({ userId: OWNER, siteId: SITE_A, approvalId: a3.approval_id }),
  ]);
  const ok = results.filter((r) => r.status === 'fulfilled');
  const failed = results.filter((r) => r.status === 'rejected');
  assert.equal(ok.length, 1);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].reason.status, 409);
  assert.ok(['already_published', 'concurrent_publish'].includes(failed[0].reason.code), failed[0].reason.code);
  const live = await service.getLive(SITE_A);
  eq(live.release_id, ok[0].value.release_id);
  const all = await store.listReleases(SITE_A);
  assert.equal(all.filter((r) => r.status === 'published').length, 1);
  assert.equal(all.filter((r) => r.status === 'superseded').length, 1);
  assert.equal(store.deployments.length, 1);
});

test('failed atomic publish keeps previous release and pointer untouched', async () => {
  const { store, service } = setup();
  const approval = await service.createApproval({ userId: OWNER, siteId: SITE_A, releaseId: 'r2' });
  store.failPublishForTest = () => true;
  await assert.rejects(() => service.publish({ userId: OWNER, siteId: SITE_A, approvalId: approval.approval_id }), (e) => e instanceof PublishError && e.status === 500 && e.code === 'publish_failed');
  eq([await store.getLivePointer(SITE_A), (await store.getRelease(SITE_A, 'r1')).status, (await store.getRelease(SITE_A, 'r2')).status], ['r1', 'published', 'preview_ready']);
  eq((await store.getApproval(approval.approval_id)).status, 'active');
  assert.equal(store.deployments.length, 0);
  store.failPublishForTest = null;
  const res = await service.publish({ userId: OWNER, siteId: SITE_A, approvalId: approval.approval_id });
  eq([res.release_id, res.previous_release_id], ['r2', 'r1']);
});
