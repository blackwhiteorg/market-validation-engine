import { createTaskAdapter, createMemoryStore, redactPublicText } from './task-adapter.mjs';
export const GATEWAY_URL = 'https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/agent-gateway';
export const CAPABILITY_SCOPES = Object.freeze(['site:read', 'content:write', 'preview:create', 'task:progress']);
export const MAX_REPORT_BYTES = 45 * 1024;
export const MAX_CHECKPOINT_BYTES = 16 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KEY = /^builder-[a-z0-9-]{3,60}$/;
const ROLE = /^builder-[a-z0-9-]{2,48}$/;
const REF = /^site_[a-z0-9]{16}$/;
const TICKET = /^[0-9a-f]{64}$/i;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const PHONE = /(?:\+98|0098|0)9\d{9}\b|\+\d{10,15}\b/;
const SECRETS = [
/\b(?:ghp_|gho_|github_pat_|xox[baprs]-|sk-[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})/,
/\b(?:token|secret|api[_-]?key|password|passwd|authorization)\s*[:=]\s*\S+/i,
/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
];
const SS = '<!-- AGENT_TASKS' + '_START -->';
const SE = '<!-- AGENT_TASKS' + '_END -->';
export class BridgeError extends Error {
constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}
const fail = (status, code) => { throw new BridgeError(status, code, code); };
const enc = new TextEncoder();
const bytes = (v) => enc.encode(v).byteLength;
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (v) => hex(await crypto.subtle.digest('SHA-256', enc.encode(v)));
const clone = (v) => JSON.parse(JSON.stringify(v));
export function readAgentRole(body) {
const ls = String(body ?? '').split(/\r?\n/), i = ls.findIndex((l) => /^#{1,6}\s*Agent role\s*$/i.test(l.trim()));
if (i < 0) return null;
for (let j = i + 1; j < ls.length; j++) {
let v = ls[j].trim();
if (!v) continue;
if (/^#{1,6}\s/.test(v)) return null;
v = v.replace(/^`|`$/g, '').trim();
return v.length && v.length <= 100 ? v : null;
}
return null;
}
const marker = (b, n) => String(b).match(new RegExp('<!--\\s*' + n + ':\\s*([^\\s>]+)\\s*-->'))?.[1] ?? null;
const heading = (b, n) => String(b).match(new RegExp('^#{1,6}\\s*' + n + '\\s*$\\n+([^\\n]+)', 'im'))?.[1]?.trim() ?? null;
export function parseTaskIssue(issue = {}) {
const title = String(issue.title ?? ''), body = String(issue.body ?? '');
if (!title.startsWith('[AGENT-TASK]')) fail(422, 'invalid_agent_task');
const role = readAgentRole(body);
if (!role) fail(422, 'agent_role_missing');
const titleBuilder = title.startsWith('[AGENT-TASK] [BUILDER]');
const declared = (heading(body, 'Project type') ?? body.match(/Project type:\s*(BUILDER|MARKET)\b/i)?.[1] ?? '').toUpperCase() || null;
const priority = body.match(/(?:^|\n)Priority:\s*(P[0-3])\s*(?:\n|$)/i)?.[1]?.toUpperCase() ?? null;
const task_key = marker(body, 'MVE_TASK_KEY') ?? heading(body, 'Task key')
?? body.match(/^Task key:\s*`?([a-z0-9-]+)`?\s*$/im)?.[1] ?? null;
const site_ref = marker(body, 'MVE_SITE_REF');
const correlation_id = body.match(/MVE_CORRELATION_ID:\s*([0-9a-f-]{36})/i)?.[1] ?? null;
const parent_issue = Number(body.match(/^#{1,6}\s*Parent issue\s*\n+#(\d+)/im)?.[1] ?? 0) || null;
const base = { title, role, task_key, correlation_id, parent_issue, priority };
if (!titleBuilder && declared !== 'BUILDER') return { ...base, project_type: 'MARKET', site_ref: null, customer_bound: false };
if (!titleBuilder) fail(422, 'builder_title_prefix_missing');
if (declared !== 'BUILDER') fail(422, 'builder_project_type_missing');
if (!ROLE.test(role)) fail(422, 'builder_role_invalid');
if (!task_key || !KEY.test(task_key)) fail(422, 'builder_task_key_invalid');
if (site_ref !== null && !REF.test(site_ref)) fail(422, 'invalid_site_ref');
return { ...base, project_type: 'BUILDER', site_ref, customer_bound: site_ref !== null };
}
export function findPublicLeaks(text, privateValues = []) {
const v = String(text ?? ''), out = [];
if (EMAIL.test(v)) out.push('email');
if (PHONE.test(v)) out.push('phone');
if (SECRETS.some((r) => r.test(v))) out.push('secret');
const low = v.toLowerCase();
for (const s of privateValues) {
const x = String(s ?? '').trim().toLowerCase();
if (x.length >= 4 && low.includes(x)) out.push('private_value');
}
return [...new Set(out)];
}
export function assertPublicSafe(text, privateValues = [], code = 'public_pii_detected') {
const leaks = findPublicLeaks(text, privateValues);
if (leaks.length) fail(422, code, 'public text contains: ' + leaks.join(', '));
return true;
}
export function validateReportHandoff(report) {
if (typeof report !== 'string' || !report.trim()) fail(400, 'empty_report');
if (bytes(report) > MAX_REPORT_BYTES) fail(413, 'report_too_large');
const line = report.split(/\r?\n/).map((l) => l.trim().replace(/^[-*]\s*/, '').replace(/\*\*/g, '')).find((l) => /^STATUS\s*:/i.test(l));
const status = line?.match(/^STATUS\s*:\s*(completed|partial|blocked)\b/i)?.[1]?.toLowerCase();
if (!status) fail(422, 'report_status_required');
if (report.split(SS).length !== 2 || report.split(SE).length !== 2) fail(422, 'agent_tasks_block_required');
const a = report.indexOf(SS) + SS.length, b = report.indexOf(SE, a);
if (b < a) fail(422, 'agent_tasks_block_malformed');
let payload;
try { payload = JSON.parse(report.slice(a, b).trim()); } catch { fail(422, 'agent_tasks_json_invalid'); }
if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.schema_version !== 3 || !Array.isArray(payload.tasks)) {
fail(422, 'agent_tasks_schema_invalid');
}
if (payload.tasks.length > 2) fail(422, 'too_many_follow_up_tasks');
if (status !== 'completed' && !payload.tasks.length) fail(422, 'follow_up_task_required');
return {
status,
task_issue_number: Number(report.match(/^TASK:\s*#?(\d+)\s*$/im)?.[1] ?? 0) || null,
agent_uid: report.match(/AGENT_UID:\s*([0-9a-f-]{36})/i)?.[1] ?? null,
agent_role: report.match(/AGENT_ROLE:\s*([a-z0-9._-]+)/i)?.[1] ?? null,
follow_ups: payload.tasks,
};
}
const P = (technical, text_fa) => ({ technical, text_fa });
export const PANEL_STATUS = Object.freeze({
queued: P('queued', 'ثبت شد'), claimed: P('claimed', 'در حال ساخت'), in_progress: P('in-progress', 'در حال ساخت'),
waiting: P('waiting', 'در انتظار'), ready_for_preview: P('ready-for-preview', 'آماده پیش‌نمایش'),
partial: P('partial', 'ناقص انجام شد'), blocked: P('blocked', 'متوقف شد'),
});
const REPORT_TO_PANEL = { completed: 'ready_for_preview', partial: 'partial', blocked: 'blocked' };
export function mapToPanelStatus(key) {
if (!PANEL_STATUS[key]) fail(422, 'unknown_panel_status');
return { ...PANEL_STATUS[key] };
}
export function createGatewayClient({ fetchImpl = globalThis.fetch, gatewayUrl = GATEWAY_URL, agentUid } = {}) {
if (typeof fetchImpl !== 'function') fail(500, 'internal_error');
if (!UUID.test(String(agentUid || ''))) fail(400, 'invalid_agent_uid');
let state = null;
async function post(payload, retries = 0) {
let last;
for (let i = 0; i <= retries; i++) {
try {
const res = await fetchImpl(gatewayUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
let data = null;
try { data = await res.json(); } catch { data = null; }
if (!res.ok || data?.ok !== true) {
const err = new BridgeError(res.status || 502, typeof data?.error === 'string' ? data.error : 'gateway_http_' + res.status, 'gateway rejected request');
if (res.status >= 500 && i < retries) { last = err; continue; }
throw err;
}
return data;
} catch (err) {
if (err instanceof BridgeError) throw err;
last = new BridgeError(503, 'gateway_unreachable', 'gateway request failed');
if (i >= retries) throw last;
}
}
throw last;
}
async function claim() {
const d = await post({ action: 'claim', agent_uid: agentUid }, 1);
if (d.status === 'no_task') { state = null; return { status: 'no_task', request: null }; }
const t = d.task || {};
if (d.status !== 'claimed' || !UUID.test(String(d.claim_id || '')) || !TICKET.test(String(d.ticket || '')) || !Number.isInteger(t.issue_number) || t.issue_number < 1) fail(502, 'invalid_gateway_claim');
state = { claim_id: d.claim_id, ticket: d.ticket, issue_number: t.issue_number, expires_at: d.expires_at };
return { status: 'claimed', claim_id: state.claim_id, issue_number: t.issue_number, expires_at: state.expires_at, task: { issue_number: t.issue_number, title: t.title ?? '', url: t.url ?? '', role: t.role ?? null, body: t.body ?? '', progress: t.progress ?? null } };
}
const active = () => state || fail(409, 'no_active_claim');
const send = (action, s, extra) => post({ action, agent_uid: agentUid, claim_id: s.claim_id, issue_number: s.issue_number, ticket: s.ticket, ...extra }, 1);
async function renew() {
const s = active(), d = await send('renew', s);
if (d.status !== 'renewed') fail(502, 'unexpected_gateway_status');
state.expires_at = d.expires_at;
return { status: 'renewed', expires_at: d.expires_at };
}
async function checkpoint(progress) {
if (!progress || typeof progress !== 'object' || Array.isArray(progress)) fail(400, 'invalid_checkpoint');
if (bytes(JSON.stringify(progress)) > MAX_CHECKPOINT_BYTES) fail(413, 'checkpoint_too_large');
const d = await send('checkpoint', active(), { progress });
if (d.status !== 'checkpoint_saved') fail(502, 'unexpected_gateway_status');
return { status: 'checkpoint_saved' };
}
async function submit(report) {
const d = await send('submit', active(), { report: (validateReportHandoff(report), report) });
if (d.status !== 'submitted') fail(502, 'unexpected_gateway_status');
state = null;
return { status: 'submitted' };
}
return { claim, renew, checkpoint, submit, get active() { return state ? { claim_id: state.claim_id, issue_number: state.issue_number, expires_at: state.expires_at } : null; } };
}
export function createBridgeStore() {
const base = createMemoryStore(), caps = new Map();
return Object.assign(base, {
capabilities: caps,
async saveCapability(r) { caps.set(r.token_hash, clone(r)); },
async getCapability(h) { return caps.has(h) ? clone(caps.get(h)) : null; },
async updateCapability(h, patch) { if (!caps.has(h)) return null; caps.set(h, { ...caps.get(h), ...clone(patch) }); return clone(caps.get(h)); },
async revokeCapabilitiesByTask(taskId, revoked_at) {
  let n = 0;
  for (const [h, r] of caps) if (r.task_id === taskId && !r.revoked_at) { caps.set(h, { ...r, revoked_at }); n++; }
  return n;
},
});
}
const newToken = () => { const b = new Uint8Array(32); crypto.getRandomValues(b); return 'cap_' + hex(b); };
export function createCapabilityAuthority({ store, now = () => new Date(), ttlMs = 1200000, maxRequests = 60, makeToken = newToken } = {}) {
if (!store || typeof store.saveCapability !== 'function') fail(500, 'internal_error');
async function issueCapability({ site_ref, task_id, task_key, scopes, ttl_ms } = {}) {
if (!REF.test(String(site_ref || '')) || !KEY.test(String(task_key || '')) || typeof task_id !== 'string' || task_id.length < 8 || task_id.length > 128) fail(422, 'validation_failed');
const clean = Array.isArray(scopes) ? [...new Set(scopes)] : [];
if (!clean.length || clean.some((s) => !CAPABILITY_SCOPES.includes(s))) fail(422, 'validation_failed');
const token = makeToken(), token_hash = await sha256(token), issued = now();
const ttl = Number.isInteger(ttl_ms) && ttl_ms > 0 && ttl_ms <= ttlMs ? ttl_ms : ttlMs;
const rec = { token_hash, site_ref, task_id, task_key, scopes: clean, issued_at: issued.toISOString(), expires_at: new Date(issued.getTime() + ttl).toISOString(), revoked_at: null, requests: 0 };
await store.saveCapability(rec);
return { token, token_type: 'task_capability', expires_at: rec.expires_at, scopes: clean, task_id, site_ref };
}
async function verifyCapability(token, { site_ref, task_id, scope } = {}) {
if (typeof token !== 'string' || !/^cap_[0-9a-f]{64}$/.test(token)) fail(401, 'invalid_capability');
const hash = await sha256(token), rec = await store.getCapability(hash);
if (!rec) fail(401, 'invalid_capability');
if (rec.revoked_at) fail(401, 'capability_revoked');
if (now().getTime() >= Date.parse(rec.expires_at)) fail(401, 'capability_expired');
if (rec.site_ref !== site_ref || rec.task_id !== task_id) fail(404, 'not_found');
if (scope && !rec.scopes.includes(scope)) fail(403, 'insufficient_scope');
if (rec.requests >= maxRequests) fail(429, 'rate_limited');
await store.updateCapability(hash, { requests: rec.requests + 1 });
return { site_ref, task_id, task_key: rec.task_key, scopes: [...rec.scopes] };
}
async function revokeCapability(token) {
const hash = await sha256(String(token)), rec = await store.getCapability(hash);
if (!rec) return false;
if (!rec.revoked_at) await store.updateCapability(hash, { revoked_at: now().toISOString() });
return true;
}
const revokeForTask = async (id) => (typeof store.revokeCapabilitiesByTask === 'function' ? store.revokeCapabilitiesByTask(id, now().toISOString()) : 0);
return { issueCapability, verifyCapability, revokeCapability, revokeForTask };
}
export function createGatewayBridge({ store, authorize, publishIssue, gateway, capabilities, now = () => new Date() } = {}) {
if (!store) fail(500, 'internal_error');
const adapter = createTaskAdapter({ store, authorize, now, publishIssue: async (issue) => {
const p = parseTaskIssue(issue);
if (p.project_type !== 'BUILDER' || !p.customer_bound) fail(422, 'builder_issue_invalid');
assertPublicSafe(issue.title + '\n' + issue.body, [], 'builder_issue_invalid');
return publishIssue(issue);
} });
const caps = capabilities || createCapabilityAuthority({ store, now });
const save = async (t) => { if (typeof store.saveTask === 'function') await store.saveTask(t); };
const emit = async (t, event_type, payload_redacted) => { if (typeof store.appendEvent === 'function') await store.appendEvent({ site_id: t.site_id ?? null, task_id: t.id || null, event_type, actor_type: 'system', payload_redacted, created_at: now().toISOString() }); };
const byIssue = async (n) => {
n = Number(n);
if (typeof store.findTaskByIssue === 'function') return store.findTaskByIssue(n);
for (const t of store.tasks?.values?.() ?? []) if (t.issue_number === n) return clone(t);
return null;
};
const registerTask = (input = {}) => adapter.createTask(input);
async function onClaim(claim) {
const t = claim?.task ?? claim, issue_number = Number(t?.issue_number ?? t?.number);
const parsed = parseTaskIssue({ title: t?.title, body: t?.body });
if (t?.role && t.role !== parsed.role) fail(422, 'builder_role_invalid');
if (parsed.project_type !== 'BUILDER' || !parsed.customer_bound) return { matched: false, project_type: parsed.project_type, parsed };
const task = await byIssue(issue_number);
if (!task) return { matched: false, project_type: 'BUILDER', parsed };
if (task.site_ref !== parsed.site_ref || task.task_key !== parsed.task_key || task.role !== parsed.role) fail(404, 'not_found');
const panel = mapToPanelStatus('claimed');
const updated = { ...task, status: panel.technical, panel_status: panel.text_fa, claimed_at: now().toISOString(), claim_expires_at: claim?.expires_at ?? task.claim_expires_at ?? null };
await save(updated);
if (task.status !== 'claimed') await emit(updated, 'task_claimed', { status: panel.technical, issue_number, task_key: updated.task_key, expires_at: updated.claim_expires_at });
return { matched: true, project_type: 'BUILDER', task: updated, panel, parsed, issue_number, expires_at: updated.claim_expires_at };
}
async function onProgress(issue, progress) {
const n = Number(typeof issue === 'object' && issue ? issue.issue_number : issue), task = await byIssue(n);
if (!task) return { matched: false };
if (progress != null) {
  if (typeof progress !== 'object' || Array.isArray(progress)) fail(400, 'invalid_progress');
  if (bytes(JSON.stringify(progress)) > MAX_CHECKPOINT_BYTES) fail(413, 'progress_too_large');
}
const panel = mapToPanelStatus('in_progress'), updated = { ...task, status: panel.technical, panel_status: panel.text_fa, updated_at: now().toISOString() };
await save(updated);
await emit(updated, 'task_progress', { status: panel.technical, issue_number: n, task_key: updated.task_key });
return { matched: true, task: updated, panel };
}
async function applyReport({ report, issueNumber = null, privateValues = [] } = {}) {
const parsed = validateReportHandoff(report);
assertPublicSafe(report, privateValues, 'report_pii_detected');
const hash = await sha256(report);
if (parsed.task_issue_number && issueNumber && parsed.task_issue_number !== Number(issueNumber)) fail(422, 'report_task_mismatch');
const n = parsed.task_issue_number ?? issueNumber, task = n ? await byIssue(n) : null;
const panel = mapToPanelStatus(REPORT_TO_PANEL[parsed.status]);
const follow_ups = parsed.follow_ups.map((i) => ({ task_key: String(i?.task_key ?? ''), title: redactPublicText(String(i?.title ?? ''), 160) }));
const summary = { status: parsed.status, panel_status: panel.text_fa, technical_status: panel.technical, issue_number: n, report_sha256: hash, follow_ups };
if (!task) return { matched: false, panel, summary };
if (parsed.agent_role && parsed.agent_role !== task.role) fail(422, 'report_role_mismatch');
if (task.report_sha256 === hash && task.status === panel.technical) return { matched: true, replayed: true, task, panel, summary };
const updated = { ...task, status: panel.technical, panel_status: panel.text_fa, report_sha256: hash, reported_at: now().toISOString(), report_follow_ups: parsed.follow_ups.length };
await save(updated);
await emit(updated, 'task_reported', { status: parsed.status, panel_status: panel.technical, issue_number: n, task_key: updated.task_key, report_sha256: hash, follow_up_count: parsed.follow_ups.length });
await caps.revokeForTask(updated.id);
return { matched: true, replayed: false, task: updated, panel, summary };
}
return { registerTask, onClaim, onProgress, applyReport, capabilities: caps, gateway };
}
