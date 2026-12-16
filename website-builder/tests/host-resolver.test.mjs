import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostResolver, createMemoryRoutingStore } from '../src/host-resolver.mjs';
const HOST = 'sites.chabooksaz.ir';
const site = (id, slug, status = 'active', releaseStatus = 'published') => ({
  site_id: id, public_slug: slug, status, deleted_at: null,
  active_release_id: id + '-rel', release: { id: id + '-rel', site_id: id, version_no: 3, status: releaseStatus },
});
function setup() {
  const store = createMemoryRoutingStore();
  store.addSite(site('00000000-0000-4000-8000-000000000001', 'slugaaaaaaaaaaaa'));
  store.addSite(site('00000000-0000-4000-8000-000000000002', 'slugbbbbbbbbbbbb'));
  store.addPage('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001-rel', 'home', { site_id: '00000000-0000-4000-8000-000000000001', status: 'published' });
  store.addPage('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001-rel', 'about', { site_id: '00000000-0000-4000-8000-000000000001', status: 'published' });
  store.addPage('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002-rel', 'home', { site_id: '00000000-0000-4000-8000-000000000002', status: 'published' });
  const resolver = createHostResolver({ store });
  return { store, resolver };
}
test('two sites resolve to separate site_id, release and cache keys', async () => {
  const { resolver } = setup();
  const a = await resolver.resolve({ host: HOST, path: '/s/slugaaaaaaaaaaaa' });
  const b = await resolver.resolve({ host: HOST.toUpperCase() + ':443', path: '/s/slugbbbbbbbbbbbb/?utm=1', method: 'HEAD' });
  assert.equal(a.type, 'page');
  assert.equal(a.site_id, '00000000-0000-4000-8000-000000000001');
  assert.equal(a.page_slug, 'home');
  assert.equal(a.release_id, a.site_id + '-rel');
  assert.equal(b.site_id, '00000000-0000-4000-8000-000000000002');
  assert.notEqual(a.cache_key, b.cache_key);
  const about = await resolver.resolve({ host: HOST, path: '/s/slugaaaaaaaaaaaa/about' });
  assert.equal(about.page_slug, 'about');
  assert.equal(about.site_id, a.site_id);
  assert.ok(about.cache_key.includes(a.site_id + '-rel'));
});
test('unknown host, bad slug, traversal and inactive site return identical 404 without leaks', async () => {
  const { store, resolver } = setup();
  let calls = 0;
  const orig = store.findPublicSite;
  store.findPublicSite = async (s) => { calls += 1; return orig(s); };
  const badInputs = [
    { host: 'evil.example.test', path: '/s/slugaaaaaaaaaaaa' },
    { host: HOST, path: '/s/../s/slugaaaaaaaaaaaa' },
    { host: HOST, path: '/s/slugaaaaaaaaaaaa/%2e%2e/slugbbbbbbbbbbbb' },
    { host: HOST, path: '/s/slugaaaaaaaaaaaa/%2f' },
    { host: HOST, path: '/s/slugaaaaaaaaaaaa/..%5c' },
    { host: HOST, path: '/s/slugaaaaaaaaaaaa/%00' },
    { host: HOST, path: '/s/bad' },
    { host: HOST, path: '/api/v1/sites' },
    { host: HOST, path: '/health' },
  ];
  for (const input of badInputs) {
    const r = await resolver.resolve(input);
    assert.deepEqual(r, { type: 'not_found', cacheable: false }, JSON.stringify(input));
  }
  assert.equal(calls, 0);
  const hidden = await resolver.resolve({ host: HOST, path: '/s/unknownslug12345' });
  assert.deepEqual(hidden, { type: 'not_found', cacheable: false });
  store.addSite(site('00000000-0000-4000-8000-000000000003', 'slugcccccccccccc', 'archived'));
  assert.deepEqual(await resolver.resolve({ host: HOST, path: '/s/slugcccccccccccc' }), { type: 'not_found', cacheable: false });
  store.addSite(site('00000000-0000-4000-8000-000000000004', 'slugdddddddddddd', 'active', 'preview'));
  assert.deepEqual(await resolver.resolve({ host: HOST, path: '/s/slugdddddddddddd' }), { type: 'not_found', cacheable: false });
  store.addPage('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002-rel', 'secret', { site_id: '00000000-0000-4000-8000-000000000002', status: 'draft' });
  assert.deepEqual(await resolver.resolve({ host: HOST, path: '/s/slugbbbbbbbbbbbb/secret' }), { type: 'not_found', cacheable: false });
});
test('preview route stays independent and never calls public site lookup', async () => {
  const { store, resolver } = setup();
  let calls = 0;
  const orig = store.findPublicSite;
  store.findPublicSite = async (s) => { calls += 1; return orig(s); };
  const preview = await resolver.resolve({ host: HOST, path: '/preview/abcdef1234567890/preview-id/home' });
  assert.deepEqual(preview, { type: 'preview', cacheable: false });
  assert.equal(calls, 0);
  assert.deepEqual(await resolver.resolve({ host: HOST, path: '/s/slugaaaaaaaaaaaa/preview/x' }).then((r) => r.type), 'not_found');
  assert.equal(calls, 1);
  assert.deepEqual(await resolver.resolve({ host: HOST, path: '/preview' }), { type: 'preview', cacheable: false });
  assert.equal((await resolver.resolve({ host: HOST, path: '/s/slugaaaaaaaaaaaa', method: 'POST' })).type, 'method_not_allowed');
});
