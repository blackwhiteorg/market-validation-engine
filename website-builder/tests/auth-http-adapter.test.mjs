import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthHandlers } from '../src/auth-http-adapter.mjs';
const SID = '00000000-0000-4000-8000-000000000001';
function mk() {
const U = new Map(), S = new Map(), T = new Map(), M = new Map(), k = (s, u) => s + '|' + u, g = (id) => [...U.values()].find((x) => x.id === id);
return {
U, S,
byEmail: async (e) => U.get(String(e).toLowerCase()) || null,
user: async (id) => g(id) || null,
addUser: async (x) => { const y = { ...x, email_verified: 0 }; U.set(y.email, y); return y; },
setPassword: async (id, h) => { g(id).password_hash = h; },
addSession: async (s) => S.set(s.token_hash, s),
session: async (h) => S.get(h) || null,
revokeOne: async (h, at) => { if (S.has(h)) S.get(h).revoked_at = at; },
revokeAll: async (id, at) => { for (const s of S.values()) if (s.user_id === id) s.revoked_at = at; },
addToken: async (t) => T.set(t.token_hash, t),
takeToken: async (h, kind, at) => { const t = T.get(h); if (!t || t.kind !== kind || t.used_at || t.expires_at <= at) return null; t.used_at = at; return t; },
role: async (s, id) => M.get(k(s, id)) || null,
setMember: async (s, id, r) => M.set(k(s, id), r),
};
}
async function setup() {
const auth = mk(), mails = [], audits = [];
let n = 0, allow = 50;
const api = createAuthHandlers({ auth, limiter: async () => ({ allowed: ++n <= allow, retry_after: 60 }), sendMail: async (m) => mails.push(m), audit: async (e) => audits.push(e), now: () => new Date('2026-12-16T06:00:00.000Z') });
const call = async (m, p, o = {}) => {
const h = {};
if (o.body !== undefined) h['content-type'] = 'application/json';
if (o.cookie) h.cookie = 'mve_session=' + o.cookie;
if (o.csrf) h['x-csrf-token'] = o.csrf;
if (o.ip) h['cf-connecting-ip'] = o.ip;
const r = await api.fetch(new Request('http://local.test/api/v1' + p, { method: m, headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) }));
const t = await r.text();
return { s: r.status, headers: r.headers, body: t ? JSON.parse(t) : null, cookie: r.headers.get('set-cookie') };
};
return { auth, mails, audits, call, ck: (r) => r.cookie.match(/mve_session=([^;]+)/)[1], setAllow: (x) => { allow = n + x; } };
}
test('cookie, CSRF, logout, audit redaction', async () => {
const { auth, audits, call, ck } = await setup();
const s = await call('POST', '/auth/signup', { body: { email: 'A@Example.test', password: 'password-12345' }, ip: '192.0.2.10' });
assert.equal(s.s, 201);
assert.ok(/HttpOnly/.test(s.cookie) && /Secure/.test(s.cookie) && /SameSite=Lax/.test(s.cookie));
const c = ck(s), csrf = s.headers.get('x-csrf-token');
const l = await call('POST', '/auth/login', { body: { email: 'a@example.test', password: 'password-12345' } });
const lc = ck(l), lcsrf = l.headers.get('x-csrf-token');
assert.equal((await call('GET', '/auth/session', { cookie: lc })).body.authenticated, true);
assert.equal((await call('POST', '/auth/logout', { cookie: lc })).s, 403);
assert.equal((await call('POST', '/auth/logout', { cookie: lc, csrf: lcsrf })).s, 204);
assert.equal((await call('GET', '/auth/session', { cookie: lc })).s, 401);
const d = JSON.stringify(audits);
for (const x of ['password-12345', '192.0.2.10', c, lc]) assert.ok(!d.includes(x));
for (const x of auth.S.values()) x.expires_at = '2026-01-01T00:00:00.000Z';
assert.equal((await call('GET', '/auth/session', { cookie: c })).s, 401);
});
test('roles, reset token, rate limit, token absent from audit', async () => {
const { auth, mails, audits, call, ck, setAllow } = await setup();
const o = await call('POST', '/auth/signup', { body: { email: 'owner@example.test', password: 'password-12345' } });
const t = await call('POST', '/auth/signup', { body: { email: 'other@example.test', password: 'password-12345' } });
const oc = ck(o), ocsrf = o.headers.get('x-csrf-token'), c = ck(t), tcsrf = t.headers.get('x-csrf-token');
await auth.setMember(SID, auth.U.get('owner@example.test').id, 'owner');
const add = (cookie, csrf, role) => call('POST', '/sites/' + SID + '/members', { cookie, csrf, body: { email: 'other@example.test', role } });
assert.equal((await add(c, tcsrf, 'viewer')).s, 404);
assert.equal((await add(oc, ocsrf, 'viewer')).s, 201);
assert.equal((await add(c, tcsrf, 'editor')).s, 403);
assert.equal((await call('POST', '/auth/password-reset/request', { body: { email: 'owner@example.test' } })).s, 202);
const rt = mails.find((m) => m.kind === 'reset_password').token;
assert.equal((await call('POST', '/auth/password-reset/confirm', { body: { token: rt, new_password: 'new-password-123' } })).s, 200);
assert.equal((await call('GET', '/auth/session', { cookie: oc })).s, 401);
assert.equal((await call('POST', '/auth/login', { body: { email: 'owner@example.test', password: 'new-password-123' } })).s, 200);
assert.ok(!JSON.stringify(audits).includes(rt));
setAllow(0);
const rl = await call('POST', '/auth/password-reset/request', { body: { email: 'x@example.test' } });
assert.equal(rl.s, 429);
assert.equal(rl.headers.get('retry-after'), '60');
});
