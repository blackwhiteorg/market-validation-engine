// Offline runtime contract for public lead/order endpoints (#741).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_PATH = path.join(ROOT, 'supabase/functions/website-builder-api/index.ts');
const LEAD = '22222222-2222-4222-8222-222222222222';
const ORDER = '33333333-3333-4333-8333-333333333333';

let handler;
const env = { SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: 'anon-test-key' };
let state;
globalThis.Deno = {
  env: { get: (k) => env[k] },
  serve: (fn) => { handler = fn; },
};
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const method = (init.method || 'GET').toUpperCase();
  const body = init.body ? JSON.parse(String(init.body)) : null;
  state.calls.push({ url: u, method, body, headers: init.headers || {} });
  const rep = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  if (u.includes('/auth/v1/user')) { state.authCalled = true; return rep(401, {}); }
  const siteState = body ? state.sites[body.p_public_slug] : undefined;
  if (u.endsWith('/rest/v1/rpc/wb_create_public_lead')) {
    state.leadRpc.push(body);
    if (siteState !== 'active') return rep(404, { message: 'site_not_found' });
    return rep(200, { id: LEAD, status: 'new', created_at: '2026-12-17T10:00:00.000Z' });
  }
  if (u.endsWith('/rest/v1/rpc/wb_create_public_order')) {
    state.orderRpc.push(body);
    if (siteState !== 'active') return rep(404, { message: 'site_not_found' });
    if (!Array.isArray(body.p_items)) return rep(400, { message: 'validation_failed: items required' });
    const total = body.p_items.reduce((sum, it) => sum + Number(it.unit_price) * Number(it.quantity), 0);
    return rep(200, { id: ORDER, public_ref: 'ord-test', status: 'pending', total_amount: total, currency: 'IRR' });
  }
  return rep(500, { error: 'unexpected' });
};

const raw = fs.readFileSync(API_PATH, 'utf8');
const js = stripTypeScriptTypes(raw.replace(/^import .*$/m, ''), { mode: 'transform' });
await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

function reset() {
  state = { sites: { 'active-site': 'active', 'inactive-site': 'inactive' }, calls: [], leadRpc: [], orderRpc: [], authCalled: false };
}
function call(pathname, payload, headers = {}) {
  return handler(new Request('https://edge.test' + pathname, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload),
  }));
}

test('POST /public/sites/:slug/leads creates new lead via RPC with slug and no PII echo', async () => {
  reset();
  const payload = { name: 'Synthetic Tester', contact: 'lead-contact-test@example.invalid', message: 'synthetic lead message' };
  const res = await call('/public/sites/active-site/leads', payload);
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.deepEqual(data.lead, { id: LEAD, status: 'new', created_at: '2026-12-17T10:00:00.000Z' });
  const text = JSON.stringify(data);
  for (const pii of ['lead-contact-test@example.invalid', 'Synthetic Tester', 'synthetic lead message']) assert.equal(text.includes(pii), false);
  assert.equal(state.leadRpc.length, 1);
  assert.equal(state.leadRpc[0].p_public_slug, 'active-site');
  assert.equal(state.leadRpc[0].p_contact, payload.contact);
  assert.equal(state.leadRpc[0].p_name, payload.name);
  assert.equal(state.leadRpc[0].p_message, payload.message);
  assert.equal(state.authCalled, false);
  assert.equal(state.calls.some((c) => c.url.includes('/rest/v1/leads')), false);
  const rpcCall = state.calls.find((c) => c.url.endsWith('/rpc/wb_create_public_lead'));
  assert.equal(rpcCall.headers.apikey, 'anon-test-key');
  assert.equal(rpcCall.headers.Authorization, 'Bearer anon-test-key');
});

test('lead validation rejects empty contact, empty message and invalid body with 422', async () => {
  reset();
  const cases = [
    { message: 'synthetic message' },
    { contact: '   ', message: 'synthetic message' },
    { contact: 'lead-contact-test@example.invalid' },
    { contact: 'lead-contact-test@example.invalid', message: '   ' },
    { contact: 'c'.repeat(201), message: 'synthetic message' },
    { contact: 'lead-contact-test@example.invalid', message: 'm'.repeat(4001) },
    { contact: 'lead-contact-test@example.invalid', message: 'synthetic message', name: 'n'.repeat(121) },
  ];
  for (const payload of cases) {
    const res = await call('/public/sites/active-site/leads', payload);
    assert.equal(res.status, 422);
    const data = await res.json();
    assert.equal(data.ok, false);
    assert.equal(data.error.code, 'validation_failed');
    assert.equal(typeof data.error.fields.contact, 'string');
    assert.equal(typeof data.error.fields.message, 'string');
    if (payload.contact?.length === 201) assert.equal(data.error.fields.contact, 'too_long');
    if (payload.message?.length === 4001) assert.equal(data.error.fields.message, 'too_long');
    if (payload.name?.length === 121) assert.equal(data.error.fields.name, 'too_long');
    assert.equal(JSON.stringify(data).includes('lead-contact-test@example.invalid'), false);
  }
  assert.equal(state.leadRpc.length, 0);
  const bad = await call('/public/sites/active-site/leads', []);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error.code, 'invalid_request');
  assert.equal(state.authCalled, false);
});

test('unknown/inactive site and malformed slug return 404 without leaking details', async () => {
  reset();
  for (const slug of ['unknown-site', 'inactive-site', 'Bad_Slug']) {
    const leadRes = await call(`/public/sites/${slug}/leads`, { contact: 'c', message: 'm' });
    assert.equal(leadRes.status, 404);
    assert.equal((await leadRes.json()).error.code, 'not_found');
  }
  const orderRes = await call('/public/sites/unknown-site/orders', { items: [{ title: 'x', quantity: 1, unit_price: 1 }] });
  assert.equal(orderRes.status, 404);
  assert.equal((await orderRes.json()).error.code, 'not_found');
  assert.equal(state.leadRpc.length, 2); // unknown/inactive slugs reach RPC; malformed slug is rejected before RPC
  assert.equal(state.orderRpc.length, 1);
  assert.equal(state.authCalled, false);
});

test('POST /public/sites/:slug/orders matches legacy /store/orders behavior and keeps /store routes', async () => {
  reset();
  const payload = {
    customer_name: 'Synthetic Buyer', customer_contact: 'buyer-contact-test@example.invalid',
    note: 'synthetic note', items: [{ title: 'Synthetic Item', quantity: 2, unit_price: 1000 }],
  };
  const res = await call('/public/sites/active-site/orders', payload, { 'idempotency-key': 'idem-12345678' });
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.deepEqual(data.order, { id: ORDER, public_ref: 'ord-test', status: 'pending', total_amount: 2000, currency: 'IRR' });
  const text = JSON.stringify(data);
  for (const pii of ['buyer-contact-test@example.invalid', 'Synthetic Buyer', 'synthetic note']) assert.equal(text.includes(pii), false);
  assert.equal(state.orderRpc.length, 1);
  assert.equal(state.orderRpc[0].p_public_slug, 'active-site');
  assert.equal(state.orderRpc[0].p_idempotency_key, 'idem-12345678');
  assert.deepEqual(state.orderRpc[0].p_items, [{ title: 'Synthetic Item', quantity: 2, unit_price: 1000, product_id: null }]);
  assert.equal(state.authCalled, false);

  reset();
  const old = await call('/store/active-site/orders', payload, { 'idempotency-key': 'idem-12345678' });
  assert.equal(old.status, 201);
  assert.deepEqual(await old.json(), data);
  assert.equal(state.orderRpc.length, 1);
  assert.equal(state.orderRpc[0].p_public_slug, 'active-site');
  assert.equal(state.authCalled, false);

  const oldLead = await call('/store/active-site/leads', { contact: 'c', message: 'm' });
  assert.equal(oldLead.status, 201);
  assert.equal(state.leadRpc.length, 1);
  assert.equal(state.authCalled, false);
});

test('public routes require no user token and source leaks no secret or logs', async () => {
  reset();
  const res = await call('/public/sites/active-site/leads', { contact: 'lead-contact-test@example.invalid', message: 'hi' });
  assert.equal(res.status, 201);
  assert.equal(state.authCalled, false);
  assert.doesNotMatch(raw, /sb_secret_[A-Za-z0-9]/);
  assert.doesNotMatch(raw, /console\.(log|error|warn)/);
  assert.match(raw, /Deno\.env\.get\("SUPABASE_ANON_KEY"\)/);
  assert.match(raw, /rpc\("wb_create_public_lead"/);
  assert.match(raw, /rpc\("wb_create_public_order"/);
});
