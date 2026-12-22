// Tests for the read-only Cloudflare preflight script (Issue #942).
// No network and no Cloudflare credentials are used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runPreflight, redact, API_BASE } from '../scripts/cloudflare-preflight.mjs';

const TOKEN = 'qa-fake-cloudflare-token-value';
const ACCOUNT = 'acct-123';

function makeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method, headers: init.headers });
    const path = url.startsWith(API_BASE) ? url.slice(API_BASE.length) : url;
    const result = await handler(path, init, calls.length);
    if (result instanceof Response) return result;
    const { status = 200, body = {} } = result || {};
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { fetchImpl, calls };
}

const ok = (result) => ({ status: 200, body: { success: true, result, errors: [] } });

function fullRoutes() {
  return (path) => {
    if (path === '/user/tokens/verify') return ok({ id: 'tok-1', status: 'active' });
    if (path === `/accounts/${ACCOUNT}/workers/scripts`) return ok([{ id: 'static-publisher-panel' }]);
    if (path === `/accounts/${ACCOUNT}/workers/subdomains`) return ok({ subdomain: 'example-sub' });
    if (path === `/accounts/${ACCOUNT}/r2/buckets`) return ok({ buckets: [{ name: 'sites-bucket' }] });
    if (path === '/zones?name=chabooksaz.ir') {
      return ok([{ id: 'zone-1', name: 'chabooksaz.ir', status: 'active', name_servers: ['a.ns.cloudflare.com'] }]);
    }
    if (path === `/accounts/${ACCOUNT}/challenges/widgets`) return ok([{ name: 'panel-widget' }]);
    return { status: 404, body: { success: false, errors: [{ message: `unexpected path ${path}` }] } };
  };
}

test('preflight: missing token fails before any network call', async () => {
  const { fetchImpl, calls } = makeFetch(fullRoutes());
  const logged = [];
  const res = await runPreflight({ env: {}, fetchImpl, log: (l) => logged.push(l) });
  assert.equal(res.ok, false);
  assert.equal(calls.length, 0);
  assert.equal(res.checks[0].status, 'FAIL');
  assert.match(logged.join('\n'), /CLOUDFLARE_API_TOKEN/);
});

test('preflight: full read-only success uses GET only and never prints the token', async () => {
  const { fetchImpl, calls } = makeFetch(fullRoutes());
  const logged = [];
  const env = {
    CLOUDFLARE_API_TOKEN: TOKEN,
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
    CF_ZONE_NAME: 'chabooksaz.ir',
    CF_BUCKET_NAME: 'sites-bucket',
    CF_CHECK_TURNSTILE: '1',
  };
  const res = await runPreflight({ env, fetchImpl, log: (l) => logged.push(l) });
  assert.equal(res.ok, true);
  assert.ok(calls.length >= 6);
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.equal(c.url.startsWith(`${API_BASE}/`), true);
    assert.equal(c.headers.Authorization, `Bearer ${TOKEN}`);
  }
  const text = logged.join('\n');
  assert.equal(text.includes(TOKEN), false);
  assert.match(text, /READY/);
  const byId = Object.fromEntries(res.checks.map((c) => [c.id, c.status]));
  assert.equal(byId.token, 'PASS');
  assert.equal(byId.account, 'PASS');
  assert.equal(byId.workers_read, 'PASS');
  assert.equal(byId.workers_dev_subdomain, 'PASS');
  assert.equal(byId.r2_read, 'PASS');
  assert.equal(byId.r2_bucket_exists, 'PASS');
  assert.equal(byId.zone, 'PASS');
  assert.equal(byId.turnstile_read, 'PASS');
});

test('preflight: discovers a single account, but refuses ambiguous or empty account lists', async () => {
  const single = makeFetch((path) => {
    if (path === '/user/tokens/verify') return ok({ status: 'active' });
    if (path === '/accounts') return ok([{ id: ACCOUNT, name: 'one' }]);
    if (path === `/accounts/${ACCOUNT}/workers/scripts`) return ok([]);
    if (path === `/accounts/${ACCOUNT}/workers/subdomains`) return ok({ subdomain: 'sub' });
    if (path === `/accounts/${ACCOUNT}/r2/buckets`) return ok({ buckets: [] });
    return { status: 404, body: {} };
  });
  const env = { CLOUDFLARE_API_TOKEN: TOKEN };
  const res1 = await runPreflight({ env, fetchImpl: single.fetchImpl, log: () => {} });
  assert.equal(res1.ok, true);
  assert.equal(res1.checks.find((c) => c.id === 'account').status, 'WARN');

  const many = makeFetch((path) => {
    if (path === '/user/tokens/verify') return ok({ status: 'active' });
    if (path === '/accounts') return ok([{ id: 'a' }, { id: 'b' }]);
    return { status: 404, body: {} };
  });
  const res2 = await runPreflight({ env, fetchImpl: many.fetchImpl, log: () => {} });
  assert.equal(res2.ok, false);
  assert.equal(res2.checks.find((c) => c.id === 'account').status, 'FAIL');

  const none = makeFetch((path) => {
    if (path === '/user/tokens/verify') return ok({ status: 'active' });
    if (path === '/accounts') return { status: 403, body: { success: false, errors: [{ message: 'forbidden' }] } };
    return { status: 404, body: {} };
  });
  const res3 = await runPreflight({ env, fetchImpl: none.fetchImpl, log: () => {} });
  assert.equal(res3.ok, false);
  assert.match(res3.checks.find((c) => c.id === 'account').detail, /403/);
});

test('preflight: invalid token fails and redacts echoed token values', async () => {
  const { fetchImpl } = makeFetch(() => ({
    status: 401,
    body: { success: false, errors: [{ message: `invalid token ${TOKEN}` }] },
  }));
  const logged = [];
  const res = await runPreflight({
    env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
    fetchImpl,
    log: (l) => logged.push(l),
  });
  assert.equal(res.ok, false);
  assert.equal(res.checks[0].id, 'token');
  assert.equal(res.checks[0].status, 'FAIL');
  assert.equal(logged.join('\n').includes(TOKEN), false);
  assert.match(logged.join('\n'), /\[REDACTED\]/);
});

test('preflight: account-owned token verify fallback works when /user/tokens/verify is not accepted', async () => {
  const { fetchImpl, calls } = makeFetch((path) => {
    if (path === '/user/tokens/verify') return { status: 404, body: { success: false, errors: [] } };
    if (path === `/accounts/${ACCOUNT}/tokens/verify`) return ok({ status: 'active' });
    if (path === `/accounts/${ACCOUNT}/workers/scripts`) return ok([]);
    if (path === `/accounts/${ACCOUNT}/workers/subdomains`) return ok({});
    if (path === `/accounts/${ACCOUNT}/r2/buckets`) return ok({ buckets: [] });
    return { status: 404, body: {} };
  });
  const res = await runPreflight({
    env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
    fetchImpl,
    log: () => {},
  });
  assert.equal(res.checks.find((c) => c.id === 'token').status, 'PASS');
  assert.equal(res.ok, true);
  assert.ok(calls.some((c) => c.url.endsWith(`/accounts/${ACCOUNT}/tokens/verify`)));
});

test('preflight: missing Workers or R2 read permission is FAIL and not READY', async () => {
  const { fetchImpl } = makeFetch((path) => {
    if (path === '/user/tokens/verify') return ok({ status: 'active' });
    if (path === `/accounts/${ACCOUNT}/workers/scripts`) {
      return { status: 403, body: { success: false, errors: [{ message: 'Authentication error: no permission' }] } };
    }
    if (path === `/accounts/${ACCOUNT}/workers/subdomains`) return ok({});
    if (path === `/accounts/${ACCOUNT}/r2/buckets`) return ok({ buckets: [] });
    return { status: 404, body: {} };
  });
  const res = await runPreflight({
    env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
    fetchImpl,
    log: () => {},
  });
  assert.equal(res.ok, false);
  const workers = res.checks.find((c) => c.id === 'workers_read');
  assert.equal(workers.status, 'FAIL');
  assert.match(workers.detail, /Workers Scripts Read/);
  assert.match(workers.detail, /403/);
});

test('preflight: zone missing is WARN and does not break workers.dev readiness', async () => {
  const { fetchImpl } = makeFetch((path) => {
    if (path === '/user/tokens/verify') return ok({ status: 'active' });
    if (path === `/accounts/${ACCOUNT}/workers/scripts`) return ok([]);
    if (path === `/accounts/${ACCOUNT}/workers/subdomains`) return ok({ subdomain: 'sub' });
    if (path === `/accounts/${ACCOUNT}/r2/buckets`) return ok({ buckets: [] });
    if (path === '/zones?name=chabooksaz.ir') {
      return { status: 403, body: { success: false, errors: [{ message: 'zone not found' }] } };
    }
    return { status: 404, body: {} };
  });
  const res = await runPreflight({
    env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CF_ZONE_NAME: 'chabooksaz.ir' },
    fetchImpl,
    log: () => {},
  });
  assert.equal(res.ok, true);
  assert.equal(res.checks.find((c) => c.id === 'zone').status, 'WARN');
  assert.match(res.checks.find((c) => c.id === 'zone').detail, /ArvanCloud/);
});

test('preflight: network errors and timeout are reported without throwing', async () => {
  const fetchImpl = async () => {
    throw new Error(`network down for ${TOKEN}`);
  };
  const logged = [];
  const res = await runPreflight({
    env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
    fetchImpl,
    log: (l) => logged.push(l),
  });
  assert.equal(res.ok, false);
  assert.equal(res.checks[0].status, 'FAIL');
  assert.equal(logged.join('\n').includes(TOKEN), false);

  const aborting = async (_url, init) => {
    assert.ok(init.signal instanceof AbortSignal);
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  };
  const res2 = await runPreflight({
    env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
    fetchImpl: aborting,
    log: () => {},
  });
  assert.equal(res2.ok, false);
  assert.match(res2.checks[0].detail, /timeout/);
});

test('redact removes the token and Bearer headers', () => {
  const out = redact(`Authorization: Bearer abc.def-123 token=${TOKEN}`, TOKEN);
  assert.equal(out.includes(TOKEN), false);
  assert.equal(out.includes('abc.def-123'), false);
  assert.match(out, /\[REDACTED\]/);
});
