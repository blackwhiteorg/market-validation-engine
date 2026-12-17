import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const file = new URL('../renderer/public-form-client.js', import.meta.url).pathname;
const c = createRequire(import.meta.url)(file);
const eq = assert.equal, deq = assert.deepEqual;
const base = { apiBase: 'https://x.supabase.co/functions/v1/website-builder-api', publishableKey: 'sb_publishable_demo_key_1234', siteSlug: 'demo-site', siteType: 'shop' };
const order = { customer_name: 'نام', customer_phone: '09120000000', items: [{ item_name: 'کالا', unit_price: 1000, quantity: 2 }] };
const rep = (status, body) => ({ status, text: async () => JSON.stringify(body) });
const jwt = (role) => 'x.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.y';
test('config', () => {
['corporate', 'catalog', 'shop'].forEach((siteType) => eq(c.normalizeConfig({ ...base, siteType }).ok, true));
eq(c.normalizeConfig({ ...base, publishableKey: jwt('anon') }).ok, true);
for (const bad of [{}, { ...base, apiBase: 'http://x/functions/v1/website-builder-api' },
{ ...base, publishableKey: 'sb_secret_12345678' }, { ...base, publishableKey: jwt('service_role') }]) eq(c.normalizeConfig(bad).ok, false);
});
test('builders and 201 public POST', async () => {
const o = c.buildOrder({ ...order, customer_name: ' نام ', customer_email: 'A@B.TEST', currency: 'irr', items: JSON.stringify(order.items) });
deq(o.payload, { customer_name: 'نام', customer_phone: '09120000000', customer_email: 'a@b.test', customer_note: null, currency: 'IRR', items: order.items });
for (const bad of [{}, { ...order, customer_phone: '12' }, { ...order, items: [] }]) eq(c.buildOrder(bad).ok, false);
eq(c.buildLead({ message: 'x' }).fields.contact, 'phone_or_email_required');
eq(c.buildLead({ phone: '09120000000' }).fields.message, 'required');
const calls = [];
const o2 = await c.submitOrder(base, order, { fetchImpl: async (url, init) => { calls.push([url, init]); return rep(201, { ok: true, order: { id: 'o1' } }); } });

eq(calls[0][0], base.apiBase + '/public/sites/demo-site/orders');
deq(calls[0][1].headers, { apikey: base.publishableKey, 'Content-Type': 'application/json' });
const l = await c.submitLead({ ...base, siteType: 'corporate' }, { phone: '09120000000', message: 'سلام' }, { fetchImpl: async (url, init) => { calls.push([url, init]); return rep(201, { ok: true, lead: { id: 7 } }); } });
eq(l.ok, true); eq(calls[1][0], base.apiBase + '/public/sites/demo-site/leads');
});
test('errors', async () => {
let n = 0; const noFetch = async () => { n++; return rep(201, { ok: true, order: { id: 1 } }); };
eq((await c.submitOrder({ ...base, publishableKey: '' }, order, { fetchImpl: noFetch })).code, 'not_configured');
eq((await c.submitOrder(base, {}, { fetchImpl: noFetch })).code, 'validation_error');
for (const [s, b, code] of [[422, {}, 'validation_error'], [404, {}, 'inactive'], [503, {}, 'inactive'], [200, { ok: true, order: { id: 1 } }, 'invalid_response'], [201, { ok: false }, 'invalid_response']]) {
const r = await c.submitOrder(base, order, { fetchImpl: async () => rep(s, b) });
eq(r.ok, false); eq(r.code, code); assert.match(r.message, /[\u0600-\u06FF]/);
}
eq((await c.submitLead(base, { phone: '09120000000', message: 'x' }, { fetchImpl: async () => { throw Error('x'); } })).code, 'network_error');
});
test('binding and source scan', async () => {
const mk = (data) => { const attrs = { 'data-wb-form': 'lead' }, btn = { disabled: false }, st = { attrs: {}, textContent: '', setAttribute(k, v) { this.attrs[k] = v; } };
const f = { attrs, listeners: {}, data, getAttribute(k) { return attrs[k] || ''; }, setAttribute(k, v) { attrs[k] = v; },
querySelector(s) { return s.includes('submit') ? btn : st; }, addEventListener(k, fn) { this.listeners[k] = fn; } }; return { f, btn, st }; };
const a = mk({}); c.bindPublicForms({ querySelectorAll: () => [a.f] }, {});
eq(a.btn.disabled, true); eq(a.f.attrs['data-wb-state'], 'disabled'); eq(a.st.attrs.role, 'status');
const b = mk({ phone: '09120000000', message: 'سلام' });
globalThis.FormData = class { constructor(f) { this.f = f; } forEach(cb) { for (const k in this.f.data) cb(this.f.data[k], k); } };
c.bindPublicForms({ querySelectorAll: () => [b.f] }, { ...base, fetchImpl: async () => rep(201, { ok: true, lead: { id: 1 } }) });
b.f.listeners.submit({ preventDefault() {} }); await new Promise((r) => setTimeout(r, 20));
eq(b.f.attrs['data-wb-state'], 'success'); eq(b.st.attrs.role, 'status'); delete globalThis.FormData;
const s = fs.readFileSync(file, 'utf8');
for (const x of ['service_role', 'sb_secret_', 'SUPABASE_', 'Authorization', 'Bearer', '/auth/', '/rest/v1']) eq(s.includes(x), false, x);
 assert.match(s, /apikey/);
});
