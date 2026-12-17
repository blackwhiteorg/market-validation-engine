import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthHandlers } from '../src/auth-http-adapter.mjs';
import { createSupabaseAuthAdapter } from '../src/supabase-auth-adapter.mjs';

function makeClient() {
  const db = { users: [], sessions: [], action_tokens: [], site_members: [], rate_limits: [] };
  const rpcCalls = [];
  const cmp = (row, filters) => filters.every(([op, col, val]) => {
    const v = row[col];
    if (op === 'eq') return v === val;
    if (op === 'is') return v === val;
    if (op === 'gt') return v > val;
    if (op === 'in') return val.includes(v);
    return false;
  });
  const from = (name) => {
    const state = { mode: 'select', payload: null, opts: {}, filters: [], order: null, single: null, returning: false };
    const q = {
      select() { if (state.mode === 'select') state.returning = true; else state.returning = true; return q; },
      insert(row) { state.mode = 'insert'; state.payload = { ...row }; return q; },
      update(patch) { state.mode = 'update'; state.payload = { ...patch }; return q; },
      upsert(row, opts = {}) { state.mode = 'upsert'; state.payload = { ...row }; state.opts = opts; return q; },
      eq(col, val) { state.filters.push(['eq', col, val]); return q; },
      is(col, val) { state.filters.push(['is', col, val]); return q; },
      gt(col, val) { state.filters.push(['gt', col, val]); return q; },
      in(col, val) { state.filters.push(['in', col, val]); return q; },
      order(col) { state.order = col; return q; },
      single() { state.single = true; return q; },
      maybeSingle() { state.single = 'maybe'; return q; },
      then(resolve, reject) { return Promise.resolve().then(() => q.exec()).then(resolve, reject); },
      exec() {
        const rows = db[name];
        if (state.mode === 'select') {
          let out = rows.filter((r) => cmp(r, state.filters));
          if (state.order) out = out.slice().sort((a, b) => String(a[state.order]).localeCompare(String(b[state.order])));
          if (state.single) return { data: out[0] || null, error: null };
          return { data: out.map((r) => ({ ...r })), error: null };
        }
        if (state.mode === 'insert') {
          rows.push({ ...state.payload });
          return state.single ? { data: { ...state.payload }, error: null } : { data: [{ ...state.payload }], error: null };
        }
        if (state.mode === 'update') {
          const matched = rows.filter((r) => cmp(r, state.filters));
          for (const r of matched) Object.assign(r, state.payload);
          if (state.single) return { data: matched[0] ? { ...matched[0] } : null, error: null };
          return { data: matched.map((r) => ({ ...r })), error: null };
        }
        if (state.mode === 'upsert') {
          const keyCols = String(state.opts.onConflict || 'id').split(',').map((s) => s.trim());
          const found = rows.find((r) => keyCols.every((c) => r[c] === state.payload[c]));
          if (found) Object.assign(found, state.payload); else rows.push({ ...state.payload });
          return { data: [{ ...state.payload }], error: null };
        }
        return { data: null, error: null };
      },
    };
    return q;
  };
  const rpc = async (name, params) => {
    rpcCalls.push({ name, params });
    if (name !== 'consume_rate_limit') return { data: null, error: { message: 'unknown rpc' } };
    const at = Math.floor(new Date(params.p_now).getTime() / 1000 / params.p_window_sec) * params.p_window_sec;
    const key = `${params.p_bucket}|${params.p_key}|${at}`;
    let row = db.rate_limits.find((r) => r.key === key);
    if (!row) { row = { key, count: 0 }; db.rate_limits.push(row); }
    row.count += 1;
    return { data: { allowed: row.count <= params.p_limit, retry_after: row.count <= params.p_limit ? 0 : params.p_window_sec }, error: null };
  };
  return { db, from, rpc, rpcCalls };
}

async function harness() {
  const client = makeClient();
  const auth = createSupabaseAuthAdapter({ client });
  const mails = [], audits = [];
  let clock = new Date('2026-12-17T10:00:00.000Z');
  const handlers = createAuthHandlers({
    auth, limiter: (args) => auth.limiter(args),
    sendMail: async (mail) => mails.push(mail), audit: async (event) => audits.push(event),
    now: () => new Date(clock), ttl: 60,
  });
  async function call(method, path, opts = {}) {
    const headers = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (opts.cookie) headers.cookie = 'mve_session=' + opts.cookie;
    if (opts.csrf) headers['x-csrf-token'] = opts.csrf;
    if (opts.ip) headers['cf-connecting-ip'] = opts.ip;
    const res = await handlers.fetch(new Request('http://local.test/api/v1' + path, {
      method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }));
    const text = await res.text();
    const setCookie = res.headers.get('set-cookie') || '';
    const ck = setCookie.match(/mve_session=([^;]+)/);
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers, cookie: ck ? ck[1] : null, csrf: res.headers.get('x-csrf-token') };
  }
  return { client, auth, handlers, mails, audits, call, setClock: (v) => { clock = v; } };
}

test('Supabase adapter requires a client', () => {
  assert.throws(() => createSupabaseAuthAdapter({}), /supabase client required/);
});

test('signup, email verification, session expiry/logout and clean audit via Supabase adapter', async () => {
  const h = await harness();
  const signup = await h.call('POST', '/auth/signup', { body: { email: 'Owner@Example.test', password: 'password-12345' }, ip: '192.0.2.10' });
  assert.ok(signup.status < 300, String(signup.status));
  assert.equal(signup.body.user.email, 'owner@example.test');
  assert.equal(signup.body.user.email_verified, false);
  assert.equal((await h.call('POST', '/auth/verify-email/request', { cookie: signup.cookie })).status, 403);
  assert.equal((await h.call('POST', '/auth/verify-email/request', { cookie: signup.cookie, csrf: signup.csrf })).status, 202);
  const mail = h.mails.find((m) => m.kind === 'verify_email');
  assert.ok(mail && mail.token);
  const storedTokens = JSON.stringify(h.client.db.action_tokens);
  assert.ok(!storedTokens.includes(mail.token), 'raw verification token must not be stored');
  assert.equal((await h.call('POST', '/auth/verify-email/confirm', { body: { token: mail.token } })).status, 200);
  assert.equal(h.client.db.users[0].email_verified, 1);
  assert.equal((await h.call('POST', '/auth/verify-email/confirm', { body: { token: mail.token } })).status, 400);
  assert.equal((await h.call('GET', '/auth/session', { cookie: signup.cookie })).status, 200);
  assert.equal((await h.call('POST', '/auth/logout', { cookie: signup.cookie, csrf: 'wrong' })).status, 403);
  assert.equal((await h.call('POST', '/auth/logout', { cookie: signup.cookie, csrf: signup.csrf })).status, 204);
  assert.equal((await h.call('GET', '/auth/session', { cookie: signup.cookie })).status, 401);
  const login = await h.call('POST', '/auth/login', { body: { email: 'owner@example.test', password: 'password-12345' } });
  assert.equal(login.status, 200);
  assert.equal((await h.call('GET', '/auth/session', { cookie: login.cookie })).status, 200);
  h.setClock(new Date('2026-12-17T10:02:00.000Z'));
  assert.equal((await h.call('GET', '/auth/session', { cookie: login.cookie })).status, 401);
  const dump = JSON.stringify(h.audits);
  assert.ok(!dump.includes('password-12345'));
  assert.ok(!dump.includes('192.0.2.10'));
  assert.ok(!dump.includes(mail.token));
  assert.ok(!dump.includes(signup.cookie || signup.csrf));
});

test('members roles, non-member 404, last owner 409 and expired/revoked session 401', async () => {
  const h = await harness();
  const owner = await h.call('POST', '/auth/signup', { body: { email: 'owner@example.test', password: 'password-12345' } });
  const bob = await h.call('POST', '/auth/signup', { body: { email: 'bob@example.test', password: 'password-12345' } });
  const outsider = await h.call('POST', '/auth/signup', { body: { email: 'out@example.test', password: 'password-12345' } });
  const siteId = '00000000-0000-4000-8000-000000000001';
  const ownerId = h.client.db.users.find((u) => u.email === 'owner@example.test').id;
  const bobId = h.client.db.users.find((u) => u.email === 'bob@example.test').id;
  await h.auth.setMember(siteId, ownerId, 'owner', '2026-12-17T10:00:00.000Z');
  const added = await h.call('POST', `/sites/${siteId}/members`, { cookie: owner.cookie, csrf: owner.csrf, body: { email: 'bob@example.test', role: 'editor' } });
  assert.equal(added.status, 201);
  const listed = await h.call('GET', `/sites/${siteId}/members`, { cookie: owner.cookie });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.members.find((m) => m.user_id === bobId).role, 'editor');
  assert.equal((await h.call('GET', `/sites/${siteId}/members`, { cookie: outsider.cookie })).status, 404);
  assert.equal((await h.call('GET', `/sites/${siteId}/members`, { cookie: bob.cookie })).status, 403);
  assert.equal((await h.call('PATCH', `/sites/${siteId}/members/${bobId}`, { cookie: owner.cookie, csrf: owner.csrf, body: { role: 'viewer' } })).status, 200);
  assert.equal((await h.call('GET', '/auth/session', { cookie: bob.cookie })).status, 401);
  assert.equal((await h.call('PATCH', `/sites/${siteId}/members/${ownerId}`, { cookie: owner.cookie, csrf: owner.csrf, body: { role: 'editor' } })).status, 409);
  assert.equal((await h.call('DELETE', `/sites/${siteId}/members/${ownerId}`, { cookie: owner.cookie, csrf: owner.csrf })).status, 409);
  assert.equal((await h.call('DELETE', `/sites/${siteId}/members/${bobId}`, { cookie: owner.cookie, csrf: owner.csrf })).status, 200);
  await h.auth.revokeAll(ownerId, '2026-12-17T10:00:01.000Z');
  assert.equal((await h.call('GET', '/auth/session', { cookie: owner.cookie })).status, 401);
});

test('distributed rate limit RPC blocks after the limit and reset flow uses hashed tokens', async () => {
  const h = await harness();
  const first = await h.auth.limiter({ bucket: 'login', key: 'ip-hash', limit: 2, windowSec: 900, now: new Date('2026-12-17T10:00:00.000Z') });
  const second = await h.auth.limiter({ bucket: 'login', key: 'ip-hash', limit: 2, windowSec: 900, now: new Date('2026-12-17T10:00:01.000Z') });
  const third = await h.auth.limiter({ bucket: 'login', key: 'ip-hash', limit: 2, windowSec: 900, now: new Date('2026-12-17T10:00:02.000Z') });
  assert.equal(first.allowed, true);
  assert.equal(second.allowed, true);
  assert.equal(third.allowed, false);
  assert.equal(third.retry_after, 900);
  assert.equal(h.client.rpcCalls.filter((c) => c.name === 'consume_rate_limit').length, 3);
  await h.call('POST', '/auth/signup', { body: { email: 'reset@example.test', password: 'password-12345' } });
  const req = await h.call('POST', '/auth/password-reset/request', { body: { email: 'reset@example.test' }, ip: '192.0.2.99' });
  assert.equal(req.status, 202);
  const mail = h.mails.find((m) => m.kind === 'reset_password');
  assert.ok(mail && mail.token);
  const confirm = await h.call('POST', '/auth/password-reset/confirm', { body: { token: mail.token, new_password: 'new-password-12345' } });
  assert.equal(confirm.status, 200);
  assert.equal((await h.call('POST', '/auth/login', { body: { email: 'reset@example.test', password: 'new-password-12345' } })).status, 200);
});
