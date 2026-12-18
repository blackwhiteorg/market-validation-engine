// Offline dashboard delivery tests (#722). No network, browser or real customer data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildDelivery } from '../website-builder/panel/site-delivery.js';

const HTML = fs.readFileSync(new URL('../website-builder/panel/dashboard.html', import.meta.url), 'utf8');
const JS = fs.readFileSync(new URL('../website-builder/panel/dashboard.js', import.meta.url), 'utf8');
const TECH = /\b(GitHub|Supabase|Issue|PR|Agent|Bot|token|draft|active|archived|failed|blocked|partial|ready-for-preview|published|shop|corporate|catalog)\b/i;
const tick = () => new Promise((r) => setTimeout(r, 0));
const textNoUrl = (el) => el.textContent.replace(/https:\/\/\S+/g, ' ');

function makeEl(tag, copied = {}) {
  const classes = new Set();
  const listeners = {};
  const el = {
    tag, id: '', children: [], _text: '', className: '', disabled: false, href: '', value: '', attrs: {}, style: {},
    classList: {
      toggle(k, on) { if (on === undefined) { classes.has(k) ? classes.delete(k) : classes.add(k); } else if (on) classes.add(k); else classes.delete(k); },
      contains(k) { return classes.has(k); }
    },
    setAttribute(k, v) { el.attrs[k] = String(v); },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    appendChild(c) { el.children.push(c); return c; },
    removeChild(c) { el.children = el.children.filter((x) => x !== c); return c; },
    select() { if (tag === 'textarea') copied.text = el.value; },
    blur() {},
    click() { (listeners.click || []).forEach((fn) => fn()); },
    get textContent() { return el._text + el.children.map((c) => c.textContent).join(' '); },
    set textContent(v) { el._text = String(v); el.children = []; }
  };
  return el;
}

async function mount(sites, { withLib = true, configured = true } = {}) {
  const ids = ['loading', 'empty', 'list-wrap', 'list', 'pageinfo', 'prev', 'next', 'cd', 'cd-msg', 'cd-retry', 'logout'];
  const elements = Object.fromEntries(ids.map((id) => [id, makeEl('div')]));
  const copied = { text: '' };
  const winListeners = {};
  const doc = {
    cookie: '', body: makeEl('body', copied), execCommand: () => true,
    getElementById: (id) => elements[id],
    createElement: (tag) => makeEl(tag, copied)
  };
  const win = {
    addEventListener(t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); },
    location: { href: '' }
  };
  if (withLib) win.MVEDelivery = { buildDelivery };
  win.MVE_PANEL_CONFIG = { configured, apiBase: '/functions/v1/website-builder-api' };
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, method: init.method });
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: sites, page: { page: 1, total_pages: 1 } }) };
  };
  const navigator = { clipboard: { writeText: async (u) => { copied.text = u; } } };
  vm.runInNewContext(JS, { window: win, document: doc, fetch, navigator, Intl, Promise, console, setTimeout, URL }, { filename: 'dashboard.js' });
  for (let i = 0; i < 5; i++) await tick();
  return { elements, win, winListeners, calls, copied };
}

function walk(node, out = []) {
  out.push(node);
  for (const c of node.children || []) walk(c, out);
  return out;
}
const bySite = (list) => Object.fromEntries(list.children.map((c) => [c.attrs['data-site-id'], c]));

const active = (id, name, slug) => ({ id, name, site_type: 'corporate', status: 'active', public_slug: slug, updated_at: '2026-12-17T10:00:00Z' });
const draft = (id, name, tasks) => ({ id, name, site_type: 'shop', status: 'draft', updated_at: '2026-12-17T10:00:00Z', ...(tasks ? { tasks } : {}) });

test('dashboard loads site-delivery.js and keeps safe DOM without storage or route leaks', () => {
  assert.match(HTML, /import\s*\{\s*buildDelivery\s*\}\s*from\s*["']\.\/site-delivery\.js["']/);
  assert.match(JS, /buildDelivery/);
  assert.doesNotMatch(JS, /innerHTML|localStorage|sessionStorage|user_id|\/sites\//);
  assert.doesNotMatch(HTML, /localStorage|sessionStorage/);
});

test('card states: published link only for active site with valid public_slug', async () => {
  const sites = [
    active('s1', 'سایت منتشرشده', 'my-shop'),
    active('s2', 'نشانی نامعتبر', 'bad slug/../x'),
    { id: 's3', name: 'سایت بایگانی', site_type: 'shop', status: 'archived', public_slug: 'old-shop', updated_at: '2026-12-17T10:00:00Z' },
    draft('s4', 'در حال ساخت', null),
    draft('s5', 'آماده بررسی', [{ id: 't1', status: 'ready-for-preview', created_at: '2026-12-17T11:00:00Z' }]),
    draft('s6', 'دارای خطا', [{ id: 't2', status: 'failed', created_at: '2026-12-17T11:00:00Z' }])
  ];
  const { elements, calls } = await mount(sites);
  assert.deepEqual(calls.map((c) => c.url), ['/functions/v1/website-builder-api/sites?page=1&per_page=12']);
  const cards = bySite(elements.list);
  assert.equal(elements.list.children.length, 6);
  const s1 = walk(cards.s1);
  const links = s1.filter((e) => e.tag === 'a' && /^https:/.test(e.href));
  assert.ok(links.every((a) => a.href === 'https://blackwhiteorg.github.io/market-validation-engine/sites/my-shop/'));
  assert.ok(links.some((a) => a.target === '_blank' && a.rel === 'noopener noreferrer'));
  assert.ok(links.some((a) => a.textContent === 'باز کردن سایت'));
  assert.match(cards.s1.textContent, /منتشر شد/);
  assert.match(cards.s1.textContent, /کپی لینک/);
  assert.match(cards.s1.textContent, /باز کردن سایت/);
  assert.doesNotMatch(textNoUrl(cards.s1), TECH);

  for (const [id, label] of [['s2', /خطا/], ['s3', /بایگانی/], ['s4', /در حال ساخت/], ['s5', /آماده پیش‌نمایش/], ['s6', /خطا/]]) {
    assert.match(cards[id].textContent, label, id);
    assert.equal(walk(cards[id]).some((e) => e.href && /github\.io|blackwhiteorg/.test(e.href)), false, id);
    assert.doesNotMatch(textNoUrl(cards[id]), TECH, id);
  }
  assert.doesNotMatch(elements.list.textContent, /old-shop|bad slug|user_id|other-site/i);
});

test('copy button copies only the published URL and announces Persian status', async () => {
  const { elements, copied } = await mount([active('s1', 'سایت منتشرشده', 'my-shop'), active('s2', 'بدون لینک', '../x')]);
  const cards = bySite(elements.list);
  const btn = walk(cards.s1).find((e) => e.tag === 'button');
  assert.ok(btn && btn.textContent === 'کپی لینک');
  btn.click();
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(copied.text, 'https://blackwhiteorg.github.io/market-validation-engine/sites/my-shop/');
  const msg = walk(cards.s1).find((e) => e.attrs.role === 'status');
  assert.match(msg.textContent, /لینک عمومی کپی شد/);
  const badCopy = walk(cards.s2).find((e) => e.tag === 'button');
  assert.equal(badCopy, undefined);
});

test('delivery renders only after site-delivery module is ready and exposes no other site data', async () => {
  const sites = [active('s1', 'سایت منتشرشده', 'my-shop')];
  const before = await mount(sites, { withLib: false });
  assert.equal(walk(bySite(before.elements.list).s1).some((e) => e.tag === 'button'), false);
  assert.match(bySite(before.elements.list).s1.textContent, /فعال/);
  before.win.MVEDelivery = { buildDelivery };
  before.winListeners['mve:delivery-ready'].forEach((fn) => fn());
  const after = bySite(before.elements.list).s1;
  assert.ok(walk(after).some((e) => e.tag === 'a' && e.href === 'https://blackwhiteorg.github.io/market-validation-engine/sites/my-shop/'));
  assert.match(after.textContent, /منتشر شد/);
  assert.doesNotMatch(after.textContent, /سایت دیگر|user_id|other-site/i);
});

// Offline live-shaped test for the login/onboarding page wired to website-builder-api (#825).
{
const LIVE = '/functions/v1/website-builder-api';
const SITE_A = '11111111-1111-4111-8111-111111111111';
const appEl = (id) => {
  const c = new Set(), l = {};
  return {
    id, value: '', _text: '', children: [],
    get textContent() { return this._text + this.children.map((c) => c.textContent || '').join(' '); },
    set textContent(v) { this._text = String(v); this.children = []; },
    classList: { add: (x) => c.add(x), remove: (x) => c.delete(x), toggle(x, on) { (on === undefined ? !c.has(x) : on) ? c.add(x) : c.delete(x); }, contains: (x) => c.has(x) },
    addEventListener: (t, fn) => (l[t] ||= []).push(fn),
    dispatch(t) { (l[t] || []).forEach((fn) => fn({ preventDefault() {} })); },
    querySelectorAll: () => [], querySelector: () => null,
    appendChild(x) { this.children.push(x); return x; }, setAttribute() {}, focus() {},
  };
};
const appNodes = new Proxy({}, { get: (o, id) => typeof id === 'string' ? (o[id] || (o[id] = appEl(id))) : null });
const appStore = {}, appCalls = [];
let appMode = 'ok';
const appSite = { id: SITE_A, name: 'فروشگاه من', site_type: 'shop', status: 'draft' };
const appHandler = async (url, method) => {
  if (url.includes('/auth/v1/token')) return { status: 200, body: { access_token: 'access-abc', refresh_token: 'refresh-abc', expires_in: 3600, user: { id: 'u1' } } };
  if (url === `${LIVE}/sites` && method === 'GET') {
    if (appMode === '401' || appMode === '403' || appMode === '429') return { status: Number(appMode), body: { ok: false, error: { code: 'error' } } };
    return { status: 200, body: { ok: true, data: [appSite], page: { has_more: false } } };
  }
  if (url === `${LIVE}/sites` && method === 'POST') {
    if (appMode === '422') return { status: 422, body: { ok: false, error: { code: 'validation_failed', fields: { name: 'نام سایت را درست وارد کنید.' } } } };
    if (appMode === '409' || appMode === '429') return { status: Number(appMode), body: { ok: false, error: { code: 'error' } } };
    return { status: 201, body: { ok: true, site: appSite } };
  }
  return { status: 404, body: {} };
};
globalThis.window = { MVE_SUPABASE_URL: 'https://demo.supabase.co', MVE_SUPABASE_ANON_KEY: 'anon-key' };
globalThis.localStorage = { getItem: (k) => (k in appStore ? appStore[k] : null), setItem: (k, v) => { appStore[k] = String(v); }, removeItem: (k) => { delete appStore[k]; } };
globalThis.location = { origin: 'http://localhost', hash: '', search: '', pathname: '/index.html' };
globalThis.history = { replaceState() {} };
globalThis.document = { getElementById: (id) => appNodes[id] || null, createElement: () => appEl('c'), querySelector: () => null, querySelectorAll: () => [], cookie: '' };
globalThis.fetch = async (url, opts = {}) => {
  const body = opts.body ? JSON.parse(opts.body) : null;
  const headers = { ...(opts.headers || {}) };
  appCalls.push({ url, method: opts.method, headers, credentials: opts.credentials, body });
  const r = await appHandler(url, opts.method);
  return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => JSON.stringify(r.body), json: async () => r.body };
};
await import('../website-builder/panel/app.js');
const appTick = () => new Promise((r) => setTimeout(r, 10));
const appVisible = (id) => !appNodes[id].classList.contains('hide');
const submitOnboard = async (name) => {
  appNodes['go-onboard'].dispatch('click');
  appNodes['o-desc'].value = 'دفتر خدمات فنی';
  appNodes['o-name'].value = name;
  appNodes['o-type'].value = 'shop';
  appNodes['f-onboard'].dispatch('submit');
  await appTick(); await appTick();
};

test('login and site creation use the live API base with apikey/Bearer, omit cookies and send idempotency key', async () => {
  await appTick();
  appNodes['go-login'].dispatch('click');
  appNodes['a-email'].value = 'a@example.test';
  appNodes['a-pass'].value = 'longpassword123';
  appNodes['f-auth'].dispatch('submit');
  await appTick(); await appTick();
  const get = appCalls.find((c) => c.url === `${LIVE}/sites` && c.method === 'GET');
  assert.ok(get, 'GET live /sites was not called');
  assert.equal(appCalls.some((c) => c.url.includes('/api/v1')), false);
  assert.ok(appVisible('v-sites'));
  assert.match(appNodes['s-list'].textContent, /فروشگاه من/);
  await submitOnboard('فروشگاه تازه');
  const post = appCalls.find((c) => c.url === `${LIVE}/sites` && c.method === 'POST');
  assert.ok(post, 'POST live /sites was not called');
  assert.deepEqual(post.body, { name: 'فروشگاه تازه', site_type: 'shop' });
  assert.match(post.headers['Idempotency-Key'], /^[0-9a-f-]{36}$/i);
  for (const c of [get, post]) {
    assert.equal(c.headers.apikey, 'anon-key');
    assert.equal(c.headers.Authorization, 'Bearer access-abc');
    assert.equal(c.headers.Cookie, undefined);
    assert.equal(c.headers['X-CSRF-Token'], undefined);
    assert.equal(c.credentials, 'omit');
  }
});

test('login/onboarding page maps live 403, 409, 422, 429 and 401 responses to Persian messages', async () => {
  appMode = '429';
  appNodes['s-retry'].dispatch('click');
  await appTick(); await appTick();
  assert.equal(appNodes['s-msg'].textContent, 'کمی بعد دوباره تلاش کنید.');
  appMode = '403';
  appNodes['s-retry'].dispatch('click');
  await appTick(); await appTick();
  assert.equal(appNodes['s-msg'].textContent, 'این بخش برای شما باز نیست.');
  appMode = '422';
  await submitOnboard('سایت نامعتبر');
  assert.equal(appNodes['o-msg'].textContent, 'اطلاعات درست نیست.');
  appMode = '409';
  await submitOnboard('سایت تکراری');
  assert.equal(appNodes['o-msg'].textContent, 'این درخواست قبلاً ثبت شده است.');
  appMode = '429';
  await submitOnboard('سایت پرتکرار');
  assert.equal(appNodes['o-msg'].textContent, 'کمی بعد دوباره تلاش کنید.');
  appMode = '401';
  appNodes['s-retry'].dispatch('click');
  await appTick(); await appTick();
  assert.ok(appVisible('v-auth'));
  assert.equal(appNodes['auth-msg'].textContent, 'دوباره وارد شوید.');
});
}


test('public config: single source priority, safe install and empty example', async () => {
  const { readPanelConfig, installPanelConfig, PANEL_PUBLIC_CONFIG_EXAMPLE, LIVE_WEBSITE_BUILDER_API_BASE } = await import('../website-builder/panel/config.js');
  const meta = { content: '' };
  const fakeWin = {
    MVE_SUPABASE_URL: 'https://demo.supabase.co/',
    MVE_SUPABASE_ANON_KEY: 'demo-anon-key',
    MVE_CONFIG: { supabaseUrl: 'https://ignored.supabase.co' },
    document: { querySelector: () => meta },
  };
  const cfg = readPanelConfig(fakeWin);
  assert.equal(cfg.supabaseUrl, 'https://demo.supabase.co');
  assert.equal(cfg.supabaseAnonKey, 'demo-anon-key');
  assert.equal(cfg.apiBase, LIVE_WEBSITE_BUILDER_API_BASE);
  assert.equal(cfg.configured, true);
  assert.equal(readPanelConfig({ MVE_CONFIG: { websiteBuilderApiBase: '/custom/' } }).apiBase, '/custom');
  assert.equal(readPanelConfig({ MVE_API_BASE: '/legacy', document: { querySelector: () => ({ content: '/meta' }) } }).apiBase, '/meta');
  assert.equal(installPanelConfig(fakeWin).apiBase, LIVE_WEBSITE_BUILDER_API_BASE);
  assert.equal(meta.content, LIVE_WEBSITE_BUILDER_API_BASE);
  const empty = readPanelConfig({ MVE_CONFIG: {}, document: { querySelector: () => null } });
  assert.equal(empty.configured, false);
  assert.equal(empty.apiBase, LIVE_WEBSITE_BUILDER_API_BASE);
  assert.equal(PANEL_PUBLIC_CONFIG_EXAMPLE.supabaseUrl, '');
  assert.equal(PANEL_PUBLIC_CONFIG_EXAMPLE.supabaseAnonKey, '');
  assert.equal(PANEL_PUBLIC_CONFIG_EXAMPLE.websiteBuilderApiBase, LIVE_WEBSITE_BUILDER_API_BASE);
  assert.match(fs.readFileSync(new URL('config.example.js', new URL('../website-builder/panel/', import.meta.url)), 'utf8'), /supabaseUrl:\s*''/);
});

test('panel sources use the live API base and contain no legacy default or real secret', async () => {
  await import('../website-builder/panel/config.js');
  const dir = new URL('../website-builder/panel/', import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => /\.(js|mjs|html)$/.test(f));
  for (const f of files) {
    const src = fs.readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(src, /\/api\/v1/, f);
    assert.doesNotMatch(src, /service_role|SUPABASE_SERVICE|eyJ[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{16,}/, f);
  }
  assert.ok(files.includes('config.js'));
  assert.ok(files.includes('config.example.js'));
  assert.match(fs.readFileSync(new URL('config.example.js', dir), 'utf8'), /supabaseUrl:\s*''/);
});

test('unconfigured panel shows Persian message and stops before any request', async () => {
  const { PANEL_CONFIG_ERROR_MESSAGE, LIVE_WEBSITE_BUILDER_API_BASE } = await import('../website-builder/panel/config.js');
  const { createRequestCenterApi } = await import('../website-builder/panel/request-center.js');
  const { createWorkspaceApi } = await import('../website-builder/panel/site-workspace.js');
  const { createSitesApi } = await import('../website-builder/panel/site-creation-wizard.js');
  const { elements, calls } = await mount([active('s1', 'سایت', 'demo')], { configured: false });
  assert.equal(calls.length, 0);
  assert.equal(elements['cd-msg'].textContent, PANEL_CONFIG_ERROR_MESSAGE);
  assert.equal(elements['cd'].classList.contains('hide'), false);
  let fetched = 0;
  const prevFetch = globalThis.fetch, prevPanelConfig = globalThis.MVE_PANEL_CONFIG;
  globalThis.fetch = async () => { fetched++; return { ok: true, status: 200, json: async () => ({}) }; };
  globalThis.MVE_PANEL_CONFIG = { configured: false, apiBase: LIVE_WEBSITE_BUILDER_API_BASE };
  try {
    await assert.rejects(() => createRequestCenterApi({}).listSites(), (e) => e.code === 'config_missing');
    await assert.rejects(() => createWorkspaceApi({}).getSite('site-1'), (e) => e.code === 'config_missing');
    await assert.rejects(() => createSitesApi({}).createSite({ name: 'سایت آزمایشی', site_type: 'corporate', template_id: 'corporate-v1' }, 'idem-key-12345678'), (e) => e.code === 'config_missing');
    assert.equal(fetched, 0);
  } finally { globalThis.fetch = prevFetch; if (prevPanelConfig === undefined) delete globalThis.MVE_PANEL_CONFIG; else globalThis.MVE_PANEL_CONFIG = prevPanelConfig; }
});
