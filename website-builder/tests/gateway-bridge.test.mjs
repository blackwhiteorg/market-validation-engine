import test from 'node:test';
import assert from 'node:assert/strict';
import {
BridgeError, GATEWAY_URL, CAPABILITY_SCOPES, parseTaskIssue, readAgentRole, findPublicLeaks,
assertPublicSafe, validateReportHandoff, mapToPanelStatus, createGatewayClient, createGatewayBridge,
createBridgeStore, createCapabilityAuthority,
} from '../src/gateway-bridge.mjs';
const UID = '11111111-1111-4111-8111-111111111111', TICKET = 'a'.repeat(64);
const SITE = '00000000-0000-4000-8000-000000000001', OWNER = '00000000-0000-4000-8000-000000000011';
const REF = 'site_a1b2c3d4e5f60718', REF_B = 'site_b1c2d3e4f5061728';
const KEY = 'builder-bridge-demo-change', ROLE = 'builder-agent-bridge-implementer';
const SS = '<!-- AGENT_TASKS' + '_START -->', SE = '<!-- AGENT_TASKS' + '_END -->';
const FU = { task_key: 'builder-next-follow-up', title: '[BUILDER] پیگیری' };
const block = (tasks = []) => SS + '\n' + JSON.stringify({ schema_version: 3, tasks }) + '\n' + SE;
const report = (n = 901, status = 'completed', tasks = []) =>
`TASK: #${n}\nAGENT_UID: ${UID}\nAGENT_ROLE: ${ROLE}\n\nSTATUS: ${status}\n\nخلاصه: انجام شد.\n\n` + block(tasks);
const issue = ({ title = '[AGENT-TASK] [BUILDER] تغییر صفحه اصلی', role = ROLE, key = KEY, ref = REF } = {}) => ({
title,
body: `## Agent role\n${role}\n\n## Project type\nBUILDER\n\n## Task key\n${key}\n\n## Site reference\nMVE_SITE_REF: ${ref}\n\n<!-- MVE_TASK_KEY: ${key} -->\n<!-- MVE_SITE_REF: ${ref} -->\n`,
});
const market = { title: '[AGENT-TASK] [MARKET] بررسی بازار', body: '## Agent role\nmarket-researcher\n\nPriority: P1\n\nبدون نشانگر BUILDER' };
const core = {
title: '[AGENT-TASK] [BUILDER] builder bridge shared gateway skill integration',
body: '## Agent role\nbuilder-agent-integration-engineer\n\nProject type: BUILDER\nTask key: `builder-bridge-shared-gateway-skill-integration`\n',
};
const fails = (fn, status, code) => assert.throws(fn, (e) => e instanceof BridgeError && e.status === status && e.code === code);
const reject = (p, status, code) => assert.rejects(p, (e) => e.status === status && e.code === code);
const urgent = { expires_at: '2026-12-16T15:33:08.070Z' };
test('MK-01: MARKET and core BUILDER keep the old path', async () => {
const m = parseTaskIssue(market);
assert.equal(m.project_type, 'MARKET');
assert.equal(m.customer_bound, false);
assert.equal(m.priority, 'P1');
const c = parseTaskIssue(core);
assert.equal(c.project_type, 'BUILDER');
assert.equal(c.task_key, 'builder-bridge-shared-gateway-skill-integration');
assert.equal(c.site_ref, null);
assert.equal(c.customer_bound, false);
const store = createBridgeStore();
const bridge = createGatewayBridge({ store, authorize: async () => true, publishIssue: async () => ({ issue_number: 1 }) });
assert.equal((await bridge.onClaim({ task: { ...core, issue_number: 359, role: c.role }, ...urgent })).matched, false);
assert.equal((await bridge.onClaim({ task: { ...market, issue_number: 77 } })).matched, false);
assert.equal(store.events.length, 0);
});
test('BD-01: BUILDER extraction and validation gates', () => {
const v = parseTaskIssue(issue());
assert.deepEqual([v.project_type, v.role, v.task_key, v.site_ref, v.customer_bound], ['BUILDER', ROLE, KEY, REF, true]);
const noType = { title: '[AGENT-TASK] [BUILDER] x', body: `## Agent role\n${ROLE}\nProject type: MARKET\nTask key: ${KEY}` };
fails(() => parseTaskIssue(noType), 422, 'builder_project_type_missing');
fails(() => parseTaskIssue({ ...noType, title: '[AGENT-TASK] x', body: noType.body.replace('MARKET', 'BUILDER') }), 422, 'builder_title_prefix_missing');
fails(() => parseTaskIssue(issue({ role: 'market-analyst' })), 422, 'builder_role_invalid');
fails(() => parseTaskIssue(issue({ key: 'BadKey' })), 422, 'builder_task_key_invalid');
fails(() => parseTaskIssue(issue({ ref: 'site_short' })), 422, 'invalid_site_ref');
fails(() => parseTaskIssue({ title: '[AGENT-TASK] x', body: 'no role' }), 422, 'agent_role_missing');
});
test('CP-01/CP-02: capability is scoped, hash-only, expiring, revocable, rate-limited', async () => {
let t = Date.parse('2026-12-16T15:00:00Z');
const store = createBridgeStore();
let i = 0;
const auth = createCapabilityAuthority({ store, now: () => new Date(t), ttlMs: 60000, maxRequests: 2, makeToken: () => 'cap_' + 'abcd'[i++].repeat(64) });
const cap = await auth.issueCapability({ site_ref: REF, task_id: 'task-00000001', task_key: KEY, scopes: ['site:read'] });
const rec = [...store.capabilities.values()][0];
assert.equal(rec.token_hash.length, 64);
assert.ok(!JSON.stringify(rec).includes(cap.token) && !JSON.stringify(store.events).includes(cap.token) && !JSON.stringify(store.events).includes(rec.token_hash));
assert.equal((await auth.verifyCapability(cap.token, { site_ref: REF, task_id: 'task-00000001', scope: 'site:read' })).task_key, KEY);
await reject(auth.verifyCapability(cap.token, { site_ref: REF, task_id: 'task-00000002' }), 404, 'not_found');
await reject(auth.verifyCapability(cap.token, { site_ref: REF, task_id: 'task-00000001', scope: 'content:write' }), 403, 'insufficient_scope');
await auth.verifyCapability(cap.token, { site_ref: REF, task_id: 'task-00000001' });
await reject(auth.verifyCapability(cap.token, { site_ref: REF, task_id: 'task-00000001' }), 429, 'rate_limited');
await reject(auth.verifyCapability('bad', { site_ref: REF, task_id: 'task-00000001' }), 401, 'invalid_capability');
const cap2 = await auth.issueCapability({ site_ref: REF, task_id: 'task-00000002', task_key: KEY, scopes: ['site:read'], ttl_ms: 1000 });
t += 1001;
await reject(auth.verifyCapability(cap2.token, { site_ref: REF, task_id: 'task-00000002' }), 401, 'capability_expired');
const cap3 = await auth.issueCapability({ site_ref: REF, task_id: 'task-00000003', task_key: KEY, scopes: ['site:read'] });
assert.equal(await auth.revokeCapability(cap3.token), true);
await reject(auth.verifyCapability(cap3.token, { site_ref: REF, task_id: 'task-00000003' }), 401, 'capability_revoked');
await auth.revokeForTask('task-00000001');
await reject(auth.verifyCapability(cap.token, { site_ref: REF, task_id: 'task-00000001' }), 401, 'capability_revoked');
});
test('PR-01/CH-01: leak scan, report handoff limits and status mapping', () => {
assert.deepEqual(findPublicLeaks('متن سالم بدون داده'), []);
for (const s of ['contact@example.test', '09121234567', 'token=abc123', 'Bearer abcdefghijklmnop', 'ghp_' + 'x'.repeat(20), 'sk-' + 'A'.repeat(20)]) assert.ok(findPublicLeaks(s).length > 0, s);
assert.ok(findPublicLeaks('شامل عبارت مشتری', ['عبارت مشتری']).includes('private_value'));
fails(() => assertPublicSafe('ایمیل a@b.test', [], 'report_pii_detected'), 422, 'report_pii_detected');
assert.equal(validateReportHandoff(report()).status, 'completed');
const bad = (r, code) => fails(() => validateReportHandoff(r), 422, code);
bad(report(901, 'completed', [FU, FU, FU]), 'too_many_follow_up_tasks');
bad(report(901, 'partial', []), 'follow_up_task_required');
bad(report(901, 'blocked', []), 'follow_up_task_required');
bad(report().replace(SE, ''), 'agent_tasks_block_required');
bad(report().replace('STATUS: completed', 'STATUS: maybe'), 'report_status_required');
bad(report().replace(block(), SS + '\nnot-json\n' + SE), 'agent_tasks_json_invalid');
bad(report().replace('"schema_version":3', '"schema_version":2'), 'agent_tasks_schema_invalid');
assert.throws(() => validateReportHandoff(report() + '\n' + 'x'.repeat(46 * 1024)), (e) => e.code === 'report_too_large');
assert.equal(mapToPanelStatus('queued').text_fa, 'ثبت شد');
assert.equal(mapToPanelStatus('in_progress').text_fa, 'در حال ساخت');
assert.equal(mapToPanelStatus('ready_for_preview').text_fa, 'آماده پیش‌نمایش');
assert.deepEqual([...CAPABILITY_SCOPES], ['site:read', 'content:write', 'preview:create', 'task:progress']);
fails(() => mapToPanelStatus('done'), 422, 'unknown_panel_status');
});
const mockFetch = (h, calls = []) => async (url, init) => { const p = JSON.parse(init.body); calls.push({ url, init, p }); const r = h(p, calls.length); return { ok: !r.http, status: r.http || 200, json: async () => r }; };
const claimed = (n, body) => ({ ok: true, status: 'claimed', claim_id: '22222222-2222-4222-8222-222222222222', ticket: TICKET, expires_at: urgent.expires_at, task: { ...body, issue_number: n, role: ROLE, url: 'https://example.invalid/' + n } });
const input = (extra = {}) => ({ site_id: SITE, owner_id: OWNER, site_ref: REF, idempotency_key: 'req-bridge-0001', project_type: 'BUILDER', role: ROLE, task_key: KEY, title: 'به‌روزرسانی صفحه اصلی', summary: 'تغییر خلاصه و بی‌نام صفحه اصلی', source_text: 'متن خصوصی مشتری user@example.test 09120000000', scope: ['ویرایش بخش قهرمان'], deliverables: ['صفحه اصلی'], acceptance_criteria: ['نمایش بدون خطا'], constraints: ['بدون داده شخصی'], ...extra });
test('gateway client uses one URL and never leaks ticket', async () => {
let tries = 0; const calls = [];
const fetchImpl = mockFetch((p) => {
if (p.action === 'claim') { if (++tries === 1) return { http: 503, ok: false, error: 'busy' }; return claimed(901, issue()); }
if (p.action === 'renew') return { ok: true, status: 'renewed', expires_at: '2026-12-16T15:53:08.070Z' };
if (p.action === 'checkpoint') return { ok: true, status: 'checkpoint_saved' };
return { ok: true, status: 'submitted' };
}, calls);
const c = createGatewayClient({ fetchImpl, agentUid: UID });
const cl = await c.claim(); assert.equal(cl.issue_number, 901); assert.ok(!JSON.stringify(cl).includes(TICKET));
assert.equal(calls[0].url, GATEWAY_URL); assert.equal(calls[0].p.agent_uid, UID);
assert.equal((await c.renew()).status, 'renewed'); assert.equal((await c.checkpoint({ phase: 'build' })).status, 'checkpoint_saved');
await reject(c.checkpoint({ x: 'x'.repeat(17000) }), 413, 'checkpoint_too_large');
await assert.rejects(c.submit('bad'), (e) => e.code === 'report_status_required');
assert.equal((await c.submit(report(901))).status, 'submitted'); assert.equal(c.active, null);
assert.deepEqual(calls.map((x) => x.p.action), ['claim', 'claim', 'renew', 'checkpoint', 'submit']);
let down = 0; const d = createGatewayClient({ agentUid: UID, fetchImpl: async () => { down++; throw new Error(TICKET); } });
await reject(d.claim(), 503, 'gateway_unreachable'); assert.equal(down, 2);
});
test('BUILDER lab smoke and ID-01/PII on the shared path', async () => {
const store = createBridgeStore(); store.setSiteRef(SITE, REF);
const pub = []; const bridge = createGatewayBridge({ store, authorize: async (s, o) => s === SITE && o === OWNER, publishIssue: async (i) => { pub.push(i); return { issue_number: 900 + pub.length, html_url: 'https://example.invalid/' + (900 + pub.length) }; } });
const one = await bridge.registerTask(input()); assert.equal(one.task.status, 'queued'); assert.equal(pub.length, 1);
const text = JSON.stringify(one); assert.ok(!text.includes('متن خصوصی') && !text.includes('user@example.test'));
const two = await bridge.registerTask(input()); assert.equal(two.replayed, true); assert.equal(two.task.id, one.task.id); assert.equal(pub.length, 1);
const n = one.task.issue_number;
const r = await bridge.onClaim({ task: { ...one.issue, issue_number: n, role: ROLE }, ...urgent });
assert.deepEqual([r.matched, r.task.status, r.panel.text_fa], [true, 'claimed', 'در حال ساخت']);
await bridge.onClaim({ task: { ...one.issue, issue_number: n, role: ROLE }, ...urgent });
assert.equal(store.events.filter((e) => e.event_type === 'task_claimed').length, 1);
const cap = await bridge.capabilities.issueCapability({ site_ref: REF, task_id: one.task.id, task_key: KEY, scopes: ['site:read'] });
assert.ok(!JSON.stringify([...store.capabilities.values()]).includes(cap.token));
const rep = report(n), pv = ['متن خصوصی مشتری', 'user@example.test', '09120000000'];
const a = await bridge.applyReport({ report: rep, issueNumber: n, privateValues: pv });
assert.deepEqual([a.matched, a.replayed, a.task.status, a.panel.text_fa], [true, false, 'ready-for-preview', 'آماده پیش‌نمایش']);
await reject(bridge.capabilities.verifyCapability(cap.token, { site_ref: REF, task_id: one.task.id }), 401, 'capability_revoked');
const before = store.events.length; assert.equal((await bridge.applyReport({ report: rep, issueNumber: n, privateValues: pv })).replayed, true); assert.equal(store.events.length, before);
await reject(bridge.applyReport({ report: report(n).replace(ROLE, 'builder-other-role'), issueNumber: n }), 422, 'report_role_mismatch');
await reject(bridge.applyReport({ report: rep + '\ncontact@example.test', issueNumber: n }), 422, 'report_pii_detected');
assert.equal((await bridge.applyReport({ report: report(359) })).matched, false);
assert.ok(!JSON.stringify(store.events).includes('متن خصوصی مشتری'));
});
