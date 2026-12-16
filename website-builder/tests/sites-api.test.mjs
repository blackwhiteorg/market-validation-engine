import test from 'node:test';
import assert from 'node:assert/strict';
import { createSitesApi, hashToken } from '../src/sites-api.mjs';
const cp = (v) => JSON.parse(JSON.stringify(v));
const call = async (api, method, path, o = {}) => {
  const h = {};
  if (o.body !== undefined) h['content-type'] = 'application/json';
  if (o.cookie) h.cookie = 'mve_session=' + o.cookie;
  if (o.csrf) h['x-csrf-token'] = o.csrf;
  const r = await api.fetch(new Request('http://local.test/api/v1' + path, { method, headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) }));
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
};
function makeStore() {
  const users = new Map(), sessions = new Map(), sites = new Map(), members = new Map(), settings = new Map(), pages = new Map();
  const k = (s, i) => s + '|' + i, iso = () => new Date().toISOString();
  const ord = (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);
  return {
    sites, pages,
    createUser() { const u = { id: crypto.randomUUID(), created_at: iso() }; users.set(u.id, u); return cp(u); },
    createSession(h, u, csrf, exp) { sessions.set(h, { user_id: u, csrf, expires_at: exp }); },
    getSession(h) { return cp(sessions.get(h)); },
    getUser(id) { return cp(users.get(id)); },
    addMember(s, u, r) { members.set(k(s, u), r); },
    membership(s, u) { return members.get(k(s, u)) || null; },
    createSite(ownerId, name, site_type) { const t = iso(), id = crypto.randomUUID(); const s = { id, name, site_type, public_slug: 'site-' + id.slice(0, 8), status: 'draft', created_at: t, updated_at: t, deleted_at: null }; sites.set(id, s); members.set(k(id, ownerId), 'owner'); settings.set(id, { settings_json: {}, version: 1, updated_at: t }); return cp(s); },
    listSitesForUser(u) { const out = []; for (const s of sites.values()) if (!s.deleted_at && members.get(k(s.id, u))) out.push({ ...s, role: members.get(k(s.id, u)) }); return out.sort(ord).map(cp); },
    getSite(id) { const s = sites.get(id); return s && !s.deleted_at ? cp(s) : null; },
    updateSite(id, p) { const s = sites.get(id); if (!s || s.deleted_at) return null; Object.assign(s, p, { updated_at: iso() }); return cp(s); },
    softDeleteSite(id) { const s = sites.get(id); if (!s || s.deleted_at) return false; s.deleted_at = s.updated_at = iso(); s.status = 'archived'; return true; },
    getSettings(s) { return cp(settings.get(s)); },
    setSettings(s, json, version) { const v = { settings_json: cp(json), version, updated_at: iso() }; settings.set(s, v); return cp(v); },
    listPages(s) { return [...pages.values()].filter((p) => p.site_id === s && !p.deleted_at).sort(ord).map(cp); },
    getPage(s, id) { const p = pages.get(k(s, id)); return p && !p.deleted_at && p.site_id === s ? cp(p) : null; },
    createPage(s, d) { const t = iso(), id = crypto.randomUUID(); const p = { id, site_id: s, slug: d.slug, title: d.title, content_json: cp(d.content_json), status: d.status || 'draft', version: 1, created_at: t, updated_at: t, deleted_at: null }; pages.set(k(s, id), p); return cp(p); },
    updatePage(s, id, p) { const x = pages.get(k(s, id)); if (!x || x.deleted_at || x.site_id !== s) return null; Object.assign(x, p, { version: x.version + 1, updated_at: iso() }); return cp(x); },
    softDeletePage(s, id) { const x = pages.get(k(s, id)); if (!x || x.deleted_at || x.site_id !== s) return false; x.deleted_at = x.updated_at = iso(); return true; },
  };
}
async function setup() {
  const store = makeStore(), api = createSitesApi({ store });
  const owner = store.createUser(), token = 'tok-owner-00000001', csrf = 'csrf-owner-0001';
  store.createSession(await hashToken(token), owner.id, csrf, '2026-12-16T07:00:00.000Z');
  const r = await call(api, 'POST', '/sites', { cookie: token, csrf, body: { name: 'My Site', site_type: 'corporate' } });
  assert.equal(r.status, 201);
  return { store, api, token, csrf, site: r.body.site };
}
test('site CRUD and cross-tenant 404', async () => {
  const { store, api, token, csrf, site } = await setup();
  assert.deepEqual((await call(api, 'GET', '/sites', { cookie: token })).body.data.map((s) => s.id), [site.id]);
  const other = store.createUser(), ot = 'tok-other-00000002';
  store.createSession(await hashToken(ot), other.id, 'csrf-other', '2026-12-16T07:00:00.000Z');
  assert.equal((await call(api, 'GET', '/sites/' + site.id, { cookie: ot })).status, 404);
  assert.equal((await call(api, 'PATCH', '/sites/' + site.id, { cookie: token, csrf, body: { name: 'New' } })).status, 200);
  assert.equal((await call(api, 'DELETE', '/sites/' + site.id, { cookie: token, csrf })).status, 204);
  assert.equal((await call(api, 'GET', '/sites/' + site.id, { cookie: token })).status, 404);
});
test('pages CRUD, validation, pagination, soft delete', async () => {
  const { store, api, token, csrf, site } = await setup();
  const base = '/sites/' + site.id + '/pages';
  const p1 = await call(api, 'POST', base, { cookie: token, csrf, body: { slug: 'home', title: 'Home', content_json: { hero: 'Hi' } } });
  assert.equal(p1.status, 201);
  assert.equal((await call(api, 'POST', base, { cookie: token, csrf, body: { slug: 'Bad Slug', title: 'x', content_json: {} } })).status, 422);
  assert.equal((await call(api, 'POST', base, { cookie: token, csrf, body: { slug: 'about', title: 'About', content_json: {} } })).status, 201);
  const a = await call(api, 'GET', base + '?limit=1', { cookie: token });
  assert.equal(a.body.page.has_more, true);
  const b = await call(api, 'GET', base + '?limit=1&cursor=' + encodeURIComponent(a.body.page.next_cursor), { cookie: token });
  assert.notEqual(b.body.data[0].id, a.body.data[0].id);
  const id = p1.body.page.id;
  const patch = await call(api, 'PATCH', base + '/' + id, { cookie: token, csrf, body: { title: 'New Home' } });
  assert.equal((await call(api, 'DELETE', base + '/' + id, { cookie: token, csrf })).status, 204);
  assert.equal((await call(api, 'GET', base + '/' + id, { cookie: token })).status, 404);
});
test('settings update, secret rejection, viewer read-only', async () => {
  const { store, api, token, csrf, site } = await setup();
  const v = store.createUser(), vt = 'tok-viewer-00000003';
  store.createSession(await hashToken(vt), v.id, 'csrf-viewer', '2026-12-16T07:00:00.000Z');
  store.addMember(site.id, v.id, 'viewer');
  const url = '/sites/' + site.id + '/settings';
  assert.equal((await call(api, 'PUT', url, { cookie: token, csrf, body: { settings_json: { theme_tokens: { primary: '#111' } } } })).status, 200);
  const got = await call(api, 'GET', url, { cookie: vt });
  assert.ok(got.body.settings.settings_json.theme_tokens.primary);
  assert.equal((await call(api, 'PUT', url, { cookie: vt, csrf: 'csrf-viewer', body: { settings_json: {} } })).status, 403);
  assert.equal((await call(api, 'PUT', url, { cookie: token, csrf, body: { settings_json: { api_key: 'x' } } })).status, 422);
});
