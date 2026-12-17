// Offline runtime test for authenticated owner leads API (#742).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_PATH = path.join(ROOT, 'supabase/functions/website-builder-api/index.ts');
const SITE_A = '11111111-1111-4111-8111-111111111111';
const SITE_B = '44444444-4444-4444-8444-444444444444';
const LEAD_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LEAD_A2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const LEAD_B1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const U_A = '10101010-1010-4010-8010-101010101010';
const U_B = '20202020-2020-4020-8020-202020202020';
const U_VIEW = '30303030-3030-4030-8030-303030303030';
const U_EDIT = '40404040-4040-4040-8040-404040404040';
const TOKENS = { 'tok-a': U_A, 'tok-b': U_B, 'tok-viewer': U_VIEW, 'tok-editor': U_EDIT };
const ROLES = {
  [SITE_A + ':' + U_A]: 'owner',
  [SITE_B + ':' + U_B]: 'owner',
  [SITE_A + ':' + U_VIEW]: 'viewer',
  [SITE_A + ':' + U_EDIT]: 'editor',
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
    const auth = String(headers.Authorization || headers.authorization || '');
    const tok = auth.replace(/^Bearer\s+/i, '');
    const id = TOKENS[tok];
    return id ? rep(200, { id, email: 'user@example.test' }) : rep(401, {});
  }
  if (u.includes('/rest/v1/sites?')) {
    const q = new URL(u);
    const sid = (q.searchParams.get('id') || '').replace(/^eq\./, '');
    return rep(200, [{ id: sid, name: 'سایت آزمایشی', site_type: 'corporate', public_slug: 'site-test', status: 'published', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' }]);
  }
  if (u.includes('/rest/v1/site_members?')) {
    const q = new URL(u);
    const sid = (q.searchParams.get('site_id') || '').replace(/^eq\./, '');
    const uid = (q.searchParams.get('user_id') || '').replace(/^eq\./, '');
    const role = ROLES[sid + ':' + uid];
    state.memberQueries.push({ sid, uid });
    return rep(200, role ? [{ role }] : []);
  }
  if (u.includes('/rest/v1/leads?') && method === 'GET') {
    const q = new URL(u);
    const sid = (q.searchParams.get('site_id') || '').replace(/^eq\./, '');
    return rep(200, state.leads.filter((l) => l.site_id === sid));
  }
  if (u.includes('/rest/v1/leads?') && method === 'PATCH') {
    const q = new URL(u);
    const id = (q.searchParams.get('id') || '').replace(/^eq\./, '');
    const sid = (q.searchParams.get('site_id') || '').replace(/^eq\./, '');
    const body = JSON.parse(String(init.body || '{}'));
    const lead = state.leads.find((l) => l.id === id && l.site_id === sid);
    state.patches.push({ id, sid, body });
    if (!lead) return rep(200, []);
    lead.status = body.status;
    return rep(200, [lead]);
  }
  if (u.includes('/auth/v1/user')) { state.authHit = true; return rep(401, {}); }
  return rep(500, { error: 'unexpected' });
};

const raw = fs.readFileSync(API_PATH, 'utf8');
const js = stripTypeScriptTypes(raw.replace(/^import .*$/m, ''), { mode: 'transform' });
await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

function reset() {
  state = {
    authHit: false,
    memberQueries: [],
    patches: [],
    leads: [
      { id: LEAD_A1, site_id: SITE_A, name: 'سرنخ الف', contact: 'fake-a1@example.test', message: 'پیام اول', status: 'new', created_at: '2026-12-17T10:00:00Z' },
      { id: LEAD_A2, site_id: SITE_A, name: 'سرنخ دوم', contact: '09120000002', message: 'پیام دوم', status: 'contacted', created_at: '2026-12-16T10:00:00Z' },
      { id: LEAD_B1, site_id: SITE_B, name: 'سرنخ ب', contact: 'fake-b1@example.test', message: 'پیام سایت ب', status: 'new', created_at: '2026-12-15T10:00:00Z' },
    ],
  };
}
function call(method, pathname, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return handler(new Request('https://edge.test' + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

test('owner reads only own site leads with required fields', async () => {
  reset();
  const res = await call('GET', `/sites/${SITE_A}/leads`, 'tok-a');
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.deepEqual(data.data.map((l) => l.id).sort(), [LEAD_A1, LEAD_A2].sort());
  for (const l of data.data) {
    assert.equal(typeof l.name, 'string');
    assert.equal(typeof l.contact, 'string');
    assert.equal(typeof l.message, 'string');
    assert.equal(typeof l.status, 'string');
    assert.equal(typeof l.created_at, 'string');
    assert.equal(JSON.stringify(l).includes('پیام سایت ب'), false);
  }
  assert.equal(JSON.stringify(data).includes('anon-test-key'), false);
  assert.equal(state.authHit, false);
});

test('missing token is 401 and non-member or other site gets 404 without data', async () => {
  reset();
  let res = await call('GET', `/sites/${SITE_A}/leads`, null);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, 'unauthenticated');
  res = await call('GET', `/sites/${SITE_A}/leads`, 'bad-token');
  assert.equal(res.status, 401);
  res = await call('GET', `/sites/${SITE_A}/leads`, 'tok-b');
  assert.equal(res.status, 404);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(JSON.stringify(data).includes('fake-a1@example.test'), false);
  res = await call('GET', `/sites/${SITE_B}/leads`, 'tok-a');
  assert.equal(res.status, 404);
  res = await call('GET', `/sites/${SITE_A}/leads`, 'tok-a', undefined);
  assert.equal(res.status, 200);
});

test('status update works for owner/editor, viewer is forbidden, invalid status is 422', async () => {
  reset();
  let res = await call('PATCH', `/sites/${SITE_A}/leads/${LEAD_A1}`, 'tok-a', { status: 'contacted' });
  assert.equal(res.status, 200);
  let data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.lead.id, LEAD_A1);
  assert.equal(data.lead.status, 'contacted');
  assert.equal(state.leads.find((l) => l.id === LEAD_A1).status, 'contacted');

  res = await call('PATCH', `/sites/${SITE_A}/leads/${LEAD_A2}`, 'tok-editor', { status: 'qualified' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).lead.status, 'qualified');

  const before = state.leads.find((l) => l.id === LEAD_A2).status;
  res = await call('PATCH', `/sites/${SITE_A}/leads/${LEAD_A2}`, 'tok-viewer', { status: 'closed' });
  assert.equal(res.status, 403);
  assert.equal(state.leads.find((l) => l.id === LEAD_A2).status, before);

  res = await call('PATCH', `/sites/${SITE_A}/leads/${LEAD_A1}`, 'tok-a', { status: 'bogus' });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error.fields.status, 'invalid');

  res = await call('PATCH', `/sites/${SITE_A}/leads/not-a-uuid`, 'tok-a', { status: 'closed' });
  assert.equal(res.status, 404);
});

test('cannot update or read a lead belonging to another site', async () => {
  reset();
  let res = await call('PATCH', `/sites/${SITE_A}/leads/${LEAD_B1}`, 'tok-a', { status: 'closed' });
  assert.equal(res.status, 404);
  assert.equal(state.leads.find((l) => l.id === LEAD_B1).status, 'new');
  res = await call('PATCH', `/sites/${SITE_A}/leads/${LEAD_A1}`, 'tok-b', { status: 'closed' });
  assert.equal(res.status, 404);
  assert.equal(state.leads.find((l) => l.id === LEAD_A1).status, 'new');
  res = await call('GET', `/sites/${SITE_B}/leads`, 'tok-a');
  assert.equal(res.status, 404);
});

test('source has no secrets in responses/logs and no direct browser key', () => {
  assert.doesNotMatch(raw, /console\.(log|error|warn)/);
  assert.doesNotMatch(raw, /sb_secret_[A-Za-z0-9]/);
  assert.match(raw, /leads\?site_id=eq\./);
  assert.match(raw, /canWrite/);
  assert.match(raw, /method === "PATCH"/);
  const html = fs.readFileSync(path.join(ROOT, 'website-builder/panel/leads.html'), 'utf8');
  const jsPanel = fs.readFileSync(path.join(ROOT, 'website-builder/panel/leads.js'), 'utf8');
  const client = html + jsPanel;
  for (const bad of ['service_role', 'sb_secret_', 'SUPABASE_SERVICE', 'localStorage', 'sessionStorage', 'document.cookie', 'X-CSRF-Token', 'innerHTML']) {
    assert.equal(client.includes(bad), false, bad);
  }
  assert.match(jsPanel, /MVEAuth\.apiHeaders/);
  assert.match(jsPanel, /credentials: "omit"/);
});
