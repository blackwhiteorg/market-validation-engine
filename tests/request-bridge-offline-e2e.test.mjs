import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createGatewayBridge, createBridgeStore, mapToPanelStatus } from '../website-builder/src/gateway-bridge.mjs';
import { createRequestCenterApi, createRequestCenter, statusView, eventLabel } from '../website-builder/panel/request-center.js';

const SITE_ID = '00000000-0000-4000-8000-0000000000a1';
const OWNER_ID = '00000000-0000-4000-8000-0000000000c3';
const REF = 'site_aaaaaaaaaaaaaaaa';
const REPO_PATH = '/repos/blackwhiteorg/market-validation-engine';
const PRIVATE_TEXT = 'متن محرمانه آزمایشی مشتری: user@example.test و کد پیگیری PRIVATE-796';
const AUTH = { apiHeaders: () => ({ apikey: 'offline-demo-apikey' }), authHeaders: () => ({ apikey: 'offline-demo-apikey' }) };
const NOW = '2026-12-17T12:00:00.000Z';

const readBody = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : null;
};
const sendJson = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
};
const startHttp = async (handler) => {
  const server = http.createServer(async (req, res) => {
    try { await handler(req, res); } catch { sendJson(res, 500, { error: 'stub_error' }); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
};

async function startGithubStub() {
  const state = { issues: new Map(), next: 501, failNext: false, requests: [] };
  const srv = await startHttp(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const body = await readBody(req);
    state.requests.push({ method: req.method, path: url.pathname, headers: req.headers, body });
    if (url.pathname === `${REPO_PATH}/issues` && req.method === 'POST') {
      if (state.failNext) { state.failNext = false; return sendJson(res, 503, { message: 'stub unavailable' }); }
      const number = state.next++;
      const issue = {
        number, title: body?.title || '', body: body?.body || '',
        state: 'open', labels: Array.isArray(body?.labels) ? body.labels : ['status:queued'],
        html_url: `https://github.invalid/blackwhiteorg/market-validation-engine/issues/${number}`,
      };
      state.issues.set(number, issue);
      return sendJson(res, 201, issue);
    }
    const m = new RegExp(`^${REPO_PATH}/issues/(\\d+)$`).exec(url.pathname);
    if (m && req.method === 'GET') {
      const issue = state.issues.get(Number(m[1]));
      return issue ? sendJson(res, 200, issue) : sendJson(res, 404, { message: 'not found' });
    }
    return sendJson(res, 404, { message: 'not found' });
  });
  return { url: srv.base, state, close: srv.close };
}

async function startSupabaseStub() {
  const tables = { sites: [], agent_tasks: [], task_events: [], agent_idempotency: [] };
  tables.sites.push({ id: SITE_ID, site_ref: REF, name: 'سایت آزمایشی' });
  let seq = 0;
  const matches = (row, params) => {
    for (const [key, raw] of params) {
      if (['select', 'order', 'limit'].includes(key)) continue;
      const op = raw.startsWith('eq.') ? raw.slice(3) : null;
      if (op === null || String(row[key]) !== op) return false;
    }
    return true;
  };
  const view = (row, select) => {
    if (!select || select === '*') return { ...row };
    const out = {};
    for (const key of select.split(',')) out[key] = row[key];
    return out;
  };
  const srv = await startHttp(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const m = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname);
    if (!m || !tables[m[1]]) return sendJson(res, 404, { message: 'table not found' });
    const rows = tables[m[1]];
    const body = await readBody(req);
    const params = [...url.searchParams.entries()];
    if (req.method === 'GET') {
      const select = url.searchParams.get('select');
      let out = rows.filter((row) => matches(row, params));
      if (url.searchParams.get('order')) out = out.slice().sort((a, b) => String(a.seq ?? a.created_at ?? '').localeCompare(String(b.seq ?? b.created_at ?? '')));
      if (m[1] === 'task_events') out = out.slice().sort((a, b) => (a.seq || 0) - (b.seq || 0));
      return sendJson(res, 200, out.map((row) => view(row, select)));
    }
    if (req.method === 'POST') {
      const row = { ...body };
      if (m[1] === 'task_events') { row.id ||= `evt-${++seq}`; row.seq ||= rows.filter((x) => x.task_id === row.task_id).length + 1; }
      if (m[1] === 'agent_tasks') row.id ||= `task-${rows.length + 1}`;
      rows.push(row);
      return sendJson(res, 201, [row]);
    }
    if (req.method === 'PATCH') {
      const changed = [];
      for (const row of rows) if (matches(row, params)) { Object.assign(row, body); changed.push(row); }
      return sendJson(res, 200, changed);
    }
    if (req.method === 'DELETE') {
      const keep = rows.filter((row) => !matches(row, params));
      rows.length = 0; rows.push(...keep);
      res.writeHead(204); res.end(); return;
    }
    return sendJson(res, 405, { message: 'method not allowed' });
  });
  return { url: srv.base, tables, close: srv.close };
}

const GITHUB_STATUS = {
  queued: 'queued', waiting: 'waiting', claimed: 'claimed', 'in-progress': 'in_progress',
  'ready-for-preview': mapToPanelStatus('ready_for_preview').technical,
  partial: mapToPanelStatus('partial').technical, blocked: mapToPanelStatus('blocked').technical,
};
function panelStatusFromIssue(issue) {
  if (!issue) return 'queued';
  if (issue.state === 'closed') return 'done';
  const labels = (issue.labels || []).map((l) => (typeof l === 'string' ? l : l?.name || ''));
  const raw = labels.find((l) => l.startsWith('status:'))?.slice(7);
  return GITHUB_STATUS[raw] || 'queued';
}

async function startHarness() {
  const github = await startGithubStub();
  const supabase = await startSupabaseStub();
  const rest = async (path, { method = 'GET', body } = {}) => {
    const res = await fetch(`${supabase.url}/rest/v1/${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`supabase stub ${res.status}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
  const q = (key, value) => `${key}=eq.${encodeURIComponent(value)}`;
  const store = createBridgeStore();
  store.getSiteRef = async (siteId) => (await rest(`sites?select=site_ref&${q('id', siteId)}`))[0]?.site_ref ?? null;
  store.findTaskByIssue = async (n) => (await rest(`agent_tasks?select=*&${q('issue_number', Number(n))}&limit=1`))[0] || null;
  store.claimIdempotency = async (siteId, key, requestHash) => {
    const rows = await rest(`agent_idempotency?${q('site_id', siteId)}&${q('key', key)}`);
    const prev = rows[0];
    if (!prev) {
      await rest('agent_idempotency', { method: 'POST', body: { site_id: siteId, key, state: 'pending', request_hash: requestHash } });
      return { state: 'created' };
    }
    if (prev.request_hash !== requestHash) return { state: 'conflict' };
    if (prev.state === 'pending') return { state: 'pending' };
    return { state: 'replay', record: { result: prev.result } };
  };
  store.completeIdempotency = async (siteId, key, result) => {
    await rest(`agent_idempotency?${q('site_id', siteId)}&${q('key', key)}`, { method: 'PATCH', body: { state: 'completed', result } });
  };
  store.releaseIdempotency = async (siteId, key) => {
    await rest(`agent_idempotency?${q('site_id', siteId)}&${q('key', key)}`, { method: 'DELETE' });
  };
  store.saveTask = async (task) => {
    const rows = await rest(`agent_tasks?${q('id', task.id)}&limit=1`);
    if (rows[0]) await rest(`agent_tasks?${q('id', task.id)}`, { method: 'PATCH', body: task });
    else await rest('agent_tasks', { method: 'POST', body: task });
  };
  store.appendEvent = async (ev) => {
    await rest('task_events', { method: 'POST', body: { id: `evt-${Math.random().toString(36).slice(2, 10)}`, ...ev } });
  };
  const bridge = createGatewayBridge({
    store,
    authorize: async (siteId, ownerId) => siteId === SITE_ID && ownerId === OWNER_ID,
    now: () => new Date(NOW),
    publishIssue: async (issue) => {
      const res = await fetch(`${github.url}${REPO_PATH}/issues`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: issue.title, body: issue.body, labels: ['status:queued'] }),
      });
      if (!res.ok) throw new Error('github stub failed');
      const created = await res.json();
      return { issue_number: created.number, html_url: created.html_url };
    },
  });

  const panelRequests = [];
  const viewTask = (row, detail = false) => ({
    id: row.id, site_id: row.site_id, task_type: row.task_type || 'site_change', status: row.status,
    status_view: statusView(row.status), created_at: row.created_at, updated_at: row.updated_at || row.created_at,
    ...(detail ? { request_text: row.request_text ?? '' } : {}),
  });
  const syncTask = async (row) => {
    if (!row?.issue_number) return row;
    const issueRes = await fetch(`${github.url}${REPO_PATH}/issues/${row.issue_number}`);
    if (!issueRes.ok) return row;
    const next = panelStatusFromIssue(await issueRes.json());
    if (next === row.status) return row;
    const updated = { ...row, status: next, updated_at: NOW };
    await rest(`agent_tasks?${q('id', row.id)}`, { method: 'PATCH', body: updated });
    await rest('task_events', { method: 'POST', body: {
      id: `evt-sync-${row.id}-${next}`, site_id: row.site_id, task_id: row.id, event_type: 'task.status_changed',
      actor_type: 'agent', payload_redacted: { from_status: row.status, to_status: next }, created_at: NOW,
    } });
    return updated;
  };
  const panel = await startHttp(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const body = await readBody(req);
    panelRequests.push({ method: req.method, path: url.pathname, headers: req.headers, body });
    if (req.method === 'GET' && url.pathname === '/api/v1/sites') return sendJson(res, 200, { data: [{ id: SITE_ID, name: 'سایت آزمایشی' }] });
    const pm = /^\/api\/v1\/sites\/([^/]+)\/(requests|tasks)(?:\/([^/]+)(?:\/(events))?)?$/.exec(url.pathname);
    if (!pm) return sendJson(res, 404, { error: { code: 'not_found' } });
    const siteId = decodeURIComponent(pm[1]);
    if (siteId !== SITE_ID) return sendJson(res, 404, { error: { code: 'not_found' } });
    if (req.method === 'POST' && pm[2] === 'requests' && !pm[3]) {
      const key = String(req.headers['idempotency-key'] || '');
      const text = typeof body?.request_text === 'string' ? body.request_text.trim() : '';
      const taskType = ['site_change', 'content', 'publish_request'].includes(body?.task_type) ? body.task_type : 'site_change';
      if (key.length < 8 || key.length > 128 || text.length < 5 || text.length > 8000) return sendJson(res, 422, { error: { code: 'validation_failed' } });
      const taskKey = taskType === 'content' ? 'builder-panel-content' : taskType === 'publish_request' ? 'builder-panel-publish' : 'builder-panel-site-change';
      try {
        const out = await bridge.registerTask({
          site_id: SITE_ID, owner_id: OWNER_ID, site_ref: REF, idempotency_key: key,
          project_type: 'BUILDER', role: 'builder-site-change-engineer', task_key: taskKey,
          title: 'درخواست ثبت‌شده از پنل', summary: 'درخواست ساخت سایت از پنل مشتری بدون متن خصوصی',
          source_text: text, parent_issue: 682, depends_on: [],
          scope: ['اعمال تغییر درخواستی روی سایت'], deliverables: ['نسخه پیش‌نمایش'],
          acceptance_criteria: ['تغییر در پیش‌نمایش دیده شود'], constraints: ['انتشار عمومی فقط با تأیید مالک'],
        });
        await rest(`agent_tasks?${q('id', out.task.id)}`, { method: 'PATCH', body: { request_text: text, task_type: taskType } });
        const row = (await rest(`agent_tasks?${q('id', out.task.id)}&limit=1`))[0];
        return sendJson(res, 202, { task: viewTask(row) });
      } catch (err) {
        const code = err?.code || 'internal_error';
        return sendJson(res, err?.status || 502, { error: { code } });
      }
    }
    if (req.method === 'GET' && pm[2] === 'tasks' && !pm[3]) {
      const rows = await rest(`agent_tasks?${q('site_id', SITE_ID)}`);
      const synced = [];
      for (const row of rows) synced.push(await syncTask(row));
      return sendJson(res, 200, { data: synced.map((row) => viewTask(row)) });
    }
    if (pm[2] === 'tasks' && pm[3] && !pm[4]) {
      const rows = await rest(`agent_tasks?${q('id', decodeURIComponent(pm[3]))}&${q('site_id', SITE_ID)}&limit=1`);
      if (!rows[0]) return sendJson(res, 404, { error: { code: 'not_found' } });
      const row = await syncTask(rows[0]);
      return sendJson(res, 200, { task: viewTask(row, true) });
    }
    if (req.method === 'GET' && pm[2] === 'tasks' && pm[4] === 'events') {
      const events = await rest(`task_events?${q('site_id', SITE_ID)}&${q('task_id', decodeURIComponent(pm[3]))}`);
      return sendJson(res, 200, { data: events });
    }
    return sendJson(res, 404, { error: { code: 'not_found' } });
  });
  return {
    github, supabase, bridge, panel, panelUrl: `${panel.base}/api/v1`, panelRequests,
    async close() { await Promise.all([panel.close(), github.close(), supabase.close()]); },
  };
}

test('offline E2E: panel request creates a fake GitHub issue, replays and conflicts idempotently, and never leaks private text', async (t) => {
  const h = await startHarness();
  t.after(() => h.close());
  const api = createRequestCenterApi({ baseUrl: h.panelUrl, fetchImpl: fetch, auth: AUTH });
  const center = createRequestCenter({ api, makeKey: () => 'offline-e2e-key-0001' });
  await center.loadSites();
  assert.equal(center.getState().siteId, SITE_ID);
  center.newRequest();
  center.setText(PRIVATE_TEXT);
  center.setType('content');
  const created = await center.submit();
  assert.ok(created?.id);
  assert.equal(created.status, 'queued');
  assert.equal(center.getState().view, 'detail');
  assert.equal(center.getState().task.request_text, PRIVATE_TEXT);
  assert.equal(h.github.state.issues.size, 1);
  assert.equal(h.supabase.tables.agent_tasks.length, 1);
  assert.equal(h.supabase.tables.agent_tasks[0].request_text, PRIVATE_TEXT);
  const issue = [...h.github.state.issues.values()][0];
  assert.ok(issue.title.startsWith('[AGENT-TASK] [BUILDER]'));
  for (const marker of ['## Agent role', 'builder-site-change-engineer', '## Project type', 'BUILDER', 'MVE_SITE_REF: site_aaaaaaaaaaaaaaaa', 'MVE_TASK_KEY: builder-panel-content']) {
    assert.ok(issue.body.includes(marker), marker);
  }
  for (const forbidden of [PRIVATE_TEXT, 'user@example.test', 'PRIVATE-796', OWNER_ID]) {
    assert.equal(issue.body.includes(forbidden), false, forbidden);
    assert.equal(issue.title.includes(forbidden), false, forbidden);
  }
  assert.equal(h.github.state.requests.some((r) => r.headers.authorization || r.headers.cookie), false);
  assert.ok(h.panelRequests.every((r) => !r.headers.authorization && !r.headers.cookie && !r.headers['x-csrf-token']));
  const listed = await api.listTasks(SITE_ID);
  assert.equal(listed.length, 1);
  assert.equal(JSON.stringify(listed).includes(PRIVATE_TEXT), false);
  assert.equal(JSON.stringify(h.supabase.tables.task_events).includes(PRIVATE_TEXT), false);

  const replay = await api.submitRequest(SITE_ID, { request_text: PRIVATE_TEXT, task_type: 'content', language: 'fa' }, 'offline-e2e-key-0001');
  assert.equal(replay.id, created.id);
  assert.equal(h.github.state.issues.size, 1);
  assert.equal(h.supabase.tables.agent_tasks.length, 1);
  await assert.rejects(
    () => api.submitRequest(SITE_ID, { request_text: 'متن متفاوت برای همان کلید', task_type: 'content', language: 'fa' }, 'offline-e2e-key-0001'),
    (err) => err.code === 'idempotency_conflict',
  );
  assert.equal(h.github.state.issues.size, 1);
  assert.equal(h.supabase.tables.agent_tasks.length, 1);

  h.github.state.failNext = true;
  await assert.rejects(
    () => api.submitRequest(SITE_ID, { request_text: 'درخواست آزمایشی برای خطای موقت', task_type: 'site_change', language: 'fa' }, 'offline-e2e-key-fail-01'),
    (err) => err.code === 'server_error' && err.retryable === true,
  );
  assert.equal(h.supabase.tables.agent_tasks.length, 1);
  const retried = await api.submitRequest(SITE_ID, { request_text: 'درخواست آزمایشی برای خطای موقت', task_type: 'site_change', language: 'fa' }, 'offline-e2e-key-fail-01');
  assert.ok(retried.id);
  assert.equal(h.github.state.issues.size, 2);
  assert.equal(h.supabase.tables.agent_tasks.length, 2);
  assert.equal(h.supabase.tables.agent_idempotency.filter((r) => r.key === 'offline-e2e-key-fail-01').length, 1);
});

test('offline E2E: GitHub labels and Gateway reports map to panel statuses without leaking private text', async (t) => {
  const h = await startHarness();
  t.after(() => h.close());
  const api = createRequestCenterApi({ baseUrl: h.panelUrl, fetchImpl: fetch, auth: AUTH });
  const task = await api.submitRequest(SITE_ID, { request_text: PRIVATE_TEXT, task_type: 'site_change', language: 'fa' }, 'status-map-key-0001');
  assert.equal(statusView(task.status).label, 'ثبت شد');
  const issue = [...h.github.state.issues.values()][0];
  assert.equal(issue.number, 501);

  issue.labels = ['status:claimed'];
  let listed = await api.listTasks(SITE_ID);
  assert.equal(listed[0].status, 'claimed');
  assert.equal(listed[0].status_view.label, 'در حال ساخت');
  issue.labels = ['status:in-progress'];
  listed = await api.listTasks(SITE_ID);
  assert.equal(listed[0].status, 'in_progress');
  assert.equal(statusView(listed[0].status).label, 'در حال ساخت');
  issue.labels = ['status:ready-for-preview'];
  listed = await api.listTasks(SITE_ID);
  assert.equal(listed[0].status, 'ready-for-preview');
  assert.equal(statusView(listed[0].status).label, 'آماده پیش‌نمایش');

  const row = h.supabase.tables.agent_tasks[0];
  const claimed = await h.bridge.onClaim({ task: { issue_number: issue.number, title: issue.title, body: issue.body, role: row.role }, expires_at: '2026-12-17T13:00:00.000Z' });
  assert.equal(claimed.matched, true);
  assert.equal(claimed.panel.text_fa, 'در حال ساخت');
  issue.labels = ['status:claimed'];
  listed = await api.listTasks(SITE_ID);
  assert.equal(listed[0].status, 'claimed');

  const tasksStart = '<!-- AGENT_TASKS' + '_START -->', tasksEnd = '<!-- AGENT_TASKS' + '_END -->';
  const report = `TASK: #${issue.number}\nAGENT_UID: d79a7e64-030e-4de5-885d-f24ae23d927c\nAGENT_ROLE: ${row.role}\nSTATUS: completed\n\n${tasksStart}\n{"schema_version":3,"tasks":[]}\n${tasksEnd}\n`;
  const applied = await h.bridge.applyReport({ report, issueNumber: issue.number, privateValues: [PRIVATE_TEXT] });
  assert.equal(applied.matched, true);
  assert.equal(applied.task.status, 'ready-for-preview');
  assert.equal(applied.panel.text_fa, 'آماده پیش‌نمایش');
  assert.equal(statusView(applied.task.status).label, applied.panel.text_fa);
  assert.equal(applied.replayed, false);
  assert.equal((await h.bridge.applyReport({ report, issueNumber: issue.number, privateValues: [PRIVATE_TEXT] })).replayed, true);
  issue.labels = ['status:ready-for-preview'];
  const synced = await api.getTask(SITE_ID, row.id);
  assert.equal(synced.status, 'ready-for-preview');
  assert.equal(synced.status_view.label, 'آماده پیش‌نمایش');
  const events = await api.listEvents(SITE_ID, row.id);
  assert.ok(events.some((e) => e.event_type === 'task.status_changed'));
  assert.ok(events.some((e) => e.event_type === 'task_reported'));
  assert.ok(events.some((e) => eventLabel(e) === 'در حال ساخت'));
  assert.ok(events.some((e) => eventLabel(e) === 'آماده پیش‌نمایش'));
  assert.equal(JSON.stringify(events).includes(PRIVATE_TEXT), false);

  issue.state = 'closed';
  issue.labels = ['status:done'];
  const done = await api.listTasks(SITE_ID);
  assert.equal(done[0].status, 'done');
  assert.equal(statusView(done[0].status).label, 'انجام شد');
  for (const key of ['claimed', 'in_progress', 'ready_for_preview', 'partial', 'blocked']) {
    const mapped = mapToPanelStatus(key);
    const panelKey = key === 'in_progress' ? 'in_progress' : mapped.technical;
    assert.equal(statusView(panelKey).label, mapped.text_fa, key);
  }
});
