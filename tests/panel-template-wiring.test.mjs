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
  assert.equal(calls[0].url, '/api/v1/sites?page=1&per_page=12');
  assert.match(elements.list.textContent, /سایت قدیمی/);
  assert.doesNotMatch(elements.list.textContent, /سایت تازه/);
  assert.equal(typeof winListeners['mve:site-created']?.[0], 'function');

  winListeners['mve:site-created'][0]({ type: 'mve:site-created', detail: { id: 'site-new', template_id: 'shop-v1' } });
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, '/api/v1/sites?page=1&per_page=12');
  assert.equal(calls[1].method, 'GET');
  assert.match(elements.list.textContent, /سایت تازه/);
  assert.equal(elements.list.children[0].attrs['data-site-id'], 'site-new');
  assert.equal(elements['list-wrap'].classList.contains('hide'), false);
});
