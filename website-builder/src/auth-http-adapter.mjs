// Auth HTTP handlers + D1 adapter; hashed tokens; no secrets in audit.
const U = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const rand = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
const hashToken = async (t) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));
async function hpw(pw, salt) {
const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 10000 }, key, 256);
return salt + ':' + hex(bits);
}
async function cpw(pw, stored) {
const salt = String(stored || 'x:y').split(':')[0], a = enc.encode(await hpw(String(pw || ''), salt || 'x')), b = enc.encode(String(stored || ''));
if (a.length !== b.length) return false;
let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0;
}
export class AuthError extends Error {
constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
export function createD1AuthAdapter({ db } = {}) {
if (!db) throw new Error('db required');
const f = (sql, ...a) => db.prepare(sql).bind(...a).first();
const r = (sql, ...a) => db.prepare(sql).bind(...a).run();
return {
byEmail: (email) => f('SELECT * FROM users WHERE lower(email)=?1', String(email).toLowerCase()),
user: (id) => f('SELECT * FROM users WHERE id=?1', id),
addUser: async (u) => { await r('INSERT INTO users (id,email,display_name,password_hash,email_verified,created_at) VALUES (?1,?2,?3,?4,0,?5)', u.id, String(u.email).toLowerCase(), u.display_name, u.password_hash, u.created_at); return { ...u, email: String(u.email).toLowerCase(), email_verified: 0 }; },
setPassword: (id, h) => r('UPDATE users SET password_hash=?1 WHERE id=?2', h, id),
addSession: (s) => r('INSERT INTO sessions (token_hash,user_id,csrf_token,expires_at,revoked_at,created_at) VALUES (?1,?2,?3,?4,NULL,?5)', s.token_hash, s.user_id, s.csrf_token, s.expires_at, s.created_at),
session: (h) => f('SELECT * FROM sessions WHERE token_hash=?1', h),
revokeOne: (h, at) => r('UPDATE sessions SET revoked_at=?1 WHERE token_hash=?2 AND revoked_at IS NULL', at, h),
revokeAll: (u, at) => r('UPDATE sessions SET revoked_at=?1 WHERE user_id=?2 AND revoked_at IS NULL', at, u),
addToken: (t) => r('INSERT INTO action_tokens (token_hash,user_id,kind,expires_at,used_at,created_at) VALUES (?1,?2,?3,?4,NULL,?5)', t.token_hash, t.user_id, t.kind, t.expires_at, t.created_at),
takeToken: async (h, kind, at) => {
const row = await f('SELECT * FROM action_tokens WHERE token_hash=?1 AND kind=?2', h, kind);
if (!row || row.used_at || row.expires_at <= at) return null;
await r('UPDATE action_tokens SET used_at=?1 WHERE token_hash=?2 AND used_at IS NULL', at, h); return row;
},
role: async (s, u) => { const x = await f("SELECT role FROM site_members WHERE site_id=?1 AND user_id=?2 AND status='active' AND deleted_at IS NULL", s, u); return x ? x.role : null; },
setMember: (s, u, role, at) => r("INSERT INTO site_members (site_id,user_id,role,status,created_at,deleted_at) VALUES (?1,?2,?3,'active',?4,NULL) ON CONFLICT(site_id,user_id) DO UPDATE SET role=excluded.role,status='active',deleted_at=NULL", s, u, role, at),
limiter: async ({ bucket, key, limit, windowSec, now }) => {
const start = new Date(Math.floor(now.getTime() / 1000 / windowSec) * windowSec * 1000).toISOString();
const row = await f('INSERT INTO rate_limits (bucket,key,window_start,count) VALUES (?1,?2,?3,1) ON CONFLICT(bucket,key,window_start) DO UPDATE SET count=count+1 RETURNING count', bucket, key, start);
const n = row ? Number(row.count) : 1;
return { allowed: n <= limit, retry_after: n <= limit ? 0 : windowSec };
},
};
}
export function createAuthHandlers({ auth, limiter, sendMail = async () => {}, audit = async () => {}, now = () => new Date(), ttl = 86400 } = {}) {
const T = () => now().toISOString();
const J = (s, b, h = {}) => new Response(b === undefined ? null : JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', ...h } });
const fail = (s, c, m, e) => { throw new AuthError(s, c, m, e); };
const bad = (f) => { if (Object.keys(f).length) fail(422, 'validation_failed', 'invalid', { fields: f }); };
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const ck = (req) => { const m = (req.headers.get('cookie') || '').match(/(?:^|; )mve_session=([^;]+)/); return m ? m[1] : null; };
const ckH = (tok, max) => ({ 'set-cookie': 'mve_session=' + tok + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + max });
async function rate(bucket, key, limit, w) {
if (typeof limiter !== 'function') return;
const x = await limiter({ bucket, key: await hashToken(bucket + ':' + key), limit, windowSec: w, now: now() });
if (x && x.allowed === false) throw new AuthError(429, 'rate_limited', 'too many requests', { headers: { 'retry-after': String(x.retry_after || w) } });
}
async function sess(req) {
const raw = ck(req); if (!raw) return null;
const h = await hashToken(raw), s = await auth.session(h);
if (!s || s.revoked_at || s.expires_at <= T()) return { expired: true };
const user = await auth.user(s.user_id);
return user ? { user, session: s, hash: h } : { expired: true };
}
async function need(req) {
const c = await sess(req);
if (!c || c.expired) fail(401, 'unauthenticated', 'unauthorized');
if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.get('x-csrf-token') !== c.session.csrf_token) fail(403, 'forbidden', 'invalid csrf');
return c;
}
async function issue(user) {
const raw = rand(32), csrf = rand(16), exp = new Date(now().getTime() + ttl * 1000).toISOString();
await auth.addSession({ token_hash: await hashToken(raw), user_id: user.id, csrf_token: csrf, expires_at: exp, created_at: T() });
return { ...ckH(raw, ttl), 'x-csrf-token': csrf };
}
async function json(req) {
const t = await req.text(); if (t.length > 65536) fail(400, 'invalid_request', 'invalid');
try { const v = JSON.parse(t || '{}'); if (!v || typeof v !== 'object' || Array.isArray(v)) fail(400, 'invalid_request', 'invalid'); return v; } catch (e) { if (e instanceof AuthError) throw e; fail(400, 'invalid_request', 'invalid'); }
}
const uv = (u) => ({ id: u.id, email: u.email, display_name: u.display_name, email_verified: Boolean(u.email_verified), created_at: u.created_at });
const ipKey = async (req) => hashToken('ip:' + (req.headers.get('cf-connecting-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown'));
async function act(req, kind, user, expMs) {
const token = rand(32);
await auth.addToken({ token_hash: await hashToken(token), user_id: user.id, kind, expires_at: new Date(now().getTime() + expMs).toISOString(), created_at: T() });
await sendMail({ to: user.email, kind, token });
await audit({ event: 'auth.' + kind + '_requested', user_id: user.id, at: T() });
}
async function handle(req) {
const url = new URL(req.url), p = url.pathname.split('/').filter(Boolean), m = req.method;
if (p[0] !== 'api' || p[1] !== 'v1') fail(404, 'not_found', 'not found');
const r = p.slice(2);
if (r[0] === 'auth') {
if (r[1] === 'signup' && m === 'POST') {
await rate('signup', await ipKey(req), 5, 3600);
const b = await json(req), email = str(b.email).toLowerCase(), f = {};
if (!EMAIL.test(email) || email.length > 254) f.email = 'invalid';
if (typeof b.password !== 'string' || b.password.length < 12 || b.password.length > 128) f.password = '12..128';
bad(f);
if (await auth.byEmail(email)) fail(409, 'conflict', 'invalid');
const user = await auth.addUser({ id: crypto.randomUUID(), email, display_name: str(b.display_name) || email.split('@')[0], password_hash: await hpw(b.password, rand(16)), created_at: T() });
await audit({ event: 'auth.signup', user_id: user.id, at: T() });
return J(201, { user: uv(user) }, await issue(user));
}
if (r[1] === 'login' && m === 'POST') {
const b = await json(req), email = str(b.email).toLowerCase();
await rate('login', (await ipKey(req)) + ':' + await hashToken(email), 10, 900);
const user = email ? await auth.byEmail(email) : null;
if (!user || !(await cpw(typeof b.password === 'string' ? b.password : '', user.password_hash))) fail(401, 'unauthenticated', 'invalid');
await audit({ event: 'auth.login', user_id: user.id, at: T() });
return J(200, { user: uv(user) }, await issue(user));
}
if (r[1] === 'logout' && m === 'POST') {
const c = await need(req);
await auth.revokeOne(c.hash, T());
return J(204, undefined, ckH('', 0));
}
if (r[1] === 'session' && m === 'GET') {
const c = await sess(req);
if (!c) return J(200, { authenticated: false });
if (c.expired) fail(401, 'unauthenticated', 'unauthorized');
return J(200, { authenticated: true, user: { id: c.user.id, email: c.user.email } });
}
if (r[1] === 'password-reset' && r[2] === 'request' && m === 'POST') {
const b = await json(req), email = str(b.email).toLowerCase();
await rate('reset', await ipKey(req), 5, 3600);
const user = EMAIL.test(email) ? await auth.byEmail(email) : null;
if (user) await act(req, 'reset_password', user, 1800000);
return J(202, { accepted: true });
}
if (r[1] === 'password-reset' && r[2] === 'confirm' && m === 'POST') {
const b = await json(req), f = {};
if (typeof b.token !== 'string' || !b.token) f.token = 'required';
if (typeof b.new_password !== 'string' || b.new_password.length < 12 || b.new_password.length > 128) f.new_password = '12..128';
bad(f);
const row = await auth.takeToken(await hashToken(b.token), 'reset_password', T());
if (!row) fail(400, 'invalid_request', 'invalid token');
await auth.setPassword(row.user_id, await hpw(b.new_password, rand(16)));
await auth.revokeAll(row.user_id, T());
return J(200, { reset: true });
}
}
if (r[0] === 'sites' && r[2] === 'members') {
const c = await need(req), sid = r[1];
if (!U.test(String(sid || ''))) fail(404, 'not_found', 'not found');
const role = await auth.role(sid, c.user.id);
if (!role) fail(404, 'not_found', 'not found');
if (role !== 'owner') fail(403, 'forbidden', 'forbidden');
if (r.length === 3 && m === 'POST') {
const b = await json(req), email = str(b.email).toLowerCase(), rv = b.role, f = {};
if (!EMAIL.test(email)) f.email = 'invalid';
if (!['owner', 'editor', 'viewer'].includes(rv)) f.role = 'invalid';
bad(f);
const u = await auth.byEmail(email);
if (!u) fail(404, 'not_found', 'not found');
const at = T();
await auth.setMember(sid, u.id, rv, at);
return J(201, { member: { site_id: sid, user_id: u.id, role: rv, status: 'active', created_at: at } });
}
}
fail(404, 'not_found', 'not found');
}
async function fetch(req) {
try { return await handle(req); } catch (e) {
if (e instanceof AuthError) {
const error = { code: e.code, message: e.message, request_id: crypto.randomUUID() };
if (e.extra?.fields) error.fields = e.extra.fields;
return J(e.status, { error }, e.extra?.headers || {});
}
return J(500, { error: { code: 'internal_error', message: 'internal error', request_id: crypto.randomUUID() } });
}
}
return { fetch };
}

