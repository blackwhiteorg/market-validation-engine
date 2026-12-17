// Regression test for secondary panel auth sync to MVEAuth (#804 / #786).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSitesApi } from '../website-builder/panel/site-creation-wizard.js';
import { createRequestCenterApi } from '../website-builder/panel/request-center.js';
import { createWorkspaceApi } from '../website-builder/panel/site-workspace.js';
import { createTemplateSettingsApi } from '../website-builder/panel/template-persistence.js';

const read = (p) => readFileSync(new URL('../website-builder/panel/' + p, import.meta.url), 'utf8');
const HTML = ['onboarding.html', 'request-center.html', 'site-creation-wizard.html', 'site-workspace.html'];
const MODULES = ['site-creation-wizard.js', 'request-center.js', 'site-workspace.js', 'template-persistence.js'];
const ANON = { apiHeaders: () => ({ apikey: 'anon-key' }), authHeaders: () => ({ apikey: 'anon-key' }) };
const SESSION = { apiHeaders: () => ({ apikey: 'anon-key', Authorization: 'Bearer jwt-secondary' }), authHeaders: () => ({ apikey: 'anon-key' }) };
const J = (b, s = 200) => ({ ok: s < 300, status: s, json: async () => b });
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const site = { id: SITE_ID, name: 'سایت آزمایشی', site_type: 'corporate', status: 'draft' };

test('four secondary panel pages and modules contain no legacy CSRF/cookie wiring', () => {
  for (const f of HTML) {
    const h = read(f);
    assert.doesNotMatch(h, /csrf|cookie|getCsrfToken|X-CSRF-Token/i, f);
    assert.match(h, /dir="rtl"/, f);
  }
  for (const f of MODULES) {
    const j = read(f);
    assert.doesNotMatch(j, /csrf|cookie|getCsrfToken/i, f);
    assert.match(j, /MVEAuth/, f);
  }
  for (const f of ['onboarding.html', 'request-center.html']) {
    assert.match(read(f), /create\w+Api\(\{\}\)/, f);
  }
});

test('requests without session get 401, with session send Bearer and apikey, never CSRF/cookie', async () => {
  const calls = [];
  const noSessionFetch = async (u, i) => {
    calls.push({ u, i });
    return i.headers.Authorization ? J({ ok: true, site, data: [], settings: { settings_json: {}, version: 1 } }, 200) : J({ ok: false, error: { code: 'unauthenticated' } }, 401);
  };
  await assert.rejects(() => createSitesApi({ fetchImpl: noSessionFetch, auth: ANON }).createSite({ name: 'سایت آزمایشی', site_type: 'corporate', template_id: 'corporate-v1' }, 'idem-key-12345678'), (e) => e.code === 'unauthenticated');
  await assert.rejects(() => createRequestCenterApi({ fetchImpl: noSessionFetch, auth: ANON }).listSites(), (e) => e.code === 'unauthenticated');
  await assert.rejects(() => createWorkspaceApi({ fetchImpl: noSessionFetch, auth: ANON }).getSite(SITE_ID), (e) => e.code === 'unauthenticated');
  await assert.rejects(() => createTemplateSettingsApi({ fetchImpl: noSessionFetch, auth: ANON }).getSettings(SITE_ID), (e) => e.status === 401 || e.code === 'unauthenticated' || e.code === 'session_expired');
  for (const c of calls) {
    assert.equal(c.i.credentials, 'omit');
    assert.equal(c.i.headers.apikey, 'anon-key');
    assert.equal(c.i.headers.Authorization, undefined);
    assert.equal(c.i.headers['X-CSRF-Token'], undefined);
    assert.equal(c.i.headers.Cookie, undefined);
  }

  const liveCalls = [];
  const liveFetch = async (u, i) => {
    liveCalls.push({ u, i });
    if (String(u).endsWith('/sites') && i.method === 'POST') return J({ ok: true, site }, 201);
    if (String(u).endsWith('/sites') && i.method === 'GET') return J({ ok: true, data: [] });
    if (String(u).endsWith('/settings')) return J({ ok: true, settings: { settings_json: {}, version: 1 } });
    if (String(u).endsWith('/sites/' + SITE_ID)) return J({ ok: true, site });
    return J({ ok: true, data: [] });
  };
  const created = await createSitesApi({ fetchImpl: liveFetch, auth: SESSION }).createSite({ name: 'سایت آزمایشی', site_type: 'corporate', template_id: 'corporate-v1' }, 'idem-key-12345678');
  assert.equal(created.id, SITE_ID);
  assert.deepEqual(await createRequestCenterApi({ fetchImpl: liveFetch, auth: SESSION }).listSites(), []);
  assert.equal((await createWorkspaceApi({ fetchImpl: liveFetch, auth: SESSION }).getSite(SITE_ID)).id, SITE_ID);
  assert.equal((await createTemplateSettingsApi({ fetchImpl: liveFetch, auth: SESSION }).getSettings(SITE_ID)).version, 1);
  for (const c of liveCalls) {
    assert.equal(c.i.credentials, 'omit');
    assert.equal(c.i.headers.apikey, 'anon-key');
    assert.equal(c.i.headers.Authorization, 'Bearer jwt-secondary');
    assert.equal(c.i.headers['X-CSRF-Token'], undefined);
    assert.equal(c.i.headers.Cookie, undefined);
  }
});
