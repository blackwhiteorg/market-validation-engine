import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createSiteCreationFlow } from '../website-builder/panel/site-creation-wiring.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = fs.readFileSync(path.join(ROOT, 'website-builder/panel/site-creation-wizard.html'), 'utf8');
const DASHBOARD_JS = fs.readFileSync(path.join(ROOT, 'website-builder/panel/dashboard.js'), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));

function makeWizard() {
  let created = null;
  let submits = 0;
  const site = { id: 'site-new', name: 'سایت تازه', site_type: 'shop', template_id: 'shop-v1' };
  return {
    get submits() { return submits; },
    getState() { return { step: created ? 3 : 2, created }; },
    async submit() { submits++; created = created || site; return created; },
  };
}
function makeTarget() {
  const events = [];
  return {
    events,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent(e) { events.push(e); return true; },
  };
}

test('flow saves the template before dispatching mve:site-created', async () => {
  const wizard = makeWizard();
  const target = makeTarget();
  const calls = [];
  const settingsApi = {
    async saveTemplate(siteId, templateId) {
      calls.push([siteId, templateId]);
      return { site_id: siteId, template_id: templateId, version: 4 };
    },
  };
  const flow = createSiteCreationFlow({ wizard, settingsApi, eventTarget: target });
  const saved = await flow.submit();
  assert.equal(wizard.submits, 1);
  assert.deepEqual(calls, [['site-new', 'shop-v1']]);
  assert.equal(saved.template_id, 'shop-v1');
  assert.equal(saved.settings_version, 4);
  assert.equal(target.events.length, 1);
  assert.equal(target.events[0].type, 'mve:site-created');
  assert.equal(target.events[0].detail.id, 'site-new');
  assert.equal(target.events[0].detail.template_id, 'shop-v1');
  assert.equal(flow.getSaveState().status, 'saved');
});

test('save error shows a Persian message, dispatches no event, and retry never creates a second site', async () => {
  const wizard = makeWizard();
  const target = makeTarget();
  let attempt = 0;
  const settingsApi = {
    async saveTemplate(siteId, templateId) {
      attempt++;
      if (attempt === 1) throw Object.assign(new Error('تنظیمات سایت هم‌زمان تغییر کرده است. صفحه را تازه کنید و دوباره تلاش کنید.'), { code: 'settings_conflict', retryable: true });
      return { site_id: siteId, template_id: templateId, version: 5 };
    },
  };
  const flow = createSiteCreationFlow({ wizard, settingsApi, eventTarget: target });
  assert.equal(await flow.submit(), null);
  assert.equal(wizard.submits, 1);
  assert.equal(target.events.length, 0);
  const errState = flow.getSaveState();
  assert.equal(errState.status, 'error');
  assert.equal(errState.error.code, 'settings_conflict');
  assert.equal(errState.error.retryable, true);
  assert.match(errState.error.message, /هم‌زمان تغییر کرده/);

  const retried = await flow.retrySave();
  assert.equal(wizard.submits, 1);
  assert.equal(attempt, 2);
  assert.equal(retried.template_id, 'shop-v1');
  assert.equal(retried.settings_version, 5);
  assert.equal(target.events.length, 1);
  assert.equal(target.events[0].type, 'mve:site-created');
  assert.equal(flow.getSaveState().status, 'saved');

  // Calling submit again after success must not create another site or send another event.
  assert.equal((await flow.submit()).id, 'site-new');
  assert.equal(wizard.submits, 1);
  assert.equal(target.events.length, 1);
});

test('non-retryable save error is reported and retrySave without a created site is a no-op', async () => {
  const wizard = makeWizard();
  const target = makeTarget();
  let attempt = 0;
  const settingsApi = {
    async saveTemplate() {
      attempt++;
      if (attempt === 1) throw Object.assign(new Error('این بخش برای شما باز نیست یا سایت پیدا نشد.'), { code: 'forbidden', retryable: false });
      return { site_id: 'site-new', template_id: 'shop-v1', version: 3 };
    },
  };
  const flow = createSiteCreationFlow({ wizard, settingsApi, eventTarget: target });
  const idle = createSiteCreationFlow({
    wizard: makeWizard(),
    settingsApi: { async saveTemplate() { throw new Error('should not be called'); } },
    eventTarget: makeTarget(),
  });
  assert.equal(await idle.retrySave(), null);
  assert.equal(await flow.submit(), null);
  assert.equal(flow.getSaveState().error.retryable, false);
  assert.equal(flow.getSaveState().error.code, 'forbidden');
  assert.equal(target.events.length, 0);
  assert.equal((await flow.retrySave()).settings_version, 3);
  assert.equal(wizard.submits, 1);
  assert.equal(target.events.length, 1);
});

test('wizard page wires the flow and sends the event only through the flow', () => {
  assert.match(HTML, /import \{createTemplateSettingsApi\} from '\.\/template-persistence\.js'/);
  assert.match(HTML, /import \{createSiteCreationFlow\} from '\.\/site-creation-wiring\.js'/);
  assert.match(HTML, /createSitesApi\(\{baseUrl:apiBase\}\)/); assert.match(HTML, /createTemplateSettingsApi\(\{baseUrl:apiBase\}\)/);
  assert.doesNotMatch(HTML, /getCsrfToken|X-CSRF-Token|csrf-token/);
  for (const page of ['onboarding.html', 'request-center.html']) {
    const h = fs.readFileSync(path.join(ROOT, 'website-builder/panel', page), 'utf8');
    assert.doesNotMatch(h, /csrf|cookie|getCsrfToken|X-CSRF-Token/i, page);
    assert.match(h, /MVEAuth|site-creation-wizard\.js|request-center\.js/);
  }
  assert.match(HTML, /createSiteCreationFlow\(\{wizard:w,settingsApi:/);
  assert.match(HTML, /if\(b\.id==='go'\)flow\.submit\(\)/);
  assert.match(HTML, /if\(b\.id==='retry-save'\)flow\.retrySave\(\)/);
  assert.match(HTML, /id="retry-save"/);
  assert.match(HTML, /در حال ذخیره قالب/);
  assert.doesNotMatch(HTML, /window\.dispatchEvent/);
  assert.doesNotMatch(HTML, /w\.submit\(\)\.then/);
  assert.doesNotMatch(HTML, /\.innerHTML\s*=.*save/);
});

test('dashboard reloads GET /sites on mve:site-created and renders the new site from the server response', async () => {
  const elements = {};
  const ids = ['loading', 'empty', 'list-wrap', 'cd', 'cd-msg', 'list', 'pageinfo', 'prev', 'next', 'cd-retry', 'logout'];
  const makeEl = (id) => {
    const classes = new Set();
    const listeners = {};
    const el = {
      id, children: [], _text: '', className: '', disabled: false, href: '', attrs: {},
      classList: {
        toggle(k, on) {
          if (on === undefined) { classes.has(k) ? classes.delete(k) : classes.add(k); return; }
          on ? classes.add(k) : classes.delete(k);
        },
        contains(k) { return classes.has(k); },
      },
      setAttribute(k, v) { el.attrs[k] = String(v); },
      addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
      appendChild(c) { el.children.push(c); return c; },
      get textContent() { return el._text + el.children.map((c) => c.textContent).join(' '); },
      set textContent(v) { el._text = String(v); el.children = []; },
    };
    return el;
  };
  ids.forEach((id) => { elements[id] = makeEl(id); });
  const doc = {
    cookie: '',
    getElementById: (id) => elements[id],
    createElement: (tag) => makeEl(tag),
  };
  const winListeners = {};
  const win = {
    addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
    location: { href: '' },
  };
  const responses = [
    { data: [{ id: 'site-old', name: 'سایت قدیمی', site_type: 'corporate', status: 'active', updated_at: '2026-12-15T10:00:00Z' }], page: { page: 1, total_pages: 1 } },
    { data: [
      { id: 'site-new', name: 'سایت تازه', site_type: 'shop', status: 'draft', updated_at: '2026-12-17T10:00:00Z' },
      { id: 'site-old', name: 'سایت قدیمی', site_type: 'corporate', status: 'active', updated_at: '2026-12-15T10:00:00Z' },
    ], page: { page: 1, total_pages: 1 } },
  ];
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method });
    const body = responses[Math.min(calls.length - 1, responses.length - 1)];
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const ctx = { window: win, document: doc, fetch: fetchImpl, Intl, Promise, console, setTimeout };
  vm.runInNewContext(DASHBOARD_JS, ctx, { filename: 'dashboard.js' });
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/functions/v1/website-builder-api/sites?page=1&per_page=12');
  assert.match(elements.list.textContent, /سایت قدیمی/);
  assert.doesNotMatch(elements.list.textContent, /سایت تازه/);
  assert.equal(typeof winListeners['mve:site-created']?.[0], 'function');

  winListeners['mve:site-created'][0]({ type: 'mve:site-created', detail: { id: 'site-new', template_id: 'shop-v1' } });
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, '/functions/v1/website-builder-api/sites?page=1&per_page=12');
  assert.equal(calls[1].method, 'GET');
  assert.match(elements.list.textContent, /سایت تازه/);
  assert.equal(elements.list.children[0].attrs['data-site-id'], 'site-new');
  assert.equal(elements['list-wrap'].classList.contains('hide'), false);
});

// Offline live-shaped tests for the panel pages wired to website-builder-api (#825).
{
const { resolveApiBase, LIVE_API_BASE } = await import('../website-builder/panel/live-api-base.js');
const PANEL = path.join(ROOT, 'website-builder/panel');
const LIVE = '/functions/v1/website-builder-api';
const SITE_A = '11111111-1111-4111-8111-111111111111';
const LEAD_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const res = (s, b) => ({ ok: s >= 200 && s < 300, status: s, json: async () => b, text: async () => JSON.stringify(b) });
const AUTH = { apiHeaders: () => ({ apikey: 'demo-apikey', Authorization: 'Bearer demo-token' }), authHeaders: () => ({ apikey: 'demo-apikey' }) };

test('live API base resolves default, env override, meta tag, legacy override and trims slashes', () => {
  assert.equal(LIVE_API_BASE, LIVE);
  assert.equal(resolveApiBase({}), LIVE);
  assert.equal(resolveApiBase(null), LIVE);
  assert.equal(resolveApiBase({ MVE_WEBSITE_BUILDER_API_BASE: ' https://example.test/live/ ' }), 'https://example.test/live');
  assert.equal(resolveApiBase({ MVE_API_BASE: '/legacy-base' }), '/legacy-base');
  assert.equal(resolveApiBase({ MVE_WEBSITE_BUILDER_API_BASE: '/env-base', MVE_API_BASE: '/legacy-base' }), '/env-base');
  const metaWin = { document: { querySelector: (sel) => sel.includes('website-builder-api-base') ? { content: ' /meta-base/ ' } : null } };
  assert.equal(resolveApiBase(metaWin), '/meta-base');
  assert.equal(resolveApiBase({ ...metaWin, MVE_API_BASE: '/legacy-base' }), '/meta-base');
  assert.equal(resolveApiBase({ document: { querySelector: () => { throw new Error('boom'); } } }), LIVE);
});

test('live request center maps 401/403/404/409/422/429 responses to Persian messages', async () => {
  const { createRequestCenterApi } = await import('../website-builder/panel/request-center.js');
  const cases = [
    [401, 'unauthenticated', 'نشست معتبر نیست. دوباره وارد شوید.', (api) => api.listSites()],
    [403, 'forbidden', 'دسترسی به این بخش ندارید.', (api) => api.listTasks(SITE_A)],
    [404, 'not_found', 'درخواست مورد نظر پیدا نشد.', (api) => api.getTask(SITE_A, 'missing')],
    [409, 'conflict', 'درخواست قبلاً ثبت شده است.', (api) => api.submitRequest(SITE_A, { request_text: 'متن آزمون معتبر', task_type: 'content' }, 'key-12345678')],
    [422, 'validation_failed', 'اطلاعات معتبر نیست.', (api) => api.submitRequest(SITE_A, { request_text: 'متن آزمون معتبر', task_type: 'content' }, 'key-12345678')],
    [429, 'rate_limited', 'درخواست زیاد است. کمی بعد تلاش کنید.', (api) => api.listEvents(SITE_A, 'task-1')],
  ];
  for (const [status, code, message, call] of cases) {
    const api = createRequestCenterApi({ fetchImpl: async () => res(status, { ok: false, error: { code, message: 'x' } }), auth: AUTH });
    await assert.rejects(() => call(api), (e) => e.code === code && e.message === message && (status !== 429 || e.retryable === true), String(status));
  }
});

function makeEl(tag) {
  const classes = new Set();
  const listeners = {};
  let text = '';
  const el = {
    tag, id: '', children: [], className: '', disabled: false, href: '', value: '', selected: false, attrs: {}, style: {},
    classList: { add: (k) => classes.add(k), remove: (k) => classes.delete(k), contains: (k) => classes.has(k), toggle(k, on) { (on === undefined ? !classes.has(k) : on) ? classes.add(k) : classes.delete(k); } },
    setAttribute(k, v) { el.attrs[k] = String(v); },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    appendChild(c) { el.children.push(c); if (tag === 'select' && c.selected) el.value = c.value; return c; },
    removeChild(c) { el.children = el.children.filter((x) => x !== c); return c; },
    get textContent() { return text + el.children.map((c) => c.textContent).join(' '); },
    set textContent(v) { text = String(v); el.children = []; },
    dispatch(t) { (listeners[t] || []).forEach((fn) => fn({ preventDefault() {} })); },
  };
  return el;
}

async function mountDashboard({ meta = '', envBase = '', mode = 'ok' } = {}) {
  const ids = ['loading', 'empty', 'list-wrap', 'list', 'pageinfo', 'prev', 'next', 'cd', 'cd-msg', 'cd-retry', 'logout'];
  const els = Object.fromEntries(ids.map((id) => [id, makeEl('div')]));
  const calls = [];
  const doc = {
    getElementById: (id) => els[id], createElement: (tag) => makeEl(tag),
    querySelector: (sel) => sel.includes('website-builder-api-base') ? { content: meta } : null,
  };
  const win = { MVE_WEBSITE_BUILDER_API_BASE: envBase, location: { href: '' }, MVEAuth: AUTH, addEventListener() {} };
  const fetch = async (url, init) => {
    calls.push({ url, init });
    const status = mode === 'ok' ? 200 : Number(mode);
    const body = mode === 'ok'
      ? { ok: true, data: [{ id: SITE_A, name: 'فروشگاه من', site_type: 'corporate', status: 'active', public_slug: 'shop-1', updated_at: '2026-12-18T07:00:00Z' }], page: { has_more: false } }
      : { ok: false, error: { code: 'error', message: 'خطا' } };
    return { ok: status < 300, status, text: async () => JSON.stringify(body) };
  };
  vm.runInNewContext(DASHBOARD_JS, { window: win, document: doc, fetch, navigator: { clipboard: { writeText: async () => {} } }, Intl, Promise, console, setTimeout, URL, Date });
  for (let i = 0; i < 4; i++) await tick();
  return { els, calls };
}

test('dashboard defaults to live GET /sites, honors meta/env base and maps errors', async () => {
  const ui = await mountDashboard();
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.calls[0].url, `${LIVE}/sites?page=1&per_page=12`);
  assert.equal(ui.calls[0].init.method, 'GET');
  assert.equal(ui.calls[0].init.credentials, 'omit');
  assert.equal(ui.calls[0].init.headers.apikey, 'demo-apikey');
  assert.equal(ui.calls[0].init.headers.Authorization, 'Bearer demo-token');
  assert.equal(ui.calls[0].init.headers.Cookie, undefined);
  assert.equal(ui.calls[0].init.headers['X-CSRF-Token'], undefined);
  assert.match(ui.els.list.textContent, /فروشگاه من/);
  assert.equal((await mountDashboard({ meta: ' /meta-live/ ' })).calls[0].url, '/meta-live/sites?page=1&per_page=12');
  assert.equal((await mountDashboard({ meta: '/meta-live', envBase: '/env-live' })).calls[0].url, '/env-live/sites?page=1&per_page=12');
  const cases = [['401', 'برای دیدن سایت‌ها وارد حساب خود شوید.'], ['403', 'این بخش برای شما باز نیست.'], ['404', 'این بخش برای شما باز نیست.'], ['409', 'این اطلاعات هم‌زمان تغییر کرده است. دوباره تلاش کنید.'], ['422', 'اطلاعات درست نیست.'], ['429', 'کمی بعد دوباره تلاش کنید.']];
  for (const [mode, message] of cases) {
    const err = await mountDashboard({ mode });
    assert.equal(err.els['cd-msg'].textContent, message, mode);
    assert.equal(err.els.cd.classList.contains('hide'), false, mode);
  }
});

const LEADS_JS = fs.readFileSync(path.join(PANEL, 'leads.js'), 'utf8').replace(/^import .*$/m, '');
async function mountLeads({ fetchImpl, headers = AUTH.apiHeaders() }) {
  const ids = ['loading', 'error-view', 'error-msg', 'empty', 'list-wrap', 'retry', 'list', 'list-status'];
  const els = Object.fromEntries(ids.map((id) => [id, makeEl('section')]));
  for (const id of ['error-view', 'empty', 'list-wrap']) els[id].classList.add('hide');
  const calls = [];
  const doc = { getElementById: (id) => els[id] || null, createElement: (tag) => makeEl(tag), querySelector: () => null };
  const ctx = {
    window: { location: { search: `?id=${SITE_A}` } }, document: doc, Intl, Promise, Date, URLSearchParams, encodeURIComponent, setTimeout,
    MVEAuth: { apiHeaders: () => headers, authHeaders: () => ({ apikey: 'demo-apikey' }) },
    fetch: async (url, init) => { calls.push({ url, init }); return fetchImpl(url, init); },
  };
  vm.runInNewContext(LEADS_JS, ctx, { filename: 'leads.js' });
  await tick(); await tick();
  return { els, calls };
}

test('leads defaults to live API, lists/patch status with live shape and maps errors', async () => {
  let lead = { id: LEAD_A, site_id: SITE_A, name: 'مشتری آزمایشی', contact: 'demo@example.test', message: 'پیام آزمایشی مشتری', status: 'new', created_at: '2026-12-18T07:00:00Z' };
  const fetchImpl = async (url, init) => {
    if (init.method === 'GET') return res(200, { ok: true, data: [lead], page: { has_more: false } });
    lead = { ...lead, status: JSON.parse(init.body).status };
    return res(200, { ok: true, lead });
  };
  const ui = await mountLeads({ fetchImpl });
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.calls[0].url, `${LIVE}/sites/${SITE_A}/leads`);
  assert.equal(ui.calls[0].init.credentials, 'omit');
  assert.equal(ui.calls[0].init.headers.apikey, 'demo-apikey');
  assert.equal(ui.calls[0].init.headers.Authorization, 'Bearer demo-token');
  assert.equal(ui.calls[0].init.headers.Cookie, undefined);
  assert.equal(ui.calls[0].init.headers['X-CSRF-Token'], undefined);
  assert.match(ui.els.list.textContent, /پیام آزمایشی مشتری/);
  const card = ui.els.list.children[0];
  const select = card.children[3].children[0].children[0];
  select.value = 'contacted';
  card.children[3].children[1].dispatch('click');
  await tick(); await tick();
  assert.equal(ui.calls.length, 2);
  assert.equal(ui.calls[1].url, `${LIVE}/sites/${SITE_A}/leads/${LEAD_A}`);
  assert.equal(ui.calls[1].init.method, 'PATCH');
  assert.equal(ui.calls[1].init.credentials, 'omit');
  assert.deepEqual(JSON.parse(ui.calls[1].init.body), { status: 'contacted' });
  assert.equal(card.children[0].children[1].textContent, 'تماس‌گرفته');
  assert.equal(card.children[3].children[2].textContent, 'وضعیت ذخیره شد.');
  const cases = [[401, 'برای دیدن سرنخ‌ها وارد حساب خود شوید.'], [403, 'این بخش برای شما باز نیست.'], [404, 'این بخش برای شما باز نیست.'], [409, 'این مورد هم‌زمان تغییر کرده است. دوباره تلاش کنید.'], [422, 'وضعیت انتخاب‌شده معتبر نیست.'], [429, 'کمی بعد دوباره تلاش کنید.']];
  for (const [status, message] of cases) {
    const err = await mountLeads({ fetchImpl: async () => res(status, { ok: false, error: { code: 'error', message: 'خطا' } }) });
    assert.equal(err.els['error-msg'].textContent, message, String(status));
    assert.equal(err.els['error-view'].classList.contains('hide'), false, String(status));
  }
});

test('panel pages declare live base meta, keep Persian RTL and remove default legacy API references', () => {
  for (const page of ['index.html', 'dashboard.html', 'request-center.html', 'leads.html']) {
    const html = fs.readFileSync(path.join(PANEL, page), 'utf8');
    assert.match(html, /<meta name="website-builder-api-base" content="">/, page);
    assert.match(html, /lang="fa" dir="rtl"/, page);
  }
  const rcHtml = fs.readFileSync(path.join(PANEL, 'request-center.html'), 'utf8');
  assert.match(rcHtml, /متن درخواست در این نما در دسترس نیست\./);
  assert.match(rcHtml, /createRequestCenterApi\(\{\}\)/);
  const legacyBase = ['', 'api', 'v1'].join('/');
  for (const file of ['app.js', 'dashboard.js', 'request-center.js', 'leads.js', 'live-api-base.js', 'site-creation-wizard.js', 'site-workspace.js', 'template-persistence.js']) {
    assert.equal(fs.readFileSync(path.join(PANEL, file), 'utf8').includes(`'${legacyBase}'`), false, file);
    assert.equal(fs.readFileSync(path.join(PANEL, file), 'utf8').includes(`"${legacyBase}"`), false, file);
  }
  assert.match(fs.readFileSync(path.join(PANEL, 'app.js'), 'utf8'), /import \{ resolveApiBase \} from '\.\/live-api-base\.js';/);
  assert.match(fs.readFileSync(path.join(PANEL, 'request-center.js'), 'utf8'), /import \{ resolveApiBase \} from '\.\/live-api-base\.js';/);
});

}
