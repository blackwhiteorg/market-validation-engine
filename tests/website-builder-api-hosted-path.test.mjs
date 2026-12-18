// Offline runtime contract for hosted and bare website-builder-api path prefixes (#853).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_PATH = path.join(ROOT, 'supabase/functions/website-builder-api/index.ts');
const USER = '11111111-1111-4111-8111-111111111111';
const PREFIXES = ['', '/website-builder-api', '/functions/v1/website-builder-api'];

let handler;
let state;
const env = { SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: 'anon-test-key' };
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (fn) => { handler = fn; } };
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const method = (init.method || 'GET').toUpperCase();
  const headers = init.headers || {};
  state.calls.push({ url: u, method, headers });
  const rep = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  if (u.includes('/auth/v1/user')) {
    state.authCalls++;
    return headers.Authorization === 'Bearer valid-token' ? rep(200, { id: USER, email: 'user@example.invalid' }) : rep(401, {});
  }
  if (u.includes('/rest/v1/profiles?')) return rep(200, [{ id: USER, email: 'user@example.invalid', display_name: 'Synthetic User' }]);
  if (u.includes('/rest/v1/site_members?')) return rep(200, []);
  return rep(500, { error: 'unexpected' });
};

const raw = fs.readFileSync(API_PATH, 'utf8');
const js = stripTypeScriptTypes(raw.replace(/^import .*$/m, ''), { mode: 'transform' });
await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

function reset() { state = { calls: [], authCalls: 0 }; }
function call(prefix, route, method = 'GET', token = '', body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  return handler(new Request('https://edge.test' + prefix + route, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

test('GET /health works on bare and hosted prefixes with identical CORS', async () => {
  reset();
  const results = [];
  for (const prefix of PREFIXES) {
    const res = await call(prefix, '/health');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('access-control-allow-methods'), 'GET, POST, PUT, PATCH, OPTIONS');
    assert.equal(res.headers.get('access-control-allow-headers'), 'authorization, content-type, idempotency-key, apikey');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    results.push(await res.json());
  }
  for (const data of results) assert.deepEqual(data, { ok: true, service: 'website-builder-api' });
  assert.equal(state.calls.length, 0);
});

test('auth routes return 404 before the token gate on bare and hosted prefixes', async () => {
  reset();
  for (const prefix of PREFIXES) {
    for (const route of ['/auth/signup', '/auth/login']) {
      const res = await call(prefix, route, 'POST', '', {});
      assert.equal(res.status, 404);
      assert.deepEqual(await res.json(), { ok: false, error: { code: 'not_found', message: 'not found' } });
    }
  }
  assert.equal(state.authCalls, 0);
  assert.equal(state.calls.length, 0);
});

test('prefixed public and store routes reach the same validation and not_found responses as bare routes', async () => {
  const cases = [
    ['/public/sites/no-such-slug-xyz/leads', {}, 422, 'validation_failed'],
    ['/public/sites/no-such-slug-xyz/orders', {}, 422, 'validation_failed'],
    ['/store/no-such-slug-xyz/leads', {}, 422, 'validation_failed'],
    ['/store/no-such-slug-xyz/orders', {}, 422, 'validation_failed'],
    ['/public/sites/Bad_Slug/leads', { contact: 'c', message: 'synthetic message' }, 404, 'not_found'],
    ['/store/Bad_Slug/orders', {}, 404, 'not_found'],
  ];
  for (const [route, body, status, code] of cases) {
    reset();
    for (const prefix of PREFIXES) {
      const res = await call(prefix, route, 'POST', '', body);
      assert.equal(res.status, status, `${prefix}${route}`);
      const data = await res.json();
      assert.equal(data.ok, false);
      assert.equal(data.error.code, code);
      assert.equal(res.headers.get('access-control-allow-origin'), '*');
    }
    assert.equal(state.authCalls, 0);
    assert.equal(state.calls.length, 0);
  }
});

test('prefixed token-gated routes require a token like bare routes and keep 401 shape', async () => {
  reset();
  for (const prefix of PREFIXES) {
    for (const route of ['/me', '/sites']) {
      const res = await call(prefix, route);
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { ok: false, error: { code: 'unauthenticated', message: 'authentication required' } });
    }
  }
  assert.equal(state.calls.length, 0);
});

test('prefixed /me and /sites work with a verified bearer token like bare routes', async () => {
  const results = [];
  for (const prefix of PREFIXES) {
    reset();
    const me = await call(prefix, '/me', 'GET', 'valid-token');
    assert.equal(me.status, 200);
    const meData = await me.json();
    assert.equal(meData.ok, true);
    assert.equal(meData.user.id, USER);
    assert.equal(meData.profile.display_name, 'Synthetic User');
    const sites = await call(prefix, '/sites', 'GET', 'valid-token');
    assert.equal(sites.status, 200);
    const sitesData = await sites.json();
    assert.equal(sitesData.ok, true);
    assert.deepEqual(sitesData.data, []);
    assert.equal(state.authCalls, 2);
    results.push([meData, sitesData]);
  }
  for (const item of results) assert.deepEqual(item, results[0]);
});

test('OPTIONS returns 204 with existing CORS headers for bare and hosted prefixes without network', async () => {
  reset();
  const headers = [];
  for (const prefix of PREFIXES) {
    const res = await call(prefix, '/sites', 'OPTIONS');
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('access-control-allow-methods'), 'GET, POST, PUT, PATCH, OPTIONS');
    assert.equal(res.headers.get('access-control-allow-headers'), 'authorization, content-type, idempotency-key, apikey');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(await res.text(), '');
    headers.push(['access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'content-type', 'cache-control'].map((k) => res.headers.get(k)));
  }
  for (const h of headers) assert.deepEqual(h, headers[0]);
  assert.equal(state.calls.length, 0);
});
