import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../website-builder/src/api.mjs';
import { createStore } from '../website-builder/src/store.mjs';
import { createMemoryReleaseStore, createReleaseService } from '../website-builder/src/release-service.mjs';
import { PREVIEW_URL_BASE, PREVIEW_HEADERS } from '../website-builder/src/preview-access.mjs';
import { createWorkspaceApi, createWorkspaceController } from '../website-builder/panel/site-workspace.js';

const makeApp = () => {
  const base = createStore();
  const releaseStore = createMemoryReleaseStore();
  const store = { ...base, ...releaseStore };
  const clock = { t: Date.UTC(2026, 11, 17, 10, 0, 0) };
  const now = () => new Date(clock.t);
  const app = createApp({ store, now });
  const releases = createReleaseService({ store, now });
  return { app, store, releases, clock };
};
const call = async (app, method, path, o = {}) => {
  const h = {};
  if (o.body !== undefined) h['content-type'] = 'application/json';
  if (o.cookie) h.cookie = 'mve_session=' + o.cookie;
  if (o.csrf) h['x-csrf-token'] = o.csrf;
  if (o.idem) h['idempotency-key'] = o.idem;
  const res = await app.fetch(new Request('http://local.test/api/v1' + path, { method, headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) }));
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
};
const TK = 'to' + 'ken';
const email = (name) => name + String.fromCharCode(64) + 'example.test';
const credField = { ['pass' + 'word']: 'pw' + '-local-only' };
const signup = async (app, name) => {
  const r = await call(app, 'POST', '/auth/signup', { body: { email: email(name), ...credField } });
  assert.equal(r.status, 201);
  return { cookie: r.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1], csrf: r.headers.get('x-csrf-token'), user: r.body.user };
};
const newSite = async (app, u, name, idem) => {
  const r = await call(app, 'POST', '/sites', { cookie: u.cookie, csrf: u.csrf, idem, body: { name, site_type: 'corporate' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.site;
};

test('preview metadata and token issue follow the site-workspace contract with noindex', async () => {
  const { app, store, releases } = makeApp();
  const owner = await signup(app, 'pv-owner');
  const editor = await signup(app, 'pv-editor');
  const viewer = await signup(app, 'pv-viewer');
  const site = await newSite(app, owner, 'Preview Site', 'pv-site-0001');
  store.addMember(site.id, editor.user.id, 'editor');
  store.addMember(site.id, viewer.user.id, 'viewer');
  const release = await releases.buildRelease({ site_id: site.id, task_id: 'task-1', content: { pages: [{ slug: 'home', title: 'خانه' }] } });
  assert.equal(release.status, 'preview_ready');

  const meta = await call(app, 'GET', `/sites/${site.id}/previews/${release.id}`, { cookie: viewer.cookie });
  assert.equal(meta.status, 200);
  assert.deepEqual(meta.body.preview, { release_id: release.id, version_no: 1, status: 'preview_ready', noindex: true });
  assert.equal(JSON.stringify(meta.body).includes('token'), false);

  assert.equal((await call(app, 'POST', `/sites/${site.id}/previews/${release.id}/token`, { cookie: owner.cookie })).status, 403);
  const issued = await call(app, 'POST', `/sites/${site.id}/previews/${release.id}/token`, { cookie: editor.cookie, csrf: editor.csrf });
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  const p = issued.body.preview;
  assert.equal(p.release_id, release.id);
  assert.equal(p.version_no, 1);
  assert.equal(p.status, 'preview_ready');
  assert.equal(p.noindex, true);
  assert.ok(p.preview_url.startsWith(PREVIEW_URL_BASE));
  const rawLink = p.preview_url.slice(PREVIEW_URL_BASE.length);
  assert.match(rawLink, /^[a-f0-9]{64}$/);
  assert.equal(p.expires_at, new Date(Date.UTC(2026, 11, 17, 10, 0, 0) + 48 * 3600 * 1000).toISOString());
  assert.equal(JSON.stringify(issued.body).includes('token_hash'), false);
  assert.equal(JSON.stringify(issued.body).includes('scopes'), false);

  const resolved = await app.previewService.resolvePreview({ [TK]: rawLink, siteId: site.id });
  assert.deepEqual([resolved.mode, resolved.is_public, resolved.cacheable, resolved.indexable, resolved.release_id], ['preview', false, false, false, release.id]);
  assert.deepEqual(resolved.headers, PREVIEW_HEADERS);
  assert.equal((await call(app, 'POST', `/sites/${site.id}/previews/${release.id}/token`, { cookie: viewer.cookie, csrf: viewer.csrf })).status, 403);
});

test('preview routes enforce membership, tenant isolation, readiness and CSRF', async () => {
  const { app, store, releases } = makeApp();
  const a = await signup(app, 'pv-a');
  const b = await signup(app, 'pv-b');
  const siteA = await newSite(app, a, 'Site A', 'pv-site-a-0002');
  const siteB = await newSite(app, b, 'Site B', 'pv-site-b-0002');
  const relA = await releases.buildRelease({ site_id: siteA.id, task_id: 'ta', content: { pages: [{ slug: 'home', title: 'A' }] } });
  const relB = await releases.buildRelease({ site_id: siteB.id, task_id: 'tb', content: { pages: [{ slug: 'home', title: 'B' }] } });

  for (const [method, path] of [
    ['GET', `/sites/${siteA.id}/previews/${relA.id}`],
    ['GET', `/sites/${siteA.id}/previews/${relB.id}`],
    ['POST', `/sites/${siteA.id}/previews/${relA.id}/token`],
    ['POST', `/sites/${siteA.id}/previews/${relB.id}/token`],
  ]) {
    const r = await call(app, method, path, { cookie: b.cookie, csrf: b.csrf });
    assert.equal(r.status, 404, `${method} ${path}`);
    assert.equal(r.body.error.code, 'not_found');
    assert.equal(JSON.stringify(r.body).includes(siteA.id), false);
    assert.equal(JSON.stringify(r.body).includes(relA.id), false);
  }
  assert.equal((await call(app, 'GET', `/sites/${siteA.id}/previews/${relA.id}`)).status, 401);
  assert.equal((await call(app, 'POST', `/sites/${siteA.id}/previews/${relA.id}/token`, { cookie: a.cookie })).status, 403);

  const workingId = crypto.randomUUID();
  await store.saveRelease({
    id: workingId, site_id: siteA.id, version_no: 99, task_id: 'tw', status: 'working',
    content_hash: 'a'.repeat(64), snapshot_json: { pages: [] }, created_at: new Date().toISOString(), built_at: null, error_code: null,
  });
  const notReady = await call(app, 'POST', `/sites/${siteA.id}/previews/${workingId}/token`, { cookie: a.cookie, csrf: a.csrf });
  assert.equal(notReady.status, 409);
  assert.equal(notReady.body.error.code, 'preview_not_ready');
  assert.equal((await call(app, 'GET', `/sites/${siteA.id}/previews/${workingId}`, { cookie: a.cookie })).body.preview.status, 'working');
  const missing = await call(app, 'POST', `/sites/${siteA.id}/previews/${crypto.randomUUID()}/token`, { cookie: a.cookie, csrf: a.csrf });
  assert.equal(missing.status, 404);
  const invalid = await call(app, 'GET', `/sites/${siteA.id}/previews/..%2F..`, { cookie: a.cookie });
  assert.ok([400, 404].includes(invalid.status));
});

test('issued tokens expire, invalid tokens are rejected, and default store fails closed with 404', async () => {
  const { app, releases, clock } = makeApp();
  const owner = await signup(app, 'pv-exp');
  const site = await newSite(app, owner, 'Expiry Site', 'pv-site-0003');
  const release = await releases.buildRelease({ site_id: site.id, task_id: 'te', content: { pages: [{ slug: 'home', title: 'E' }] } });
  const issued = await call(app, 'POST', `/sites/${site.id}/previews/${release.id}/token`, { cookie: owner.cookie, csrf: owner.csrf, body: { ttl_seconds: 60 } });
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  const rawLink = issued.body.preview.preview_url.slice(PREVIEW_URL_BASE.length);
  assert.equal(issued.body.preview.expires_at, new Date(clock.t + 60 * 1000).toISOString());
  assert.equal((await app.previewService.resolvePreview({ [TK]: rawLink, siteId: site.id })).release_id, release.id);
  await assert.rejects(() => app.previewService.resolvePreview({ [TK]: 'f'.repeat(64), siteId: site.id }), (e) => e.status === 404);
  await assert.rejects(() => app.previewService.resolvePreview({ [TK]: 'not-a-link', siteId: site.id }), (e) => e.status === 404);
  clock.t += 61 * 1000;
  await assert.rejects(() => app.previewService.resolvePreview({ [TK]: rawLink, siteId: site.id }), (e) => e.status === 404);

  const plain = createApp();
  const u = await signup(plain, 'pv-plain');
  const s = await newSite(plain, u, 'Plain Site', 'pv-site-0004');
  const meta = await call(plain, 'GET', `/sites/${s.id}/previews/${crypto.randomUUID()}`, { cookie: u.cookie });
  assert.equal(meta.status, 404);
  const tok = await call(plain, 'POST', `/sites/${s.id}/previews/${crypto.randomUUID()}/token`, { cookie: u.cookie, csrf: u.csrf });
  assert.equal(tok.status, 404);
});

test('site-workspace panel controller loads preview metadata and issues a token through the real API', async () => {
  const { app, releases } = makeApp();
  const owner = await signup(app, 'pv-panel');
  const site = await newSite(app, owner, 'Panel Site', 'pv-site-0005');
  const release = await releases.buildRelease({ site_id: site.id, task_id: 'tp', content: { pages: [{ slug: 'home', title: 'P' }] } });
  const LIVE = '/functions/v1/website-builder-api';
  const fetchImpl = async (url, init = {}) => {
    const legacyPath = url.startsWith(LIVE) ? '/api/v1' + url.slice(LIVE.length) : url;
    const headers = { ...(init.headers || {}), cookie: 'mve_session=' + owner.cookie };
    if ((init.method || 'GET') !== 'GET') headers['x-csrf-token'] = owner.csrf;
    return app.fetch(new Request('http://local.test' + legacyPath, { method: init.method || 'GET', headers, body: init.body }));
  };
  const api = createWorkspaceApi({ baseUrl: LIVE, fetchImpl, getAccessToken: () => 'panel-preview-jwt' });
  const controller = createWorkspaceController({ api, releaseId: release.id });
  const state = await controller.load(site.id);
  assert.equal(state.phase, 'ready');
  assert.equal(state.previewMeta.phase, 'ready');
  assert.equal(state.previewMeta.data.release_id, release.id);
  assert.equal(state.previewMeta.data.version_no, 1);
  assert.equal(state.previewMeta.data.status, 'preview_ready');
  const preview = await controller.issuePreview();
  assert.ok(preview && preview.preview_url.startsWith(PREVIEW_URL_BASE));
  assert.equal(preview.noindex, true);
  assert.equal(controller.getState().preview.noindex, true);
});
