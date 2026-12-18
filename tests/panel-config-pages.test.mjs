// Unconfigured fail-safe UI coverage for all seven panel pages (#844 / #851).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as requestCenter from '../website-builder/panel/request-center.js';
import { readPanelConfig, PANEL_CONFIG_ERROR_MESSAGE } from '../website-builder/panel/config.js';
import { createSitesApi } from '../website-builder/panel/site-creation-wizard.js';
import { createTemplateSettingsApi } from '../website-builder/panel/template-persistence.js';

const PANEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'website-builder', 'panel');
const LIVE = '/functions/v1/website-builder-api';
const MSG = PANEL_CONFIG_ERROR_MESSAGE;
const SITE = '11111111-1111-1111-1111-111111111111';
const tick = () => new Promise((r) => setTimeout(r, 0));
const read = (name) => fs.readFileSync(path.join(PANEL, name), 'utf8');
const GLOBALS = ['window', 'MVE_CONFIG', 'MVE_PANEL_CONFIG', 'MVE_SUPABASE_URL', 'MVE_SUPABASE_ANON_KEY', 'MVE_WEBSITE_BUILDER_API_BASE', 'MVE_API_BASE', 'fetch', 'MVE_GET_ACCESS_TOKEN'];

function makeEl(id = '') {
  const classes = new Set();
  return {
    id, tag: 'div', children: [], className: '', value: '', disabled: false, attrs: {}, dataset: {}, style: {},
    classList: {
      add(k) { classes.add(k); }, remove(k) { classes.delete(k); }, contains(k) { return classes.has(k); },
      toggle(k, on) { (on === undefined ? !classes.has(k) : on) ? classes.add(k) : classes.delete(k); },
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener() {}, appendChild(c) { this.children.push(c); return c; }, focus() {}, closest() { return null; },
    querySelector() { return null; }, textContent: '', innerHTML: '',
  };
}
function makeDoc(app = makeEl('app')) {
  const els = new Map();
  return {
    querySelector(sel) {
      if (sel === '#app') return app;
      if (String(sel).includes('meta[name=')) return { content: '' };
      return els.get(sel) || null;
    },
    querySelectorAll() { return []; },
    getElementById(id) { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    createElement(tag) { return makeEl(tag); },
  };
}
function stripImports(src, bindings) {
  const out = src.replace(/^import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"];?\s*$/gm, (_, names, mod) => {
    const props = names.split(',').map((s) => s.trim()).filter(Boolean)
      .map((n) => { const [a, b] = n.split(/\s+as\s+/); return b ? `${a}: ${b}` : a; }).join(', ');
    return `const { ${props} } = __bindings[${JSON.stringify(mod)}];`;
  });
  assert.equal(/^import\s/m.test(out), false, 'all imports must be stubbed');
  return out;
}
function inlineScript(html, bindings) {
  const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(m, 'inline module script');
  return stripImports(m[1], bindings);
}
function forbiddenModule() {
  return new Proxy({}, { get() { return () => { throw new Error('unexpected call in guarded branch'); }; } });
}
function bindingsFor(simWin, extra = {}) {
  const config = { readPanelConfig: () => readPanelConfig(simWin || {}), PANEL_CONFIG_ERROR_MESSAGE };
  return new Proxy({}, { get(_, mod) { return mod === './config.js' ? config : (extra[mod] || forbiddenModule()); } });
}
function baseCtx(doc, win, bindings, calls) {
  return {
    document: doc, window: win, __bindings: bindings, location: { search: '', reload() {} },
    fetch: async () => { calls.n++; throw new Error('fetch must not run'); },
    Intl, URLSearchParams, Promise, setTimeout, console, navigator: { clipboard: { writeText: async () => {} } },
  };
}
async function withGlobals(fn) {
  const saved = {};
  for (const k of GLOBALS) { saved[k] = Object.getOwnPropertyDescriptor(globalThis, k); try { delete globalThis[k]; } catch {} }
  try { await fn(); } finally {
    for (const [k, desc] of Object.entries(saved)) {
      if (desc) Object.defineProperty(globalThis, k, desc); else try { delete globalThis[k]; } catch {}
    }
  }
}

test('index.html boot shows exact config error with zero fetch when unconfigured', () => {
  const doc = makeDoc(), calls = { n: 0 };
  const auth = { isConfigured: () => false, restore() { throw new Error('restore called'); } };
  const bindings = { './supabase-auth.js': { MVEAuth: auth }, './live-api-base.js': { resolveApiBase: () => LIVE } };
  vm.runInNewContext(stripImports(read('app.js'), bindings), { ...baseCtx(doc, {}, bindings, calls), crypto: { randomUUID: () => 'x' } }, { filename: 'app.js' });
  assert.equal(doc.getElementById('v-boot').textContent, MSG);
  assert.equal(doc.getElementById('v-boot').classList.contains('hide'), false);
  assert.equal(calls.n, 0);
});

test('dashboard.html shows exact config error with zero fetch when unconfigured', () => {
  const doc = makeDoc(), calls = { n: 0 };
  const win = { MVE_PANEL_CONFIG: { configured: false, apiBase: LIVE }, addEventListener() {}, location: { href: '' } };
  vm.runInNewContext(read('dashboard.js'), { ...baseCtx(doc, win, {}, calls), MVEAuth: null, URL, Date }, { filename: 'dashboard.js' });
  assert.equal(doc.getElementById('cd-msg').textContent, MSG);
  assert.equal(doc.getElementById('cd').classList.contains('hide'), false);
  assert.equal(calls.n, 0);
});

test('leads.html shows exact config error with zero fetch when unconfigured', () => {
  const doc = makeDoc(), calls = { n: 0 };
  const win = { MVE_PANEL_CONFIG: { configured: false, apiBase: LIVE }, location: { search: `?id=${SITE}` } };
  const bindings = { './supabase-auth.js': { MVEAuth: { apiHeaders: () => null, authHeaders: () => ({}) } } };
  vm.runInNewContext(stripImports(read('leads.js'), bindings), { ...baseCtx(doc, win, bindings, calls), Date, encodeURIComponent }, { filename: 'leads.js' });
  assert.equal(doc.getElementById('error-msg').textContent, MSG);
  assert.equal(doc.getElementById('error-view').classList.contains('hide'), false);
  assert.equal(calls.n, 0);
});

for (const [page, title] of [
  ['onboarding.html', 'onboarding.html shows only the config error before render with zero fetch'],
  ['site-creation-wizard.html', 'site-creation-wizard.html shows only the config error before render with zero fetch'],
  ['site-workspace.html', 'site-workspace.html without ?id shows only config error before validation with zero fetch'],
]) test(title, () => {
  const app = makeEl('app'), calls = { n: 0 };
  const win = { document: { querySelector: () => null } };
  const bindings = bindingsFor(win);
  vm.runInNewContext(inlineScript(read(page), bindings), baseCtx(makeDoc(app), win, bindings, calls), { filename: page });
  assert.match(app.innerHTML, /class="alert danger" role="alert"/);
  assert.equal(app.innerHTML.replace(/<[^>]*>/g, '').trim(), MSG);
  assert.equal(calls.n, 0);
});

test('request-center.html shows config error with zero fetch when unconfigured', async () => withGlobals(async () => {
  let hostFetch = 0;
  globalThis.MVE_PANEL_CONFIG = { supabaseUrl: '', supabaseAnonKey: '', apiBase: LIVE, configured: false };
  globalThis.fetch = async () => { hostFetch++; throw new Error('fetch must not run'); };
  const app = makeEl('app'), calls = { n: 0 };
  const bindings = new Proxy({}, { get(_, mod) { return mod === './request-center.js' ? requestCenter : forbiddenModule(); } });
  vm.runInNewContext(inlineScript(read('request-center.html'), bindings), baseCtx(makeDoc(app), {}, bindings, calls), { filename: 'request-center.html' });
  await tick(); await tick(); await tick();
  assert.match(app.innerHTML, /role="alert"/);
  assert.equal(app.innerHTML.split(MSG).length - 1, 1);
  assert.equal(hostFetch + calls.n, 0);
}));

test('configured MVE_CONFIG uses live API base, passes guard, and honors custom base', async () => withGlobals(async () => {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).endsWith('/settings')) return { ok: true, status: 200, json: async () => ({ settings: { settings_json: { template_id: 'corporate-v1' }, version: 1 } }) };
    return { ok: true, status: 200, json: async () => ({ site: { id: SITE, name: 'فروشگاه نمونه', site_type: 'corporate', template_id: 'corporate-v1' } }) };
  };
  globalThis.MVE_CONFIG = { supabaseUrl: 'https://demo.supabase.co', supabaseAnonKey: 'demo-public-anon', websiteBuilderApiBase: '' };
  const cfg = readPanelConfig();
  assert.equal(cfg.configured, true);
  assert.equal(cfg.supabaseUrl, 'https://demo.supabase.co');
  assert.equal(cfg.supabaseAnonKey, 'demo-public-anon');
  assert.equal(cfg.apiBase, LIVE);
  globalThis.MVE_PANEL_CONFIG = cfg;
  const settings = await createTemplateSettingsApi({}).getSettings(SITE);
  assert.equal(settings.settings_json.template_id, 'corporate-v1');
  const site = await createSitesApi({}).createSite({ name: 'فروشگاه نمونه', site_type: 'corporate', template_id: 'corporate-v1' }, 'idem-key-123456');
  assert.equal(site.id, SITE);
  assert.deepEqual(urls, [`${LIVE}/sites/${SITE}/settings`, `${LIVE}/sites`]);

  globalThis.MVE_CONFIG = { supabaseUrl: 'https://demo.supabase.co', supabaseAnonKey: 'demo-public-anon', websiteBuilderApiBase: '/custom-api/' };
  const custom = readPanelConfig();
  assert.equal(custom.apiBase, '/custom-api');
  globalThis.MVE_PANEL_CONFIG = custom;
  await createTemplateSettingsApi({}).getSettings(SITE);
  await createSitesApi({}).createSite({ name: 'فروشگاه نمونه', site_type: 'corporate', template_id: 'corporate-v1' }, 'idem-key-123456');
  assert.deepEqual(urls.slice(2), [`/custom-api/sites/${SITE}/settings`, '/custom-api/sites']);
}));

test('template-persistence stops with config_missing before fetch when panel config is missing', async () => withGlobals(async () => {
  let calls = 0;
  globalThis.MVE_PANEL_CONFIG = { supabaseUrl: '', supabaseAnonKey: '', apiBase: LIVE, configured: false };
  globalThis.fetch = async () => { calls++; throw new Error('fetch must not run'); };
  const api = createTemplateSettingsApi({});
  await assert.rejects(() => api.getSettings(SITE), (e) => e.code === 'config_missing' && e.message === MSG);
  await assert.rejects(() => api.saveTemplate(SITE, 'corporate-v1'), (e) => e.code === 'config_missing' && e.message === MSG);
  assert.equal(calls, 0);
}));
