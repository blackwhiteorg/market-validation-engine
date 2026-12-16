import test from 'node:test';
import assert from 'node:assert/strict';
import { ReleaseError, createMemoryReleaseStore, createReleaseService } from '../src/release-service.mjs';
const SITE_A = '00000000-0000-4000-8000-000000000001';
const SITE_B = '00000000-0000-4000-8000-000000000002';
const content = (overrides = {}) => ({
  pages: [{ slug: 'home', title: 'خانه', content_json: { heading: 'سلام' } }],
  settings: { site_title: 'نمونه', nested: { a: 1, b: 2 } },
  modules: [{ module_key: 'hero', enabled: true, config_json: { text: 'x' } }],
  media: [{ media_id: 'm1', sha256: 'a'.repeat(64) }],
  ...overrides,
});
function setup(opts = {}) {
  const store = createMemoryReleaseStore();
  const service = createReleaseService({ store, now: () => new Date('2026-12-16T06:00:00.000Z'), ...opts });
  return { store, service };
}
test('builds versioned snapshots with deterministic content hash and unique ids', async () => {
  const { service } = setup();
  const r1 = await service.buildRelease({ site_id: SITE_A, task_id: 'task-1', content: content() });
  const r2 = await service.buildRelease({
    site_id: SITE_A, task_id: 'task-2',
    content: { media: content().media, modules: content().modules, settings: { nested: { b: 2, a: 1 }, site_title: 'نمونه' }, pages: content().pages },
  });
  assert.equal(r1.version_no, 1);
  assert.equal(r2.version_no, 2);
  assert.notEqual(r1.id, r2.id);
  assert.match(r1.content_hash, /^[a-f0-9]{64}$/);
  assert.equal(r1.content_hash, r2.content_hash);
  assert.equal(r1.status, 'preview_ready');
  assert.equal(r1.task_id, 'task-1');
  const changed = await service.buildRelease({ site_id: SITE_A, task_id: 'task-3', content: content({ settings: { site_title: 'دیگر' } }) });
  assert.notEqual(changed.content_hash, r1.content_hash);
  assert.equal(changed.version_no, 3);
  const taskReleases = await service.listTaskReleases(SITE_A, 'task-1');
  assert.deepEqual(taskReleases.map((r) => r.id), [r1.id]);
});
test('snapshot is immutable from outside and build failure never changes live pointer', async () => {
  const { store, service } = setup();
  const first = await service.buildRelease({ site_id: SITE_A, task_id: 't1', content: content() });
  await store.setLivePointer(SITE_A, first.id);
  first.snapshot_json.pages[0].title = 'hacked';
  first.content_hash = '0'.repeat(64);
  const got = await service.getRelease(SITE_A, first.id);
  assert.equal(got.snapshot_json.pages[0].title, 'خانه');
  assert.match(got.content_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(got.content_hash, '0'.repeat(64));
  await assert.rejects(
    service.buildRelease({ site_id: SITE_A, task_id: 't2', content: content({ settings: { site_title: 'bad' } }), build: async () => { throw new Error('secret=topsecret failure'); } }),
    (err) => err instanceof ReleaseError && err.status === 422 && err.code === 'build_failed' && !err.message.includes('topsecret'),
  );
  const live = await service.getLive(SITE_A);
  assert.equal(live.id, first.id);
  assert.equal(live.version_no, 1);
  const failed = await store.listReleases(SITE_A);
  const failedRelease = failed.find((r) => r.task_id === 't2');
  assert.equal(failedRelease.status, 'working');
  assert.equal(failedRelease.error_code, 'build_failed');
  assert.ok(!JSON.stringify(store.events).includes('topsecret'));
  assert.ok(store.events.some((e) => e.event_type === 'release.build_failed'));
});
test('releases are isolated by site_id and reject secret-like content', async () => {
  const { service } = setup();
  const a = await service.buildRelease({ site_id: SITE_A, task_id: 't1', content: content() });
  await assert.rejects(service.getRelease(SITE_B, a.id), (err) => err.status === 404 && err.code === 'not_found');
  assert.deepEqual(await service.listTaskReleases(SITE_B, 't1'), []);
  await assert.rejects(service.buildRelease({ site_id: SITE_A, task_id: 't2', content: content({ settings: { api_key: 'x' } }) }), (err) => err.status === 422 && err.code === 'validation_failed');
});
