// Offline contract test for PATCH /sites/:id site activation endpoint (#764).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { createWorkspaceApi, createWorkspaceController } from '../website-builder/panel/site-workspace.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_PATH = path.join(ROOT, 'supabase/functions/website-builder-api/index.ts');
const SITE_A = '11111111-1111-4111-8111-111111111111';
const SITE_B = '44444444-4444-4444-8444-444444444444';
const SITE_MISSING = '99999999-9999-4999-8999-999999999999';
const U_A = '10101010-1010-4010-8010-101010101010';
const U_B = '20202020-2020-4020-8020-202020202020';
const U_VIEW = '30303030-3030-4030-8030-303030303030';
const U_EDIT = '40404040-4040-4040-8040-404040404040';
const TOKENS = { 'tok-a': U_A, 'tok-b': U_B, 'tok-viewer': U_VIEW, 'tok-editor': U_EDIT };
const ROLES = {
  [`${SITE_A}:${U_A}`]: 'owner',
  [`${SITE_B}:${U_B}`]: 'owner',
  [`${SITE_A}:${U_VIEW}`]: 'viewer',
  [`${SITE_A}:${U_EDIT}`]: 'editor',
};

let handler;
let state;
globalThis.Deno = {
  env: { get: (k) => ({ SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: 'anon-test-key' })[k] },
  serve: (fn) => { handler = fn; },
};
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const method = (init.method || 'GET').toUpperCase();
  const headers = init.headers || {};
  const rep = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  if (u === 'https://supabase.test/auth/v1/user') {
    const tok = String(headers.Authorization || headers.authorization || '').replace(/^Bearer\s+/i, '');
    const id = TOKENS[tok];
    return id ? rep(200, { id, email: 'user@example.test' }) : rep(401, {});
  }
  if (u.includes('/rest/v1/site_members?')) {
    const q = new URL(u);
    const sid = (q.searchParams.get('site_id') || '').replace(/^eq\./, '');
    const uid = (q.searchParams.get('user_id') || '').replace(/^eq\./, '');
    const role = ROLES[`${sid}:${uid}`];
    return rep(200, role ? [{ role }] : []);
  }
  if (u.includes('/rest/v1/sites?')) {
    const q = new URL(u);
    const sid = (q.searchParams.get('id') || '').replace(/^eq\./, '');
    const site = state.sites[sid];
    if (method === 'GET') {
      const sel = q.searchParams.get('select');
      const row = site && sel ? Object.fromEntries(sel.split(',').filter((k) => k in site).map((k) => [k, site[k]])) : site;
      return rep(200, row ? [row] : []);
    }
    if (method === 'PATCH') {
      const body = JSON.parse(String(init.body || '{}'));
      state.patches.push({ sid, body, headers });
      if (!site) return rep(200, []);
      Object.assign(site, body);
      return rep(200, [site]);
    }
  }
  if (u.includes('/auth/v1/user')) return rep(401, {});
  return rep(500, { error: 'unexpected' });
};

const raw = fs.readFileSync(API_PATH, 'utf8');
const js = stripTypeScriptTypes(raw.replace(/^import .*$/m, ''), { mode: 'transform' });
await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

function reset() {
  state = {
    patches: [],
    sites: {
      [SITE_A]: { id: SITE_A, owner_id: U_A, name: 'سایت الف', site_type: 'corporate', public_slug: 'site-a-test', status: 'draft', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' },
      [SITE_B]: { id: SITE_B, owner_id: U_B, name: 'سایت ب', site_type: 'shop', public_slug: 'site-b-test', status: 'active', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' },
    },
  };
}
function call(method, pathname, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return handler(new Request('https://edge.test' + pathname, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

test('owner and editor activate or rename a site and get 200', async () => {
  reset();
  let res = await call('PATCH', `/sites/${SITE_A}`, 'tok-a', { status: 'active' });
  assert.equal(res.status, 200);
  let data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.site.status, 'active');
  assert.equal(data.site.name, 'سایت الف');
  assert.equal(countForbidden(state), false);
  assert.equal(data.site.owner_id, undefined);
  res = await call('PATCH', `/sites/${SITE_A}`, 'tok-editor', { name: 'نام تازه سایت', status: 'archived' });
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.site.name, 'نام تازه سایت');
  assert.equal(data.site.status, 'archived');
  assert.deepEqual(state.patches.at(-1).body, { name: 'نام تازه سایت', status: 'archived' });
  assert.equal(state.patches.at(-1).headers.Prefer, 'return=representation');
  assert.equal(Object.keys(state.patches.at(-1).body).sort().join(','), 'name,status');
  res = await call('PATCH', `/sites/${SITE_A}`, 'tok-a', { name: '  بازگشت به پیش‌نویس  ', status: 'draft' });
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.site.name, 'بازگشت به پیش‌نویس');
  assert.equal(data.site.status, 'draft');
});
function countForbidden(s) {
  return s.patches.some((p) => Object.keys(p.body).some((k) => ['id', 'owner_id', 'public_slug'].includes(k)));
}

test('viewer gets 403, non-member or unknown site gets 404', async () => {
  reset();
  let res = await call('PATCH', `/sites/${SITE_A}`, 'tok-viewer', { status: 'active' });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).ok, false);
  assert.equal(state.patches.length, 0);
  res = await call('PATCH', `/sites/${SITE_A}`, 'tok-b', { status: 'active' });
  assert.equal(res.status, 404);
  assert.equal(state.patches.length, 0);
  res = await call('PATCH', `/sites/${SITE_B}`, 'tok-a', { status: 'archived' });
  assert.equal(res.status, 404);
  assert.equal(state.patches.length, 0);
  res = await call('PATCH', `/sites/${SITE_MISSING}`, 'tok-a', { status: 'active' });
  assert.equal(res.status, 404);
  res = await call('PATCH', '/sites/not-a-uuid', 'tok-a', { status: 'active' });
  assert.equal(res.status, 404);
  assert.equal(state.patches.length, 0);
  assert.equal(state.sites[SITE_A].status, 'draft');
});

test('missing or invalid token gets 401 and sensitive values do not leak', async () => {
  reset();
  for (const token of [null, 'bad-token', '']) {
    const res = await call('PATCH', `/sites/${SITE_A}`, token, { status: 'active' });
    assert.equal(res.status, 401);
    const text = await res.text();
    assert.equal(text.includes('anon-test-key'), false);
    assert.equal(JSON.parse(text).error.code, 'unauthenticated');
  }
  assert.equal(state.patches.length, 0);
  assert.equal(state.sites[SITE_A].status, 'draft');
});

test('GET /sites/:id returns active member role for owner, editor and viewer', async () => {
  reset();
  for (const [token, role] of [['tok-a', 'owner'], ['tok-editor', 'editor'], ['tok-viewer', 'viewer']]) {
    const res = await call('GET', `/sites/${SITE_A}`, token);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.site.id, SITE_A);
    assert.equal(data.site.role, role);
    assert.equal(data.site.owner_id, undefined);
    assert.equal(data.site.public_slug, 'site-a-test');
    assert.equal(Object.keys(data.site).sort().join(','), 'created_at,id,name,public_slug,role,site_type,status,updated_at');
  }
  for (const token of ['tok-b', null, 'bad-token']) {
    const res = await call('GET', `/sites/${SITE_A}`, token);
    assert.equal(res.status, token === 'tok-b' ? 404 : 401);
    const text = await res.text();
    assert.equal(text.includes('anon-test-key'), false);
    assert.equal(text.includes('site-a-test'), false);
  }
  const missing = await call('GET', `/sites/${SITE_MISSING}`, 'tok-a');
  assert.equal(missing.status, 404);
});

test('site-workspace canEdit follows the real GET /sites/:id role response', async () => {
  reset();
  const apiFor = (token) => createWorkspaceApi({
    baseUrl: 'https://edge.test',
    auth: { apiHeaders: () => ({ Authorization: 'Bearer ' + token }) },
    fetchImpl: async (url, init = {}) => {
      const u = new URL(String(url));
      if (u.pathname === `/sites/${SITE_A}` && (init.method || 'GET') === 'GET') {
        return handler(new Request('https://edge.test' + u.pathname, { method: 'GET', headers: init.headers }));
      }
      if (u.pathname.endsWith('/settings')) return Response.json({ ok: true, settings: { settings_json: {}, version: 1 } });
      if (u.pathname.endsWith('/pages') || u.pathname.endsWith('/tasks')) return Response.json({ ok: true, data: [], page: { has_more: false } });
      return Response.json({}, { status: 404 });
    },
  });
  for (const [token, role, canEdit] of [['tok-a', 'owner', true], ['tok-editor', 'editor', true], ['tok-viewer', 'viewer', false]]) {
    const controller = createWorkspaceController({ api: apiFor(token) });
    const st = await controller.load(SITE_A);
    assert.equal(st.phase, 'ready');
    assert.equal(st.site.role, role);
    assert.equal(st.canEdit, canEdit);
  }
});

test('invalid payload or immutable fields get 422 and never change ownership or slug', async () => {
  reset();
  const before = { ...state.sites[SITE_A] };
  const badBodies = [
    {}, { name: '' }, { name: '   ' }, { name: 'x'.repeat(81) }, { name: 123 }, { status: '' },
    { status: 'published' }, { status: 'deleted' }, { status: 1 }, { name: 'ok', status: 'published' },
    { id: SITE_B }, { owner_id: U_B }, { public_slug: 'hijack-slug' },
    { status: 'active', owner_id: U_B }, { name: 'ok', public_slug: 'hijack-slug' }, { name: 'ok', id: SITE_A },
  ];
  for (const body of badBodies) {
    const res = await call('PATCH', `/sites/${SITE_A}`, 'tok-a', body);
    assert.equal(res.status, 422, JSON.stringify(body));
    const data = await res.json();
    assert.equal(data.ok, false);
    assert.equal(data.error.code, 'validation_failed');
  }
  const rawRes = await handler(new Request(`https://edge.test/sites/${SITE_A}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-a' }, body: '{bad json',
  }));
  assert.equal(rawRes.status, 422);
  assert.equal(state.patches.length, 0);
  assert.deepEqual(state.sites[SITE_A], before);
  assert.equal(state.sites[SITE_A].owner_id, U_A);
  assert.equal(state.sites[SITE_A].public_slug, 'site-a-test');
  assert.equal(state.sites[SITE_A].status, 'draft');
});
