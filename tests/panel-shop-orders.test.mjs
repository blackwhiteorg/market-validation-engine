// Offline tests for shop orders in the owner panel (#697). No network, no real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorkspaceApi, createWorkspaceController } from '../website-builder/panel/site-workspace.js';
import { renderShopOrders, orderStatusLabel, orderMoneyText } from '../website-builder/panel/shop-orders.js';

const read = (p) => readFileSync(new URL('../website-builder/panel/' + p, import.meta.url), 'utf8');
const J = (b, status = 200) => ({ ok: status < 300, status, json: async () => b });
const siteA = { id: 'site-a', name: 'فروشگاه نمونه', site_type: 'shop', status: 'active' };
const siteB = { id: 'site-b', name: 'فروشگاه دوم', site_type: 'shop', status: 'active' };
const corp = { id: 'site-c', name: 'سایت شرکتی', site_type: 'corporate', status: 'draft' };
const orderA = { id: 'ord-a1', site_id: 'site-a', public_ref: 'REF-A1', status: 'pending', total_amount: 150000, currency: 'IRR', customer_name: 'مشتری آزمایشی', customer_contact: 'تماس-آزمایشی', note: 'توضیح آزمایشی', created_at: '2026-12-17T10:00:00Z' };
const orderB = { id: 'ord-b1', site_id: 'site-b', public_ref: 'REF-B1', status: 'paid', total_amount: 90000, currency: 'IRT', customer_name: 'مشتری دوم', customer_contact: 'تماس-دوم', note: '', created_at: '2026-12-17T11:00:00Z' };
const itemA = { id: 'it-a1', site_id: 'site-a', order_id: 'ord-a1', product_id: 'p-a1', title_snapshot: 'کالای آزمایشی', quantity: 2, unit_price: 75000, created_at: '2026-12-17T10:00:00Z' };
const itemB = { id: 'it-b1', site_id: 'site-b', order_id: 'ord-b1', product_id: 'p-b1', title_snapshot: 'کالای دوم', quantity: 1, unit_price: 90000, created_at: '2026-12-17T11:00:00Z' };

function makeEnv() {
  const sites = { 'site-a': { site: siteA, owner: 'user-a', orders: [orderA], items: [itemA] }, 'site-b': { site: siteB, owner: 'user-b', orders: [orderB], items: [itemB] }, 'site-c': { site: corp, owner: 'user-a', orders: [], items: [] } };
  const calls = [];
  const fetchFor = (user, token) => async (url, init = {}) => {
    const u = new URL(url, 'https://panel.test');
    const p = u.pathname.replace(/^\/(?:functions\/v1\/website-builder-api|api\/v1)/, '');
    calls.push({ user, method: init.method || 'GET', path: p });
    const own = p.match(/^\/sites\/([^/]+)(?:\/([^/]+))?$/);
    if (!own) return J({}, 404);
    const entry = sites[own[1]];
    if (!entry) return J({}, 404);
    if (entry.owner !== user || token !== 'token-' + user) return J({}, entry.owner === user ? 401 : 404);
    const sub = own[2] || '';
    if (!sub) return J({ site: entry.site });
    if (sub === 'settings') return J({ settings: { settings_json: {}, version: 1 } });
    if (sub === 'pages' || sub === 'tasks') return J({ data: [] });
    if (sub === 'orders') return J({ data: entry.orders });
    if (sub === 'order_items') return J({ data: entry.items });
    return J({}, 404);
  };
  return { calls, fetchFor };
}

test('owner sees only own shop orders with items and contact', async () => {
  const { fetchFor, calls } = makeEnv();
  const api = createWorkspaceApi({ fetchImpl: fetchFor('user-a', 'token-user-a') });
  const c = createWorkspaceController({ api });
  const st = await c.load('site-a');
  assert.equal(st.phase, 'ready');
  assert.equal(st.sections.orders.state, 'ready');
  assert.equal(st.orders.length, 1);
  assert.equal(st.orders[0].id, 'ord-a1');
  assert.equal(st.orders[0].status, 'pending');
  assert.equal(st.orders[0].customer_name, 'مشتری آزمایشی');
  assert.equal(st.orders[0].customer_contact, 'تماس-آزمایشی');
  assert.deepEqual(st.orders[0].items.map((i) => [i.title, i.quantity, i.unit_price]), [['کالای آزمایشی', 2, 75000]]);
  assert.ok(calls.some((x) => x.path === '/sites/site-a/orders'));
  assert.ok(calls.some((x) => x.path === '/sites/site-a/order_items'));
  assert.equal(calls.some((x) => /site-b/.test(x.path)), false);
});

test('two-site isolation: second owner gets only second-site orders; foreign rows are filtered', async () => {
  const { fetchFor } = makeEnv();
  const apiB = createWorkspaceApi({ fetchImpl: fetchFor('user-b', 'token-user-b') });
  const stB = await createWorkspaceController({ api: apiB }).load('site-b');
  assert.equal(stB.sections.orders.state, 'ready');
  assert.deepEqual(stB.orders.map((o) => o.id), ['ord-b1']);
  assert.deepEqual(stB.orders[0].items.map((i) => i.id), ['it-b1']);
  // Defensive filter: if a response ever includes another site's rows, the panel drops them.
  const leaked = createWorkspaceApi({ fetchImpl: async (url) => {
    if (url.endsWith('/sites/site-b/orders')) return J({ data: [orderB, orderA] });
    if (url.endsWith('/sites/site-b/order_items')) return J({ data: [itemB, itemA, { ...itemA, id: 'it-x', site_id: 'site-b', order_id: 'ord-a1' }] });
    return J({}, 404);
  } });
  const got = await leaked.getOrders('site-b');
  assert.deepEqual(got.orders.map((o) => o.id), ['ord-b1']);
  assert.deepEqual(got.orders[0].items.map((i) => i.id), ['it-b1']);
  // Non-owner direct calls are rejected and reveal no orders.
  await assert.rejects(() => apiB.getOrders('site-a'), (e) => e.code === 'not_found' && e.status === 404);
  const apiA = createWorkspaceApi({ fetchImpl: fetchFor('user-a', 'token-user-a') });
  await assert.rejects(() => apiA.getOrders('site-b'), (e) => e.code === 'not_found' && e.status === 404);
});

test('unauthorized, forbidden and incomplete order responses fail without data', async () => {
  const unauth = createWorkspaceApi({ fetchImpl: async () => J({}, 401) });
  await assert.rejects(() => unauth.getOrders('site-a'), (e) => e.code === 'unauthenticated');
  const forbidden = createWorkspaceApi({ fetchImpl: async () => J({}, 403) });
  await assert.rejects(() => forbidden.getOrders('site-a'), (e) => e.code === 'forbidden');
  const malformed = createWorkspaceApi({ fetchImpl: async () => J({ data: 'bad' }) });
  await assert.rejects(() => malformed.getOrders('site-a'), (e) => e.code === 'invalid_response');
  // Missing items route still lets the owner see orders (items marked unavailable).
  const noItems = createWorkspaceApi({ fetchImpl: async (u) => u.endsWith('/orders') ? J({ data: [orderA] }) : J({}, 404) });
  const got = await noItems.getOrders('site-a');
  assert.equal(got.orders.length, 1);
  assert.equal(got.itemsAvailable, false);
  assert.deepEqual(got.orders[0].items, []);
  // Controller keeps missing orders route as a Persian unavailable state.
  const missing = createWorkspaceApi({ fetchImpl: async (u) => {
    if (u.endsWith('/sites/site-a')) return J({ site: siteA });
    if (u.endsWith('/settings')) return J({ settings: { settings_json: {}, version: 1 } });
    if (u.endsWith('/pages') || u.endsWith('/tasks')) return J({ data: [] });
    return J({}, 404);
  } });
  const st = await createWorkspaceController({ api: missing }).load('site-a');
  assert.equal(st.phase, 'ready');
  assert.equal(st.sections.orders.state, 'unavailable');
  assert.deepEqual(st.orders, []);
  // Corporate sites do not request shop orders.
  const env = makeEnv();
  const apiCorp = createWorkspaceApi({ fetchImpl: env.fetchFor('user-a', 'token-user-a') });
  const stCorp = await createWorkspaceController({ api: apiCorp }).load('site-c');
  assert.equal(stCorp.sections.orders.state, 'not_applicable');
  assert.equal(env.calls.some((x) => x.path.includes('/orders')), false);
});

test('orders view renders Persian states and owner-only details with escaping', () => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const fmt = (v) => 'زمان ' + v;
  assert.match(renderShopOrders({ section: undefined, orders: [] }), /در حال بارگذاری سفارش‌ها…/);
  assert.match(renderShopOrders({ section: { state: 'loading' }, orders: [] }), /در حال بارگذاری سفارش‌ها…/);
  assert.match(renderShopOrders({ section: { state: 'ready' }, orders: [] }), /هنوز سفارشی ثبت نشده است\./);
  assert.match(renderShopOrders({ section: { state: 'unavailable' }, orders: [] }), /فهرست سفارش‌ها هنوز در دسترس نیست\./);
  const err = renderShopOrders({ section: { state: 'error', message: 'بارگذاری سفارش‌ها انجام نشد.' }, orders: [] });
  assert.match(err, /role="alert"/);
  assert.match(err, /بارگذاری سفارش‌ها انجام نشد\./);
  const html = renderShopOrders({ section: { state: 'ready' }, orders: [{ ...orderA, items: [itemA] }], esc, fmt });
  for (const want of ['در انتظار بررسی', 'مشتری آزمایشی', 'تماس-آزمایشی', 'توضیح آزمایشی', 'کالای آزمایشی', '۷۵٬۰۰۰', '۱۵۰٬۰۰۰', 'ریال', 'REF-A1', 'زمان 2026-12-17T10:00:00Z']) assert.ok(html.includes(want), 'missing ' + want);
  assert.equal(html.includes('pending'), false);
  assert.equal(/GitHub|Supabase|Issue|PR|API|JSON|token/i.test(html), false);
  const noItems = renderShopOrders({ section: { state: 'ready' }, orders: [{ ...orderA, items: [] }], esc, fmt });
  assert.match(noItems, /اقلام این سفارش در دسترس نیست\./);
  const xss = renderShopOrders({ section: { state: 'ready' }, orders: [{ ...orderA, customer_name: '<img src=x onerror=1>', note: '<script>bad()</script>', items: [{ ...itemA, title_snapshot: '<b>bad</b>' }] }], esc, fmt });
  assert.equal(xss.includes('<img'), false);
  assert.equal(xss.includes('<script>'), false);
  assert.equal(xss.includes('<b>bad</b>'), false);
  assert.ok(xss.includes('&lt;img'));
  assert.ok(PERSIAN_ALL(orderStatusLabel('pending')));
  assert.ok(PERSIAN_ALL(orderStatusLabel('unknown-status')));
  assert.ok(orderMoneyText(150000, 'IRT').includes('تومان'));
  assert.ok(orderMoneyText(150000, 'IRR').includes('ریال'));
  assert.equal(/NaN/.test(orderMoneyText('bad', 'IRR')), false);
});
function PERSIAN_ALL(s) { return /[\u0600-\u06FF]/.test(s) && !/[A-Za-z]/.test(s); }

test('panel wiring and API routes remain site-scoped and secret-free', () => {
  const ws = read('site-workspace.html');
  const view = read('shop-orders.js');
  const apiSource = readFileSync(new URL('../supabase/functions/website-builder-api/index.ts', import.meta.url), 'utf8');
  assert.match(ws, /shop-orders\.js/);
  assert.match(ws, /orders-section/);
  assert.match(ws, /سفارش‌ها/);
  assert.match(ws, /renderShopOrders/);
  assert.match(ws, /site_type==='shop'/);
  assert.match(view, /export function renderShopOrders/);
  assert.doesNotMatch(view, /fetch\(|localStorage|sessionStorage|document\.cookie/);
  // Existing live API (#684) exposes both read routes filtered by site_id.
  assert.match(apiSource, /orders\?site_id=eq\./);
  assert.match(apiSource, /order_items\?site_id=eq\./);
  assert.match(apiSource, /memberRole/);
  // The new offline fixtures contain no real credentials or customer data.
  const self = readFileSync(new URL(import.meta.url), 'utf8');
  const secretPattern = new RegExp(['service', '_role'].join('') + '|supabase\\.co|postgres:\\/\\/|eyJ[a-zA-Z0-9_-]{10,}');
  assert.doesNotMatch(self, secretPattern);
});
