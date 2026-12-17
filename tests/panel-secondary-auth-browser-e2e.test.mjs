// Offline browser-style E2E for secondary panel auth (#807): local server + Supabase Auth stub.
// Playwright is not installed in this workspace, so each page is covered with a DOM/API harness.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSitesApi } from '../website-builder/panel/site-creation-wizard.js';
import { createRequestCenterApi } from '../website-builder/panel/request-center.js';
import { createWorkspaceApi } from '../website-builder/panel/site-workspace.js';
import { createTemplateSettingsApi } from '../website-builder/panel/template-persistence.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PANEL_DIR = path.join(ROOT, 'website-builder/panel');
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '10101010-1010-4010-8010-101010101010';
const APPS = [
  { page: 'onboarding.html', module: 'site-creation-wizard.js' },
  { page: 'site-creation-wizard.html', module: 'site-creation-wizard.js' },
  { page: 'request-center.html', module: 'request-center.js' },
  { page: 'site-workspace.html', module: 'site-workspace.js' },
];
const ANON = { apiHeaders: () => ({ apikey: 'anon-test-key' }), authHeaders: () => ({ apikey: 'anon-test-key' }) };
const SESSION = {
  apiHeaders: () => ({ apikey: 'anon-test-key', Authorization: 'Bearer test-session-token' }),
  authHeaders: () => ({ apikey: 'anon-test-key' }),
};
const site = { id: SITE_ID, name: 'سایت آزمایشی', site_type: 'corporate', status: 'draft', public_slug: 'site-test', created_at: '2026-12-17T10:00:00Z', updated_at: '2026-12-17T10:00:00Z' };

function startStub() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    const send = (status, data, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(Buffer.isBuffer(data) ? data : typeof data === 'string' ? data : JSON.stringify(data));
    };
    if (u.pathname === '/auth/v1/user') {
      const ok = headers.authorization === 'Bearer test-session-token';
      return send(ok ? 200 : 401, ok ? { id: USER_ID, email: 'e2e@example.test' } : { error: 'unauthenticated' });
    }
    const apiPrefix = ['/functions/v1/website-builder-api/', '/api/v1/'].find((p) => u.pathname.startsWith(p));
    if (apiPrefix) {
      const apiPath = u.pathname.slice(apiPrefix.length - 1);
      requests.push({ method: req.method, path: apiPath, headers, body });
      const authed = headers.authorization === 'Bearer test-session-token' && headers.apikey === 'anon-test-key';
      if (!authed) return send(401, { ok: false, error: { code: 'unauthenticated', message: 'authentication required' } });
      if (req.method === 'POST' && apiPath === '/sites') return send(201, { ok: true, site });
      if (req.method === 'GET' && apiPath === '/sites') return send(200, { ok: true, data: [site] });
      if (req.method === 'GET' && apiPath === `/sites/${SITE_ID}`) return send(200, { ok: true, site });
      if (req.method === 'GET' && apiPath === `/sites/${SITE_ID}/settings`) return send(200, { ok: true, settings: { settings_json: { template_id: 'corporate-v1' }, version: 1 } });
      if (req.method === 'PUT' && apiPath === `/sites/${SITE_ID}/settings`) return send(200, { ok: true, settings: { settings_json: { template_id: 'corporate-v1' }, version: 2 } });
      return send(404, { ok: false, error: { code: 'not_found', message: 'not found' } });
    }
    const rel = u.pathname.replace(/^\/+/, '');
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(404, 'not found', 'text/plain');
    const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }[path.extname(file)] || 'application/octet-stream';
    return send(200, fs.readFileSync(file), type);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    resolve({ server, base, requests });
  }));
}

function client(base, initLog) {
  return async (u, init = {}) => {
    initLog.push({ url: String(u), init });
    const abs = String(u).startsWith('http') ? u : base + String(u);
    return fetch(abs, init);
  };
}

test('local server serves four secondary pages without cookie/CSRF wiring and with MVEAuth modules', async () => {
  const stub = await startStub();
  try {
    for (const app of APPS) {
      const res = await fetch(`${stub.base}/website-builder/panel/${app.page}`);
      assert.equal(res.status, 200, app.page);
      const html = await res.text();
      assert.match(html, /lang="fa" dir="rtl"/, app.page);
      assert.match(html, /viewport/, app.page);
      assert.ok(html.includes(app.module), app.page);
      assert.doesNotMatch(html, /csrf|cookie|getCsrfToken|X-CSRF-Token/i, app.page);
      assert.doesNotMatch(html, /document\.cookie|localStorage|sessionStorage/i, app.page);
      const mod = await fetch(`${stub.base}/website-builder/panel/${app.module}`);
      assert.equal(mod.status, 200, app.module);
      const js = await mod.text();
      assert.match(js, /MVEAuth/, app.module);
      assert.match(js, /credentials\s*:\s*['"]omit['"]/, app.module);
      assert.doesNotMatch(js, /csrf|cookie|getCsrfToken|X-CSRF-Token/i, app.module);
    }
    const authStub = await fetch(`${stub.base}/auth/v1/user`, { headers: { Authorization: 'Bearer test-session-token' } });
    assert.equal(authStub.status, 200);
    assert.equal((await authStub.json()).id, USER_ID);
    const noAuth = await fetch(`${stub.base}/auth/v1/user`);
    assert.equal(noAuth.status, 401);
  } finally {
    stub.server.close();
  }
});

test('onboarding page flow: 401 without session, Bearer+apikey with session, no cookie/CSRF', async () => {
  const stub = await startStub();
  const prev = globalThis.MVEAuth;
  try {
    const log = [];
    const f = client(stub.base, log);
    globalThis.MVEAuth = ANON;
    await assert.rejects(() => createSitesApi({ fetchImpl: f }).createSite({ name: 'سایت آزمایشی', site_type: 'corporate', template_id: 'corporate-v1' }, 'idem-key-12345678'), (e) => e.code === 'unauthenticated');
    assert.equal(stub.requests.at(-1).path, '/sites');
    assert.equal(stub.requests.at(-1).headers.authorization, undefined);
    assert.equal(log.at(-1).init.credentials, 'omit');

    globalThis.MVEAuth = SESSION;
    const created = await createSitesApi({ fetchImpl: f }).createSite({ name: 'سایت آزمایشی', site_type: 'corporate', template_id: 'corporate-v1' }, 'idem-key-12345678');
    assert.equal(created.id, SITE_ID);
    const last = stub.requests.at(-1);
    assert.equal(last.method, 'POST');
    assert.equal(last.path, '/sites');
    assert.equal(last.headers.authorization, 'Bearer test-session-token');
    assert.equal(last.headers.apikey, 'anon-test-key');
    assert.equal(last.headers.cookie, undefined);
    assert.equal(last.headers['x-csrf-token'], undefined);
    assert.equal(log.at(-1).init.headers.Cookie, undefined);
    assert.equal(log.at(-1).init.headers['X-CSRF-Token'], undefined);
  } finally {
    globalThis.MVEAuth = prev;
    stub.server.close();
  }
});

test('site-creation-wizard page API: 401 without session and settings read with session headers', async () => {
  const stub = await startStub();
  try {
    const log = [];
    const f = client(stub.base, log);
    await assert.rejects(() => createTemplateSettingsApi({ fetchImpl: f, auth: ANON }).getSettings(SITE_ID), (e) => e.code === 'unauthenticated');
    assert.equal(stub.requests.at(-1).headers.authorization, undefined);
    assert.equal(log.at(-1).init.credentials, 'omit');
    const settings = await createTemplateSettingsApi({ fetchImpl: f, auth: SESSION }).getSettings(SITE_ID);
    assert.equal(settings.version, 1);
    const last = stub.requests.at(-1);
    assert.equal(last.method, 'GET');
    assert.equal(last.path, `/sites/${SITE_ID}/settings`);
    assert.equal(last.headers.authorization, 'Bearer test-session-token');
    assert.equal(last.headers.apikey, 'anon-test-key');
    assert.equal(last.headers.cookie, undefined);
    assert.equal(last.headers['x-csrf-token'], undefined);
  } finally {
    stub.server.close();
  }
});

test('request-center page API: 401 without session and isolated site list with session', async () => {
  const stub = await startStub();
  try {
    const log = [];
    const f = client(stub.base, log);
    await assert.rejects(() => createRequestCenterApi({ fetchImpl: f, auth: ANON }).listSites(), (e) => e.code === 'unauthenticated');
    assert.equal(stub.requests.at(-1).headers.authorization, undefined);
    assert.equal(log.at(-1).init.credentials, 'omit');
    const list = await createRequestCenterApi({ fetchImpl: f, auth: SESSION }).listSites();
    assert.deepEqual(list.map((s) => s.id), [SITE_ID]);
    const last = stub.requests.at(-1);
    assert.equal(last.method, 'GET');
    assert.equal(last.path, '/sites');
    assert.equal(last.headers.authorization, 'Bearer test-session-token');
    assert.equal(last.headers.apikey, 'anon-test-key');
    assert.equal(last.headers.cookie, undefined);
    assert.equal(last.headers['x-csrf-token'], undefined);
    for (const c of log) assert.equal(c.init.credentials, 'omit');
  } finally {
    stub.server.close();
  }
});

test('site-workspace page API: 401 without session and site load with session', async () => {
  const stub = await startStub();
  try {
    const log = [];
    const f = client(stub.base, log);
    await assert.rejects(() => createWorkspaceApi({ fetchImpl: f, auth: ANON }).getSite(SITE_ID), (e) => e.code === 'unauthenticated');
    assert.equal(stub.requests.at(-1).headers.authorization, undefined);
    assert.equal(log.at(-1).init.credentials, 'omit');
    const loaded = await createWorkspaceApi({ fetchImpl: f, auth: SESSION }).getSite(SITE_ID);
    assert.equal(loaded.id, SITE_ID);
    assert.equal(loaded.name, 'سایت آزمایشی');
    const last = stub.requests.at(-1);
    assert.equal(last.method, 'GET');
    assert.equal(last.path, `/sites/${SITE_ID}`);
    assert.equal(last.headers.authorization, 'Bearer test-session-token');
    assert.equal(last.headers.apikey, 'anon-test-key');
    assert.equal(last.headers.cookie, undefined);
    assert.equal(last.headers['x-csrf-token'], undefined);
    assert.equal(log.at(-1).init.headers.Cookie, undefined);
    assert.equal(log.at(-1).init.headers['X-CSRF-Token'], undefined);
  } finally {
    stub.server.close();
  }
});
