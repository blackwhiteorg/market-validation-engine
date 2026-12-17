import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSitesApi, createSiteCreationWizard } from '../website-builder/panel/site-creation-wizard.js';
import { createWorkspaceApi, createWorkspaceController } from '../website-builder/panel/site-workspace.js';
const read = (p) => readFileSync(new URL('../website-builder/panel/' + p, import.meta.url), 'utf8');
const J = (b, s = 200) => ({ ok: s < 300, status: s, json: async () => b });
const site = { id: 'site-1', name: 'دفتر نمونه', site_type: 'corporate', status: 'draft' };
const pv = { release_id: 'r1', preview_url: 'https://s.test/p/a', expires_at: 'x', noindex: true };
const AUTH = { apiHeaders: () => ({ apikey: 'anon-key', Authorization: 'Bearer jwt-onboarding' }), authHeaders: () => ({ apikey: 'anon-key' }) };

test('pages: RTL, accessible, no fake data', () => {
  const on = read('onboarding.html'), ws = read('site-workspace.html');
  for (const h of [on, ws]) { assert.match(h, /dir="rtl"/); assert.match(h, /viewport/); assert.match(h, /design-system\.css/); assert.doesNotMatch(h, /localStorage|demo|fake|\b(GitHub|Agent|Issue)\b/i); }
  assert.match(on, /site-creation-wizard\.js/); assert.match(on, /aria-pressed/); assert.match(on, /site-workspace\.html\?id=/);
  assert.match(ws, /site-workspace\.js/); assert.match(ws, /aria-live/); assert.match(ws, /request-center\.html/);
  assert.match(read('site-workspace.js'), /createWorkspaceService/);
  const rc = read('request-center.html');
  assert.doesNotMatch(on, /csrf|cookie|getCsrfToken/i);
  assert.doesNotMatch(rc, /csrf|cookie|getCsrfToken/i);
  assert.match(rc, /createRequestCenterApi\(\{\}\)/);
});

test('onboarding uses real sites API', async () => {
  const calls = [], api = createSitesApi({ fetchImpl: async (u, i) => { calls.push({ u, i }); return J({ site }); }, auth: AUTH });
  const w = createSiteCreationWizard({ api, makeKey: () => 'idem-key-12345678' });
  w.setName(' دفتر نمونه ', false); w.selectType('corporate'); w.next();
  assert.equal((await w.submit()).template_id, 'corporate-v1'); assert.equal(w.getState().step, 3);
  assert.match(calls[0].u, /\/functions\/v1\/website-builder-api\/sites$/); assert.equal(calls[0].i.credentials, 'omit');
  assert.equal(calls[0].i.headers.Authorization, 'Bearer jwt-onboarding'); assert.equal(calls[0].i.headers.apikey, 'anon-key'); assert.equal(calls[0].i.headers['X-CSRF-Token'], undefined);
  assert.equal(calls[0].i.headers['Idempotency-Key'], 'idem-key-12345678');
});

test('controller: missing routes + full preview flow', async () => {
  const miss = createWorkspaceController({ api: createWorkspaceApi({ fetchImpl: async (u) => u.endsWith('/sites/site-1') ? J({ site }) : J({}, 404) }) });
  const m = await miss.load('site-1');
  assert.equal(m.sections.settings.state, 'unavailable'); assert.equal(m.sections.pages.state, 'unavailable'); assert.deepEqual(m.workspace.pages, []);
  assert.equal((await miss.load('site/x')).phase, 'invalid');
  assert.equal((await createWorkspaceController({ api: createWorkspaceApi({ fetchImpl: async () => J({}, 401) }) }).load('site-1')).error.code, 'unauthenticated');
  const bad = createWorkspaceApi({ fetchImpl: async () => J({ preview: { ...pv, preview_url: 'javascript:x' } }, 201) });
  await assert.rejects(() => bad.issuePreviewToken('site-1', 'r1'), (e) => e.code === 'invalid_response');
  const states = [], api = createWorkspaceApi({ fetchImpl: async (u, i) => {
    if (u.endsWith('/sites/site-1')) return J({ site });
    if (u.endsWith('/settings')) return J({ settings: { settings_json: { template_id: 'corporate-v1', auth_token: 'secret' }, version: 1 } });
    if (u.endsWith('/pages')) return J({ data: [{ id: 'p2', title: 'ب', order: 2 }, { id: 'p1', title: 'الف', order: 1 }] });
    if (u.endsWith('/previews/r1')) return J({ preview: { release_id: 'r1', version_no: 2, status: 'preview_ready' } });
    if (i.method === 'POST' && u.endsWith('/token')) return J({ preview: { ...pv, version_no: 2 } }, 201);
    return J({}, 404);
  }, auth: AUTH });
  const c = createWorkspaceController({ api, releaseId: 'r1', onChange: (s) => states.push(s) });
  const s = await c.load('site-1');
  assert.equal(s.previewMeta.phase, 'ready'); assert.equal(s.workspace.settings.values.auth_token, undefined);
  assert.deepEqual(s.workspace.pages.map((p) => p.id), ['p1', 'p2']);
  assert.equal((await c.issuePreview()).preview_url, pv.preview_url);
  assert.equal(states.some((x) => x.previewBusy), true); assert.equal(c.getState().preview.noindex, true);
});
