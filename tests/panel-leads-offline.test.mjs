// Offline runtime test for the owner leads panel page (issue #740 / #742).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PANEL = path.join(ROOT, 'website-builder/panel');
const HTML = fs.readFileSync(path.join(PANEL, 'leads.html'), 'utf8');
const JS = fs.readFileSync(path.join(PANEL, 'leads.js'), 'utf8').replace(/^import .*$/m, '');
const SITE_A = '11111111-1111-4111-8111-111111111111';
const SITE_B = '44444444-4444-4444-8444-444444444444';
const LEAD_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LEAD_A2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const reply = (status, data) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data) });

function makeEl(tag) {
  const classes = new Set();
  const listeners = {};
  const children = [];
  let text = '';
  const el = {
    tag, id: '', value: '', selected: false, disabled: false, className: '', type: '', attrs: {},
    classList: {
      add: (k) => classes.add(k),
      remove: (k) => classes.delete(k),
      contains: (k) => classes.has(k),
      toggle(k, on) { (on === undefined ? !classes.has(k) : on) ? classes.add(k) : classes.delete(k); },
    },
    setAttribute(k, v) { el.attrs[k] = String(v); },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    dispatch(t) { (listeners[t] || []).forEach((fn) => fn({ preventDefault() {} })); },
    appendChild(c) {
      children.push(c);
      if (tag === 'select' && c.selected) el.value = c.value;
      return c;
    },
    get children() { return children; },
    get textContent() { return text + children.map((c) => c.textContent).join(' '); },
    set textContent(v) { text = String(v); children.length = 0; },
  };
  return el;
}

function mount({ search = '', headers = { apikey: 'demo-apikey' }, fetchImpl }) {
  const ids = ['loading', 'error-view', 'error-msg', 'empty', 'list-wrap', 'retry', 'list', 'list-status'];
  const els = {};
  for (const id of ids) {
    els[id] = makeEl('section');
    els[id].id = id;
    if (['error-view', 'empty', 'list-wrap'].includes(id)) els[id].classList.add('hide');
  }
  const calls = [];
  const doc = {
    getElementById: (id) => els[id] || null,
    createElement: (tag) => makeEl(tag),
  };
  const win = { location: { search }, MVE_WEBSITE_BUILDER_API_BASE: '/functions/v1/website-builder-api' };
  const fetchWrap = async (url, init) => {
    calls.push({ url, init });
    return fetchImpl(url, init);
  };
  const ctx = {
    window: win, document: doc, fetch: fetchWrap, Intl, Promise, Date, URLSearchParams, encodeURIComponent,
    setTimeout, MVEAuth: { apiHeaders: () => headers, authHeaders: () => ({ apikey: 'demo-apikey' }) },
  };
  vm.runInNewContext(JS, ctx, { filename: 'leads.js' });
  const visible = (id) => !els[id].classList.contains('hide');
  return { els, calls, visible, doc };
}

test('panel loads only the selected site leads, renders them safely and saves status', async () => {
  const leads = [
    { id: LEAD_A1, site_id: SITE_A, name: 'نام آزمایشی', contact: 'demo@example.test', message: 'پیام آزمایشی اول', status: 'new', created_at: '2026-12-17T10:00:00Z' },
    { id: LEAD_A2, site_id: SITE_A, name: 'نام دوم', contact: 'demo2@example.test', message: 'پیام آزمایشی دوم', status: 'qualified', created_at: '2026-12-16T10:00:00Z' },
  ];
  const calls = [];
  const fetchImpl = async (url, init) => {
    if (init.method === 'GET') return reply(200, { ok: true, data: leads });
    const body = JSON.parse(init.body);
    calls.push({ url, init, body });
    leads[0].status = body.status;
    return reply(200, { ok: true, lead: leads[0] });
  };
  const ui = mount({ search: `?id=${SITE_A}`, fetchImpl });
  await tick(); await tick();
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.calls[0].url, `/functions/v1/website-builder-api/sites/${SITE_A}/leads`);
  assert.equal(ui.calls[0].init.method, 'GET');
  assert.equal(ui.calls[0].init.credentials, 'omit');
  assert.equal(ui.calls[0].init.headers.apikey, 'demo-apikey');
  assert.equal(ui.calls[0].init.headers.Authorization, undefined);
  assert.equal(ui.calls[0].init.headers.Cookie, undefined);
  assert.equal(ui.calls[0].init.headers['X-CSRF-Token'], undefined);
  assert.equal(ui.visible('list-wrap'), true);
  assert.equal(ui.visible('loading'), false);
  assert.equal(ui.visible('empty'), false);
  assert.equal(ui.els.list.children.length, 2);
  const card = ui.els.list.children[0];
  assert.equal(card.attrs['data-lead-id'], LEAD_A1);
  assert.match(card.textContent, /نام آزمایشی/);
  assert.match(card.textContent, /demo@example.test/);
  assert.match(card.textContent, /پیام آزمایشی اول/);
  assert.match(card.textContent, /جدید/);
  for (const bad of ['GitHub', 'Supabase', 'Issue', 'PR', 'توکن']) assert.equal(ui.els['list-wrap'].textContent.includes(bad), false, bad);
  const select = card.children[3].children[0].children[0];
  const button = card.children[3].children[1];
  const note = card.children[3].children[2];
  select.value = 'contacted';
  button.dispatch('click');
  await tick(); await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `/functions/v1/website-builder-api/sites/${SITE_A}/leads/${LEAD_A1}`);
  assert.equal(calls[0].init.method, 'PATCH');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.deepEqual(calls[0].body, { status: 'contacted' });
  assert.equal(card.children[0].children[1].textContent, 'تماس‌گرفته');
  assert.equal(note.textContent, 'وضعیت ذخیره شد.');
  assert.equal(button.disabled, false);
  assert.equal(select.disabled, false);
});

test('panel shows Persian empty, unauthorized, forbidden, network and invalid-site states', async () => {
  const empty = mount({ search: `?id=${SITE_A}`, fetchImpl: async () => reply(200, { ok: true, data: [] }) });
  await tick(); await tick();
  assert.equal(empty.visible('empty'), true);
  assert.equal(empty.visible('list-wrap'), false);
  assert.equal(empty.visible('loading'), false);

  let request = null;
  const noSession = mount({
    search: `?id=${SITE_A}`, headers: null,
    fetchImpl: async (url, init) => { request = { url, init }; return init.headers.Authorization ? reply(200, { data: [] }) : reply(401, { error: 'unauthenticated' }); },
  });
  await tick(); await tick();
  assert.ok(request);
  assert.equal(request.init.credentials, 'omit');
  assert.equal(request.init.headers.apikey, 'demo-apikey');
  assert.equal(request.init.headers.Authorization, undefined);
  assert.equal(noSession.visible('error-view'), true);
  assert.equal(noSession.els['error-msg'].textContent, 'برای دیدن سرنخ‌ها وارد حساب خود شوید.');

  const foreign = mount({ search: `?id=${SITE_B}`, fetchImpl: async () => reply(404, { error: 'not_found' }) });
  await tick(); await tick();
  assert.equal(foreign.visible('error-view'), true);
  assert.equal(foreign.els['error-msg'].textContent, 'این بخش برای شما باز نیست.');
  assert.equal(foreign.visible('list-wrap'), false);

  const offline = mount({ search: `?id=${SITE_A}`, fetchImpl: async () => { throw new Error('offline'); } });
  await tick(); await tick();
  assert.equal(offline.visible('error-view'), true);
  assert.equal(offline.els['error-msg'].textContent, 'ارتباط برقرار نشد. اتصال خود را بررسی کنید.');
  let retried = 0;
  offline.els.retry.dispatch('click');
  retried += 1;
  await tick(); await tick();
  assert.equal(retried, 1);
  assert.equal(offline.calls.length, 2);

  let fetched = false;
  const bad = mount({ search: '?id=not-a-uuid', fetchImpl: async () => { fetched = true; return reply(200, { data: [] }); } });
  await tick(); await tick();
  assert.equal(fetched, false);
  assert.equal(bad.els['error-msg'].textContent, 'شناسه سایت معتبر نیست.');
  assert.equal(bad.visible('error-view'), true);
});

test('leads page is mobile-first at 360px, RTL and free of unsafe HTML or technical copy', () => {
  assert.match(HTML, /lang="fa" dir="rtl"/);
  assert.match(HTML, /name="viewport" content="width=device-width,initial-scale=1"/);
  assert.match(HTML, /\.grid\{display:grid;grid-template-columns:1fr/);
  assert.match(HTML, /overflow-wrap:anywhere/);
  assert.match(HTML, /min-width:0/);
  assert.match(HTML, /@media\(min-width:720px\)/);
  assert.match(HTML, /id="loading"[^>]*aria-busy="true"/);
  assert.match(HTML, /id="empty"/);
  assert.match(HTML, /id="error-view"/);
  assert.match(HTML, /id="retry"/);
  for (const bad of ['innerHTML', 'localStorage', 'sessionStorage', 'document.cookie', 'X-CSRF-Token', 'service_role', 'sb_secret_', 'GitHub', 'Supabase', 'Issue', 'Agent']) {
    assert.equal(HTML.includes(bad), false, bad);
  }
  assert.equal(/innerHTML|localStorage|sessionStorage|document\.cookie|X-CSRF-Token/.test(JS), false);
  assert.match(JS, /credentials: "omit"/);
  assert.match(JS, /MVEAuth\.apiHeaders/);
});
