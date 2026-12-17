import test from 'node:test';
import assert from 'node:assert/strict';
import { createTemplateSettingsApi, persistCreatedSiteTemplate, createDashboardApi, createDashboardSync } from '../website-builder/panel/template-persistence.js';
import { createSitesApi, createSiteCreationWizard } from '../website-builder/panel/site-creation-wizard.js';
import { createSiteCreationFlow } from '../website-builder/panel/site-creation-wiring.js';

const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const settings = (json, version = 2) => ({ settings: { settings_json: json, version, updated_at: '2026-12-16T10:00:00Z' } });
const AUTH = { apiHeaders: () => ({ apikey: 'anon-key', Authorization: 'Bearer jwt-demo' }), authHeaders: () => ({ apikey: 'anon-key' }) };

test('saveTemplate merges template_id via GET, PUT and reload with Bearer token and no cookie/CSRF', async () => {
  const base = 'https://demo.supabase.co/functions/v1/website-builder-api';
  const calls = [];
  let stored = { brand_color: '#123456', seo: { title: 'نمونه' } };
  let version = 4;
  const api = createTemplateSettingsApi({
    baseUrl: base,
    auth: AUTH,
    fetchImpl: async (url, init) => {
      calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
      if (init.method === 'GET') return res(200, { ok: true, settings: { settings_json: { ...stored }, version, updated_at: '2026-12-16T10:00:00Z' } });
      const body = JSON.parse(init.body);
      assert.equal(body.expected_version, version);
      stored = body.settings_json; version++;
      return res(200, { ok: true, settings: { settings_json: { ...stored }, version, updated_at: '2026-12-16T10:00:00Z' } });
    },
  });
  const out = await api.saveTemplate('site-1', 'shop-v1');
  assert.equal(out.template_id, 'shop-v1');
  assert.equal(out.version, 5);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((c) => c.init.method), ['GET', 'PUT', 'GET']);
  for (const c of calls) {
    assert.equal(c.url, base + '/sites/site-1/settings');
    assert.equal(c.init.credentials, 'omit');
    assert.equal(c.init.headers.Authorization, 'Bearer jwt-demo');
    assert.equal(c.init.headers.apikey, 'anon-key');
    assert.equal(c.init.headers['X-CSRF-Token'], undefined);
    assert.equal(c.init.headers.Cookie, undefined);
  }
  assert.deepEqual(calls[1].body, {
    settings_json: { brand_color: '#123456', seo: { title: 'نمونه' }, template_id: 'shop-v1' },
    expected_version: 4,
  });
  assert.equal(calls.some((c) => c.init.method === 'POST'), false);
});

test('saveTemplate validates input and maps errors without creating a duplicate site', async () => {
  let calls = 0;
  const api = createTemplateSettingsApi({ fetchImpl: async () => { calls++; return res(200, settings({})); } });
  await assert.rejects(() => api.saveTemplate('site-1', 'unknown-v1'), (e) => e.code === 'invalid_template');
  await assert.rejects(() => api.saveTemplate('bad/id', 'shop-v1'), (e) => e.code === 'invalid_site_id');
  assert.equal(calls, 0);

  const cases = [
    [401, 'unauthenticated', false, /نشست شما معتبر نیست/],
    [403, 'forbidden', false, /برای شما باز نیست/],
    [404, 'forbidden', false, /پیدا نشد/],
    [409, 'settings_conflict', true, /هم‌زمان تغییر کرده/],
    [422, 'validation_failed', false, /معتبر نیست/],
    [429, 'rate_limited', true, /کمی بعد/],
    [503, 'server_error', true, /موقتاً در دسترس نیست/],
  ];
  for (const [status, code, retryable, message] of cases) {
    const methods = [];
    const a = createTemplateSettingsApi({ fetchImpl: async (_u, init) => { methods.push(init.method); return init.method === 'GET' ? res(200, settings({})) : res(status, { error: { code } }); } });
    await assert.rejects(() => a.saveTemplate('site-1', 'corporate-v1'), (e) => e.code === code && e.retryable === retryable && e.status === status && message.test(e.message));
    assert.deepEqual(methods, ['GET', 'PUT']);
  }
  const net = createTemplateSettingsApi({ fetchImpl: async () => { throw new TypeError('offline'); } });
  await assert.rejects(() => net.saveTemplate('site-1', 'corporate-v1'), (e) => e.code === 'network_error' && e.retryable === true);
});

test('persistCreatedSiteTemplate saves the chosen template and never calls site creation again', async () => {
  const saved = [];
  const api = { async saveTemplate(id, tpl) { saved.push([id, tpl]); return { site_id: id, template_id: tpl, version: 3 }; } };
  const site = { id: 'site-9', name: 'سایت تازه', site_type: 'shop', template_id: 'shop-v1' };
  const out = await persistCreatedSiteTemplate({ site, api });
  assert.deepEqual(saved, [['site-9', 'shop-v1']]);
  assert.equal(out.template_id, 'shop-v1');
  assert.equal(out.settings_version, 3);
  await assert.rejects(() => persistCreatedSiteTemplate({ site: { id: 'site-9', template_id: 'bad' }, api }), (e) => e.code === 'invalid_template');
  await assert.rejects(() => persistCreatedSiteTemplate({ site: null, api }), (e) => e.code === 'invalid_site');
  const failing = { async saveTemplate() { throw Object.assign(new Error('خطای ذخیره'), { code: 'settings_conflict', retryable: true }); } };
  await assert.rejects(() => persistCreatedSiteTemplate({ site, api: failing }), (e) => e.code === 'settings_conflict' && e.retryable === true);
  assert.equal(saved.length, 1);
});

test('dashboard sync listens to mve:site-created, fetches live GET /sites and shows the new site from server response', async () => {
  const calls = [];
  const serverSites = [
    { id: 'site-new', name: 'سایت تازه', site_type: 'shop', status: 'draft' },
    { id: 'site-old', name: 'سایت قدیمی', site_type: 'corporate', status: 'active' },
  ];
  const api = createDashboardApi({
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method });
      return res(200, { data: serverSites, page: { page: 1, total_pages: 1, has_more: false } });
    },
  });
  const listeners = new Map();
  const target = {
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };
  const updates = [];
  const sync = createDashboardSync({ api, eventTarget: target, onChange: (v) => updates.push(v) });
  sync.start();
  assert.equal(typeof listeners.get('mve:site-created'), 'function');
  listeners.get('mve:site-created')({ detail: { id: 'site-new', template_id: 'shop-v1' } });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/functions/v1/website-builder-api/sites?page=1&per_page=12');
  assert.equal(calls[0].method, 'GET');
  assert.deepEqual(updates.at(-1).sites.map((s) => s.id), ['site-new', 'site-old']);
  assert.equal(updates.at(-1).pages, 1);
  assert.equal(updates.at(-1).missing_created_id, undefined);
  sync.stop();
  assert.equal(listeners.has('mve:site-created'), false);
  listeners.get('mve:site-created')?.({ detail: { id: 'site-new' } });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, 1);
});

test('dashboard adapter dedupes rows, reports missing created id, and maps list errors', async () => {
  const api = createDashboardApi({
    fetchImpl: async () => res(200, { data: [{ id: 'a', name: 'الف' }, { id: 'a', name: 'تکراری' }, { id: 'b', name: 'ب' }], page: { page: 1, total_pages: 2 } }),
  });
  const target = { addEventListener() {}, removeEventListener() {} };
  const updates = [];
  const sync = createDashboardSync({ api, eventTarget: target, onChange: (v) => updates.push(v) });
  const out = await sync.sync(1);
  assert.deepEqual(out.sites.map((s) => s.id), ['a', 'b']);
  assert.equal(out.pages, 2);

  const bad = createDashboardApi({ fetchImpl: async () => res(200, { data: 'not-array' }) });
  await assert.rejects(() => bad.listSites({ page: 1, perPage: 12 }), (e) => e.code === 'invalid_response' && e.retryable === true);
  const unauth = createDashboardApi({ fetchImpl: async () => res(401, { error: { code: 'unauthenticated' } }) });
  await assert.rejects(() => unauth.listSites({ page: 1, perPage: 12 }), (e) => e.code === 'unauthenticated' && e.status === 401);
  await assert.rejects(() => api.listSites({ page: 0, perPage: 12 }), (e) => e.code === 'invalid_request');
  await assert.rejects(() => api.listSites({ page: 1, perPage: 100 }), (e) => e.code === 'invalid_request');
});

test('wizard creates site, saves selected template and reloads it from the live API with Bearer auth', async () => {
  const base = 'https://demo.supabase.co/functions/v1/website-builder-api';
  const token = 'flow-jwt-demo';
  const siteId = '11111111-1111-4111-8111-111111111111';
  const calls = [];
  let row = { settings_json: {}, version: 1 };
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    assert.equal(init.credentials, 'omit');
    assert.equal(init.headers.Authorization, 'Bearer ' + token);
    assert.equal(init.headers['X-CSRF-Token'], undefined);
    assert.equal(url.startsWith(base + '/'), true, 'live API base is used');
    if (url === base + '/sites' && init.method === 'POST') {
      return res(201, { ok: true, site: { id: siteId, name: 'فروشگاه نمونه', site_type: 'shop', status: 'draft' } });
    }
    if (url === base + '/sites/' + siteId + '/settings') {
      if (init.method === 'GET') return res(200, { ok: true, settings: { site_id: siteId, ...row } });
      if (init.method === 'PUT') {
        const body = JSON.parse(init.body);
        if (body.expected_version !== row.version) return res(409, { ok: false, error: { code: 'conflict', message: 'version conflict' } });
        row = { settings_json: body.settings_json, version: row.version + 1 };
        return res(200, { ok: true, settings: { site_id: siteId, ...row } });
      }
    }
    return res(404, { ok: false, error: { code: 'not_found', message: 'not found' } });
  };
  const options = { baseUrl: base, getAccessToken: () => token, fetchImpl };
  const wizard = createSiteCreationWizard({ api: createSitesApi(options), makeKey: () => 'flow-idem-key-0001' });
  const events = [];
  const target = { dispatchEvent: (e) => events.push(e) };
  const flow = createSiteCreationFlow({ wizard, settingsApi: createTemplateSettingsApi(options), eventTarget: target });
  wizard.setName('فروشگاه نمونه');
  wizard.selectType('shop');
  wizard.next();
  wizard.selectTemplate('shop-v1');
  const saved = await flow.submit();
  assert.equal(saved.id, siteId);
  assert.equal(saved.template_id, 'shop-v1');
  assert.equal(saved.settings_version, 2);
  assert.equal(flow.getSaveState().status, 'saved');
  assert.equal(events.length, 1);
  assert.equal(events[0].detail.template_id, 'shop-v1');
  assert.deepEqual(calls.map((c) => c.init.method), ['POST', 'GET', 'PUT', 'GET']);
  assert.equal(calls.some((c) => c.url.includes('/api/v1')), false);
  const reloaded = await createTemplateSettingsApi(options).getSettings(siteId);
  assert.equal(reloaded.settings_json.template_id, 'shop-v1');
  assert.equal(reloaded.version, 2);
});

test('live panel settings flow maps 401, 404 and 409 to Persian retryable states without CSRF', async () => {
  const base = 'https://demo.supabase.co/functions/v1/website-builder-api';
  for (const [status, code, retryable, message] of [
    [401, 'unauthenticated', false, /نشست شما معتبر نیست/],
    [404, 'forbidden', false, /پیدا نشد/],
    [409, 'settings_conflict', true, /هم‌زمان تغییر کرده/],
  ]) {
    const seen = [];
    const api = createTemplateSettingsApi({
      baseUrl: base,
      getAccessToken: () => 'jwt-errors',
      fetchImpl: async (_u, init) => {
        seen.push(init);
        return init.method === 'GET' ? res(200, settings({}, 2)) : res(status, { ok: false, error: { code } });
      },
    });
    await assert.rejects(() => api.saveTemplate('site-1', 'corporate-v1'), (e) => e.code === code && e.retryable === retryable && e.status === status && message.test(e.message));
    assert.equal(seen.every((i) => i.credentials === 'omit' && i.headers.Authorization === 'Bearer jwt-errors' && i.headers['X-CSRF-Token'] === undefined), true);
  }
});
