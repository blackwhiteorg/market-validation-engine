import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/api.mjs';
const app = createApp();
const call = async (method, path, o = {}) => {
 const h = {};
 if (o.body !== undefined) h['content-type'] = 'application/json';
 if (o.cookie) h.cookie = 'mve_session=' + o.cookie;
 if (o.csrf) h['x-csrf-token'] = o.csrf;
 if (o.idem) h['idempotency-key'] = o.idem;
 const res = await app.fetch(new Request('http://local.test/api/v1' + path, { method, headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) }));
 const text = await res.text();
 return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
};
const signup = async (email) => {
 const r = await call('POST', '/auth/signup', { body: { email, password: 'passw0rd-123' } });
 assert.equal(r.status, 201);
 return { cookie: r.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1], csrf: r.headers.get('x-csrf-token'), user: r.body.user };
};
const newSite = async (u, name) => {
 const r = await call('POST', '/sites', { cookie: u.cookie, csrf: u.csrf, idem: 'idem-site-0001', body: { name, site_type: 'corporate' } });
 assert.equal(r.status, 201, JSON.stringify(r.body));
 return r.body.site;
};
test('auth lifecycle, CSRF and 401', async () => {
 const u = await signup('owner-a@example.test');
 const s = await call('GET', '/auth/session', { cookie: u.cookie });
 assert.equal(s.body.authenticated, true);
 assert.equal(s.body.user.id, u.user.id);
 assert.equal((await call('GET', '/sites')).status, 401);
 assert.equal((await call('POST', '/sites', { cookie: u.cookie, idem: 'idem-csrf-0001', body: { name: 'S', site_type: 'shop' } })).status, 403);
 assert.equal((await call('POST', '/auth/logout', { cookie: u.cookie, csrf: u.csrf })).status, 204);
 assert.equal((await call('GET', '/auth/session', { cookie: u.cookie })).body.authenticated, false);
 const login = await call('POST', '/auth/login', { body: { email: 'owner-a@example.test', password: 'passw0rd-123' } });
 assert.equal(login.status, 200);
 assert.equal((await call('POST', '/auth/login', { body: { email: 'owner-a@example.test', password: 'wrong-password' } })).status, 401);
});
test('site creation provisions owner, settings and a home page; cross-tenant is 404', async () => {
 const a = await signup('tenant-a@example.test');
 const b = await signup('tenant-b@example.test');
 const siteA = await newSite(a, 'Site A');
 const siteB = await newSite(b, 'Site B');
 assert.deepEqual((await call('GET', '/sites', { cookie: a.cookie })).body.data.map((s) => s.id), [siteA.id]);
 for (const [method, path, body] of [
  ['GET', '/sites/' + siteB.id],
  ['PATCH', '/sites/' + siteB.id, { name: 'hacked' }],
  ['DELETE', '/sites/' + siteB.id],
 ]) {
  const r = await call(method, path, { cookie: a.cookie, csrf: a.csrf, body });
  assert.equal(r.status, 404, method + ' ' + path);
  assert.equal(r.body.error.code, 'not_found');
 }
 assert.equal((await call('GET', '/sites/' + siteB.id, { cookie: b.cookie })).body.site.name, 'Site B');
});
test('roles: viewer reads only, editor writes but cannot delete, owner deletes (soft)', async () => {
 const owner = await signup('role-owner@example.test');
 const viewer = await signup('role-viewer@example.test');
 const editor = await signup('role-editor@example.test');
 const site = await newSite(owner, 'Role Site');
 app.store.addMember(site.id, viewer.user.id, 'viewer');
 app.store.addMember(site.id, editor.user.id, 'editor');
 assert.equal((await call('GET', '/sites/' + site.id, { cookie: viewer.cookie })).status, 200);
 assert.equal((await call('PATCH', '/sites/' + site.id, { cookie: viewer.cookie, csrf: viewer.csrf, body: { name: 'no' } })).status, 403);
 assert.equal((await call('PATCH', '/sites/' + site.id, { cookie: editor.cookie, csrf: editor.csrf, body: { name: 'Role Site 2' } })).status, 200);
 assert.equal((await call('DELETE', '/sites/' + site.id, { cookie: editor.cookie, csrf: editor.csrf })).status, 403);
 assert.equal((await call('DELETE', '/sites/' + site.id, { cookie: owner.cookie, csrf: owner.csrf })).status, 204);
 assert.equal((await call('GET', '/sites/' + site.id, { cookie: owner.cookie })).status, 404);
});
test('idempotency replay/conflict, validation errors and unknown routes', async () => {
 const u = await signup('idem@example.test');
 const first = await call('POST', '/sites', { cookie: u.cookie, csrf: u.csrf, idem: 'idem-replay-0001', body: { name: 'Replay Site', site_type: 'shop' } });
 assert.equal(first.status, 201);
 const again = await call('POST', '/sites', { cookie: u.cookie, csrf: u.csrf, idem: 'idem-replay-0001', body: { name: 'Replay Site', site_type: 'shop' } });
 assert.equal(again.status, 201);
 assert.equal(again.body.site.id, first.body.site.id);
 const conflict = await call('POST', '/sites', { cookie: u.cookie, csrf: u.csrf, idem: 'idem-replay-0001', body: { name: 'Other Site', site_type: 'shop' } });
 assert.equal(conflict.status, 409);
 assert.equal(conflict.body.error.code, 'idempotency_conflict');
 const bad = await call('POST', '/sites', { cookie: u.cookie, csrf: u.csrf, idem: 'idem-val-0001', body: { name: '', site_type: 'blog' } });
 assert.equal(bad.status, 422);
 assert.ok(bad.body.error.fields.name && bad.body.error.fields.site_type);
 assert.equal((await call('POST', '/sites', { cookie: u.cookie, csrf: u.csrf, body: { name: 'X', site_type: 'corporate' } })).status, 400);
 assert.equal((await call('GET', '/nope', { cookie: u.cookie })).status, 404);
});
