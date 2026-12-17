import test from 'node:test';
import assert from 'node:assert/strict';
import workerDefault, { createWorker } from '../src/worker.mjs';
import { createMemoryPreviewStore, createPreviewAccessService, PREVIEW_URL_BASE } from '../src/preview-access.mjs';
import { createMemoryRoutingStore } from '../src/host-resolver.mjs';
import { createMemoryCache } from '../src/renderer-assets-seo-cache.mjs';
import { createStore } from '../src/store.mjs';

const HOST = 'sites.chabooksaz.ir';
const SITE = '11111111-1111-4111-8111-111111111111';
const SLUG = 'alphaalpha12';
const OWNER = 'owner';
const title = 'آلفا تست';
const publicPage = () => ({
  site_id: SITE, slug: 'home', title, description: 'توضیح', status: 'published', asset_ids: [],
});
const previewPage = (slug = 'home') => ({
  site_id: SITE, slug, title: slug === 'home' ? title : 'درباره آلفا', description: 'توضیح',
  status: 'draft', asset_ids: [],
});
const siteView = { id: SITE, version: 1, primary_host: HOST };
const pageView = (slug = 'home') => ({ ...previewPage(slug), status: 'published' });

function routingStore() {
  const store = createMemoryRoutingStore();
  store.addSite({
    site_id: SITE, public_slug: SLUG, status: 'active', deleted_at: null, active_release_id: 'rel-pub',
    release: { id: 'rel-pub', site_id: SITE, version_no: 1, status: 'published' },
  });
  store.addPage(SITE, 'rel-pub', 'home', pageView('home'));
  store.addPage(SITE, 'rel-pub', 'about', pageView('about'));
  return store;
}

async function awaitIssue(service) {
  const link = await service.issuePreview({ userId: OWNER, siteId: SITE, releaseId: 'rel-2' });
  return link.preview_url.slice(PREVIEW_URL_BASE.length);
}
function makeWorker(extra = {}) {
  const logs = [];
  const cache = createMemoryCache();
  const setKeys = [];
  const origSet = cache.set.bind(cache);
  cache.set = (k, v) => { setKeys.push(k); origSet(k, v); };
  const clock = extra.clock || { now: new Date('2026-12-16T12:00:00Z') };
  const previewStore = extra.previewStore || createMemoryPreviewStore({
    releases: { [SITE]: [{ release_id: 'rel-2', version_no: 2, status: 'preview_ready' }] },
    memberships: { [`${SITE}|${OWNER}`]: 'owner' },
    assets: { [`${SITE}|rel-2`]: [{ path: 'css/app.css', content_type: 'text/css', body: 'body{}' }] },
  });
  const previewService = extra.previewService || createPreviewAccessService({ store: previewStore, now: () => clock.now });
  const loadPreviewContent = extra.loadPreviewContent || (({ slug }) => ({
    site: { id: SITE, version: 2, primary_host: HOST }, page: previewPage(slug), assets: [],
  }));
  const worker = createWorker({
    routingStore: routingStore(),
    previewStore,
    previewService,
    cache,
    now: () => clock.now,
    allowedHosts: [HOST],
    loadPreviewContent,
    logger: (e) => logs.push(e),
    ...extra.workerOptions,
  });
  const req = (path, opts = {}) => {
    const method = opts.method || 'GET';
    const headers = { ...(opts.headers || {}) };
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'host')) headers.host = HOST;
    return new Request('https://' + HOST + path, {
      method, headers, body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  };
  return { worker, req, logs, cache, setKeys, previewStore, previewService, clock };
}
const call = async (h, path, opts = {}) => {
  const res = await h.worker.fetch(h.req(path, opts));
  const text = await res.text();
  return { res, status: res.status, headers: res.headers, body: text };
};

test('health, API dispatch, host validation, 404 and 405 are safe', async () => {
  const h = makeWorker({ workerOptions: { store: createStore() } });
  const health = await call(h, '/health');
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.body), { ok: true, status: 'ok' });
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await call(h, '/health', { method: 'POST' })).status, 405);
  const api = await call(h, '/api/v1/sites');
  assert.equal(api.status, 401);
  assert.equal(JSON.parse(api.body).error.code, 'unauthenticated');
  assert.equal(api.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await call(h, '/api/v1/nope')).status, 404);
  assert.equal((await call(h, '/not-a-route')).status, 404);
  const wrongHost = await call(h, '/api/v1/sites', { headers: { host: 'evil.example.test' } });
  assert.equal(wrongHost.status, 404);
  const missing = makeWorker({ workerOptions: { app: undefined, store: undefined, env: {} } });
  const noBinding = await call(missing, '/api/v1/ping');
  assert.equal(noBinding.status, 503);
  assert.ok(!noBinding.body.includes('DB') && !noBinding.body.includes('stack'));
  const injectedApp = { async fetch(req) { return new Response(JSON.stringify({ path: new URL(req.url).pathname }), { status: 200, headers: { 'content-type': 'application/json' } }); } };
  const hApp = makeWorker({ workerOptions: { app: injectedApp } });
  const forwarded = await call(hApp, '/api/v1/any/path?x=1');
  assert.equal(forwarded.status, 200);
  assert.equal(JSON.parse(forwarded.body).path, '/api/v1/any/path');
});

test('public /s route renders active site, caches public pages, and hides invalid hosts/slugs identically', async () => {
  const h = makeWorker();
  const first = await call(h, `/s/${SLUG}`);
  assert.equal(first.status, 200);
  assert.ok(first.body.includes(title));
  assert.equal(first.headers.get('x-cache'), 'MISS');
  assert.equal(first.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(first.headers.get('cache-control').startsWith('public'));
  const second = await call(h, `/s/${SLUG}`);
  assert.equal(second.headers.get('x-cache'), 'HIT');
  assert.equal(second.body, first.body);
  const wrongHost = await call(h, `/s/${SLUG}`, { headers: { host: 'evil.example.test' } });
  const unknownSlug = await call(h, '/s/unknownslug123');
  assert.equal(wrongHost.status, 404);
  assert.equal(unknownSlug.status, 404);
  assert.equal(wrongHost.body, unknownSlug.body);
  assert.equal(wrongHost.headers.get('x-content-type-options'), 'nosniff');
  const post = await call(h, `/s/${SLUG}`, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
  const head = await h.worker.fetch(h.req(`/s/${SLUG}`, { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await call(h, `/s/${SLUG}/about`)).status, 200);
  const noResolver = makeWorker({ workerOptions: { routingStore: null, resolver: null, store: undefined, env: {} } });
  const unavailable = await call(noResolver, `/s/${SLUG}`);
  assert.equal(unavailable.status, 503);
  assert.ok(!unavailable.body.includes('findPublicSite') && !unavailable.body.includes('stack'));
});

test('preview /p route is private, uncached, token-bound and expires/revokes safely', async () => {
  const h = makeWorker();
  const token = await awaitIssue(h.previewService);
  const ok = await call(h, `/p/${token}`);
  assert.equal(ok.status, 200);
  assert.ok(ok.body.includes(title));
  assert.ok(ok.headers.get('cache-control').includes('private'));
  assert.ok(ok.headers.get('cache-control').includes('no-store'));
  assert.equal(ok.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.equal(ok.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(ok.headers.get('x-cache'), null);
  assert.equal(h.setKeys.length, 0, 'preview must not write public cache');
  const about = await call(h, `/p/${token}/about`);
  assert.equal(about.status, 200);
  assert.ok(about.body.includes('درباره آلفا'));
  assert.equal(h.setKeys.length, 0);
  const asset = await call(h, `/p/${token}/assets/css/app.css`);
  assert.equal(asset.status, 200);
  assert.equal(asset.body, 'body{}');
  assert.equal(asset.headers.get('content-type'), 'text/css');
  assert.ok(asset.headers.get('cache-control').includes('no-store'));
  assert.equal(asset.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  const invalid = await call(h, `/p/${'0'.repeat(64)}`);
  assert.equal(invalid.status, 404);
  assert.equal(invalid.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.equal(invalid.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(invalid.headers.get('cache-control').includes('no-store'));
  const malformed = await call(h, '/p/not-a-token');
  assert.equal(malformed.status, 404);
  assert.ok(malformed.headers.get('cache-control').includes('no-store'));
  const wrongHost = await call(h, `/p/${token}`, { headers: { host: 'evil.example.test' } });
  assert.equal(wrongHost.status, 404);
  assert.equal(wrongHost.headers.get('referrer-policy'), 'no-referrer');
  const post = await call(h, `/p/${token}`, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
  assert.equal(h.setKeys.length, 0);
  // revoke and expiry both fail closed to identical private 404
  const token2 = await awaitIssue(h.previewService);
  await h.previewService.revokePreview({ userId: OWNER, siteId: SITE, token: token2 });
  assert.equal((await call(h, `/p/${token2}`)).status, 404);
  {
    const token3 = await awaitIssue(h.previewService);
    h.clock.now = new Date('2026-12-20T12:00:00Z');
    const expired = await call(h, `/p/${token3}`);
    assert.equal(expired.status, 404);
    assert.ok(expired.headers.get('cache-control').includes('no-store'));
  }
  const noPreview = makeWorker({ workerOptions: { previewService: null, previewStore: null, store: undefined, env: {} } });
  const unavailable = await call(noPreview, `/p/${'a'.repeat(64)}`);
  assert.equal(unavailable.status, 503);
  assert.ok(unavailable.headers.get('cache-control').includes('no-store'));
});

test('internal errors fail closed without stack/secret/token logs and R2 binding stays optional', async () => {
  const secret = 'TOP_SECRET_VALUE_123';
  const failing = {
    async findPublicSite() { throw new Error(secret); },
    async findPublishedPage() { throw new Error(secret); },
  };
  const h = makeWorker({ workerOptions: { routingStore: failing } });
  const broke = await call(h, `/s/${SLUG}`);
  assert.equal(broke.status, 500);
  assert.ok(!broke.body.includes(secret) && !broke.body.includes('stack'));
  assert.equal(broke.headers.get('x-content-type-options'), 'nosniff');
  const token = 'f'.repeat(64);
  const badPreview = { async resolvePreview() { throw new Error('secret ' + token + ' ' + secret); }, async resolvePreviewAsset() { throw new Error(secret); } };
  const hp = makeWorker({ workerOptions: { previewService: badPreview } });
  const previewFail = await call(hp, `/p/${token}`);
  assert.equal(previewFail.status, 500);
  assert.ok(!previewFail.body.includes(token) && !previewFail.body.includes(secret));
  assert.ok(previewFail.headers.get('cache-control').includes('no-store'));
  assert.ok(previewFail.headers.get('referrer-policy') === 'no-referrer');
  const allLogs = JSON.stringify([...h.logs, ...hp.logs]);
  assert.ok(!allLogs.includes(token) && !allLogs.includes(secret));
  for (const entry of [...h.logs, ...hp.logs]) {
    assert.deepEqual(Object.keys(entry).sort(), ['event', 'method', 'ms', 'route', 'status']);
  }
  const def = await workerDefault.fetch(new Request('https://' + HOST + '/api/v1/ping'), {});
  assert.equal(def.status, 503);
  // Optional R2 binding: used only when present, absent binding still renders asset response.
  const r2Store = createMemoryPreviewStore({
    releases: { [SITE]: [{ release_id: 'rel-2', version_no: 2, status: 'preview_ready' }] },
    memberships: { [`${SITE}|${OWNER}`]: 'owner' },
    assets: { [`${SITE}|rel-2`]: [{ path: 'css/app.css', content_type: 'text/css', body: '', storage_key: 'sites/k/app.css' }] },
  });
  const r2Service = createPreviewAccessService({ store: r2Store, now: () => new Date('2026-12-16T12:00:00Z') });
  const r2Token = await awaitIssue(r2Service);
  const media = { get: async (key) => key === 'sites/k/app.css' ? { arrayBuffer: async () => new TextEncoder().encode('r2-css').buffer } : null };
  const hR2 = makeWorker({ previewStore: r2Store, previewService: r2Service, workerOptions: { env: { MEDIA: media } } });
  const withR2 = await call(hR2, `/p/${r2Token}/assets/css/app.css`);
  assert.equal(withR2.status, 200);
  assert.equal(withR2.body, 'r2-css');
  const hNoR2 = makeWorker({ previewStore: r2Store, previewService: r2Service, workerOptions: { env: {} } });
  const withoutR2 = await call(hNoR2, `/p/${r2Token}/assets/css/app.css`);
  assert.equal(withoutR2.status, 200);
  assert.equal(withoutR2.body, '');
});
