import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// website-builder-api Edge Function (#684): Supabase Auth JWT only, anon/publishable key only.
const KEY = (() => {
  const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (raw) { try { const p = JSON.parse(raw); if (typeof p.default === "string") return p.default; } catch { /* ignore */ } }
  return Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
})();
const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const TYPES = new Set(["corporate", "catalog", "shop"]);
const LEAD_STATUSES = new Set(["new", "contacted", "qualified", "closed"]);
const SITE_STATUSES = new Set(["draft", "active", "archived"]);
const IMMUTABLE_SITE_FIELDS = ["id", "owner_id", "public_slug"];
const MAX_BODY = 65536;

function keyHeaders(token?: string): Record<string, string> {
  const h: Record<string, string> = { apikey: KEY, "Content-Type": "application/json", Accept: "application/json" };
  if (token) h.Authorization = "Bearer " + token;
  else if (!KEY.startsWith("sb_publishable_")) h.Authorization = "Bearer " + KEY;
  return h;
}
function cors(req: Request): Record<string, string> {
  const allowed = (Deno.env.get("WEBSITE_BUILDER_ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get("origin") ?? "";
  const pick = allowed.includes("*") ? "*" : (allowed.includes(origin) ? origin : allowed[0] ?? "null");
  return {
    "Access-Control-Allow-Origin": pick,
    "Access-Control-Allow-Headers": "authorization, content-type, idempotency-key, apikey",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  };
}
function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: cors(req) });
}
function err(req: Request, status: number, code: string, message: string, fields?: Record<string, string>): Response {
  return json(req, status, { ok: false, error: { code, message, ...(fields ? { fields } : {}) } });
}
async function rest(path: string, init: RequestInit = {}, token?: string, prefer?: string): Promise<{ status: number; data: any; total?: number | null }> {
  const headers: Record<string, string> = { ...keyHeaders(token), ...(init.headers as Record<string, string> | undefined) };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(SUPABASE_URL + "/rest/v1/" + path, { ...init, headers });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  const range = res.headers.get("content-range") ?? "";
  const totalRaw = range.includes("/") ? range.slice(range.indexOf("/") + 1).trim() : "";
  const total = /^\d+$/.test(totalRaw) ? Number(totalRaw) : null;
  return { status: res.status, data, total };
}
function bearer(req: Request): string {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  return m ? m[1].trim() : "";
}
async function authUser(token: string): Promise<{ id: string; email?: string } | null> {
  if (!token || token.length > 4096) return null;
  try {
    const res = await fetch(SUPABASE_URL + "/auth/v1/user", { headers: keyHeaders(token) });
    if (!res.ok) return null;
    const user = await res.json();
    return user && typeof user.id === "string" && UUID_RE.test(user.id)
      ? { id: user.id, email: typeof user.email === "string" ? user.email : undefined } : null;
  } catch { return null; }
}
async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return null;
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch { return null; }
}
function clean(v: unknown, max: number, required = false): string | null {
  if (typeof v !== "string") return required ? null : "";
  const s = v.trim().replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max);
  return required && !s ? null : s;
}
function randomRef(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function slugFor(): string { return "site-" + randomRef("").slice(0, 10); }
function pickSite(s: any) {
  return { id: s.id, name: s.name, site_type: s.site_type, public_slug: s.public_slug, status: s.status, created_at: s.created_at, updated_at: s.updated_at };
}
function mapSettings(row: any) {
  return { site_id: row.site_id, settings_json: row.settings ?? {}, version: row.version, updated_at: row.updated_at ?? null };
}
function settingsFallback(site: { id: string }) {
  return { site_id: site.id, settings_json: {}, version: 1, updated_at: null };
}
function mapCreateSiteError(req: Request, r: { status: number; data: any }): Response {
  const msg = typeof r.data?.message === "string" ? r.data.message : "";
  if (msg === "unauthenticated") return err(req, 401, "unauthenticated", "authentication required");
  if (msg.startsWith("validation_failed:")) {
    const field = msg.slice("validation_failed:".length).trim() || "site";
    return err(req, 422, "validation_failed", "invalid site", { [field]: "invalid" });
  }
  return err(req, 500, "internal_error", "create failed");
}
function mapRpcError(req: Request, data: any): Response {
  const msg = typeof data?.message === "string" ? data.message : "";
  if (msg.includes("site_not_found")) return err(req, 404, "not_found", "not found");
  if (msg.startsWith("validation_failed")) return err(req, 422, "validation_failed", "invalid input");
  return err(req, 500, "internal_error", "request failed");
}
async function rpc(name: string, body: Record<string, unknown>): Promise<{ status: number; data: any }> {
  return rest("rpc/" + name, { method: "POST", body: JSON.stringify(body) });
}

// --- Panel request -> GitHub Issue -> agent task bridge ---------------------
// Contract: docs/website-builder-gateway-bridge-contract.md and
// docs/website-builder-agent-site-contract.md. The private customer text stays in
// agent_tasks; the public Issue carries only site_ref, task_key, task_type and a
// rewritten summary. Disabled when WEBSITE_BUILDER_GITHUB_TOKEN is unset.
const GITHUB_API = "https://api.github.com";
const DEFAULT_AGENT_REPO = "blackwhiteorg/market-validation-engine";
const SITE_REF_RE = /^site_[a-z0-9]{16}$/;
const TASK_KEY_RE = /^builder-[a-z0-9-]{3,60}$/;
const ISSUE_TITLE_PREFIX = "[AGENT-TASK] [BUILDER] ";
const BUILDER_PARENT_ISSUE = 682;
const ISSUE_LABELS = ["status:ready", "project:builder"];
const AGENT_ROLE: Record<string, string> = {
  site_change: "builder-site-change-engineer",
  content: "builder-content-editor",
  publish_request: "builder-release-engineer",
};
const TASK_KEY_SLUG: Record<string, string> = {
  site_change: "site-change", content: "content", publish_request: "publish",
};
const PII_EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const PII_PHONE = /(?:\+98|0098|0)9\d{9}\b/;
const PII_SECRET = /\b(?:gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|sk-[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._~+/=-]{12,})/i;
const ISSUE_STATUS_MAP: Record<string, string> = {
  new: "queued", ready: "queued", queued: "queued", waiting: "waiting",
  claimed: "claimed", "in-progress": "in_progress", in_progress: "in_progress",
  review: "awaiting_review", "awaiting-review": "awaiting_review", unverified: "awaiting_review",
  "ready-for-preview": "ready-for-preview", partial: "partial", blocked: "blocked",
  failed: "failed", published: "published", cancelled: "done", done: "done",
};
const TASK_SEL_BASE = "id,site_id,task_type,status,created_at,updated_at";
const TASK_SEL_FULL = TASK_SEL_BASE + ",site_ref,task_key,role,issue_number,issue_url";

function agentGithubToken(): string {
  return (Deno.env.get("WEBSITE_BUILDER_GITHUB_TOKEN") ?? "").trim();
}
function agentRepo(): string {
  return (Deno.env.get("WEBSITE_BUILDER_GITHUB_REPO") ?? DEFAULT_AGENT_REPO).trim() || DEFAULT_AGENT_REPO;
}
function publicLeak(text: string): boolean {
  return PII_EMAIL.test(text) || PII_PHONE.test(text) || PII_SECRET.test(text);
}
async function githubCall(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const token = agentGithubToken();
  if (!token) return { status: 503, data: null };
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    Authorization: "Bearer " + token,
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "website-builder-api",
  };
  try {
    const res = await fetch(GITHUB_API + "/repos/" + agentRepo() + path, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { status: res.status, data };
  } catch { return { status: 502, data: null }; }
}
// Deterministic, non-reversible site reference. Matches public.wb_site_ref_for()
// in migration 20261220140000, so the value survives before that migration lands.
async function siteRefFor(site: any): Promise<string> {
  const stored = typeof site?.site_ref === "string" && SITE_REF_RE.test(site.site_ref) ? site.site_ref : null;
  if (stored) return stored;
  return "site_" + (await sha256Hex("site_ref:" + site.id)).slice(0, 16);
}
function issueBodyFor(input: { siteRef: string; taskKey: string; role: string; taskType: string; correlationId: string }): string {
  const label = input.taskType.replace(/_/g, " ");
  return [
    "## Agent role",
    input.role,
    "",
    "## Project type",
    "BUILDER",
    "",
    "## Task key",
    input.taskKey,
    "",
    "## Parent issue",
    "#" + BUILDER_PARENT_ISSUE,
    "",
    "## Site reference",
    "MVE_SITE_REF: " + input.siteRef,
    "",
    "## Depends on Task Keys",
    "- —",
    "",
    "## Objective",
    "Project type: BUILDER. Panel request of type " + label + " for " + input.siteRef + ".",
    "The customer text stays in the product API and is available to the assigned agent through the product API, not here.",
    "",
    "## Scope",
    "- Work only on files of " + input.siteRef + " (sites/" + input.siteRef + "/).",
    "",
    "## Deliverables",
    "- A preview release of " + input.siteRef + " that covers the request.",
    "",
    "## Acceptance criteria",
    "- The requested change is visible in the preview for the site owner.",
    "- No other site changes.",
    "",
    "## Constraints",
    "- Never publish: the site owner publishes from the panel.",
    "- Keep customer data, tokens and private text out of Issues, PRs and reports.",
    "",
    "MVE_CORRELATION_ID: " + input.correlationId,
    "<!-- MVE_TASK_KEY: " + input.taskKey + " -->",
    "<!-- MVE_SITE_REF: " + input.siteRef + " -->",
    "",
  ].join("\n");
}
async function createAgentIssue(input: { siteRef: string; taskKey: string; role: string; taskType: string; correlationId: string }): Promise<{ number: number; url: string | null } | null> {
  const title = ISSUE_TITLE_PREFIX + input.taskType.replace(/_/g, " ") + " — " + input.siteRef;
  const body = issueBodyFor(input);
  // Defense in depth: never open a public Issue that contains PII or a secret.
  if (publicLeak(title) || publicLeak(body)) return null;
  const r = await githubCall("POST", "/issues", { title, body, labels: ISSUE_LABELS });
  const number = Number(r?.data?.number);
  if (r.status >= 300 || !Number.isInteger(number) || number < 1) return null;
  return { number, url: typeof r.data.html_url === "string" ? r.data.html_url : null };
}
function statusFromIssue(issue: any): string | null {
  const labels = Array.isArray(issue?.labels)
    ? issue.labels.map((item: any) => (typeof item === "string" ? item : item?.name)).filter((x: any) => typeof x === "string")
    : [];
  const raw = labels.find((item: string) => item.startsWith("status:"))?.slice(7) ?? "";
  const mapped = ISSUE_STATUS_MAP[raw.toLowerCase()] ?? null;
  if (mapped) return mapped;
  return String(issue?.state ?? "").toLowerCase() === "closed" ? "done" : null;
}
// Only link a task to an Issue when the bridge columns from migration
// 20261220140000 exist; otherwise keep the previous queued-only behaviour.
async function agentTaskSchemaReady(taskId: string, token: string): Promise<boolean> {
  const r = await rest(`agent_tasks?id=eq.${encodeURIComponent(taskId)}&select=issue_number&limit=1`, {}, token);
  return r.status < 300 && Array.isArray(r.data);
}
// Pull the agent-reported status back from the public Issue labels. Idempotent:
// one task_events row per real status change, none on replay.
async function syncTaskFromIssue(siteId: string, task: any, token: string): Promise<any> {
  if (!agentGithubToken()) return task;
  const issueNumber = Number(task?.issue_number);
  if (!Number.isInteger(issueNumber) || issueNumber < 1) return task;
  const issue = await githubCall("GET", "/issues/" + issueNumber);
  if (issue.status !== 200 || !issue.data) return task;
  const next = statusFromIssue(issue.data);
  if (!next || next === task.status) return task;
  const pr = await rest(`agent_tasks?id=eq.${encodeURIComponent(task.id)}&site_id=eq.${encodeURIComponent(siteId)}`, {
    method: "PATCH", body: JSON.stringify({ status: next }),
  }, token, "return=representation");
  if (pr.status >= 300) return task;
  await rest("task_events", {
    method: "POST",
    body: JSON.stringify({ site_id: siteId, task_id: task.id, event_type: "task.status_changed", actor_type: "agent", payload_redacted: { from_status: task.status, to_status: next, issue_number: issueNumber } }),
  }, token);
  return { ...task, status: next };
}


const IDEM_TTL_MS = 24 * 60 * 60 * 1000;
const PREVIEW_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const PREVIEW_TTL_DEFAULT = 48 * 3600;
const PREVIEW_TTL_MAX = 7 * 24 * 3600;
const PREVIEW_URL_BASE = "https://sites.chabooksaz.ir/p/";
const PREVIEW_READY_STATUSES = new Set(["preview_ready", "needs_review", "approved", "preview", "published"]);
const PAGE_LIMIT_DEFAULT = 20;
const PAGE_LIMIT_MAX = 50;
const CURSOR_TS_RE = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/;
function cursorOf(row: any): string {
  const raw = JSON.stringify([row.created_at, row.id]);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeCursor(value: string): { ts: string; id: string } | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const parsed = JSON.parse(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [ts, id] = parsed;
    if (typeof ts !== "string" || !CURSOR_TS_RE.test(ts) || typeof id !== "string" || !UUID_RE.test(id)) return null;
    return { ts, id };
  } catch { return null; }
}
function hexOf(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(value: string): Promise<string> {
  return hexOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
function randomToken(): string {
  return hexOf(crypto.getRandomValues(new Uint8Array(32)).buffer);
}
function idemKeyOf(req: Request): string | null {
  const key = req.headers.get("idempotency-key");
  if (typeof key !== "string" || key.length < 8 || key.length > 128) return null;
  return key;
}
function missingRelation(r: { status: number; data: any }): boolean {
  const code = r.data && typeof r.data === "object" ? r.data.code : null;
  return code === "42P01" || code === "PGRST205" || r.status === 404;
}
async function idemRead(scope: string, key: string, token: string): Promise<{ state: "found" | "none" | "absent_table" | "error"; row?: any }> {
  const r = await rest(`idempotency_keys?scope=eq.${encodeURIComponent(scope)}&key=eq.${encodeURIComponent(key)}&select=scope,key,site_id,request_hash,response_json,created_at&limit=1`, {}, token);
  if (r.status >= 300 || !Array.isArray(r.data)) return missingRelation(r) ? { state: "absent_table" } : { state: "error" };
  const row = r.data[0] ?? null;
  if (!row || typeof row !== "object") return { state: "none" };
  const created = typeof row.created_at === "string" ? Date.parse(row.created_at) : NaN;
  if (Number.isFinite(created) && Date.now() - created > IDEM_TTL_MS) {
    await rest(`idempotency_keys?scope=eq.${encodeURIComponent(scope)}&key=eq.${encodeURIComponent(key)}`, { method: "DELETE" }, token);
    return { state: "none" };
  }
  return { state: "found", row };
}
function idemReplay(req: Request, row: any, hash: string): Response {
  if (row.request_hash !== hash) return err(req, 409, "idempotency_conflict", "idempotency key reused with a different body");
  let stored = row.response_json;
  if (typeof stored === "string") { try { stored = JSON.parse(stored); } catch { stored = null; } }
  if (stored && Number.isInteger(stored.status) && stored.body && typeof stored.body === "object") return json(req, stored.status, stored.body);
  return err(req, 500, "internal_error", "idempotency state invalid");
}
async function idemStore(scope: string, key: string, siteId: string | null, hash: string, status: number, body: unknown, token: string): Promise<{ stored: boolean; row?: any; absent?: boolean }> {
  const r = await rest("idempotency_keys", {
    method: "POST",
    body: JSON.stringify({ scope, key, site_id: siteId, request_hash: hash, response_json: { status, body }, created_at: new Date().toISOString() }),
  }, token, "return=representation");
  if (r.status < 300) return { stored: true };
  if (r.status === 409) {
    const again = await idemRead(scope, key, token);
    if (again.state === "found") return { stored: false, row: again.row };
  }
  return { stored: false, absent: missingRelation(r) };
}

async function handleOrder(req: Request, slug: string): Promise<Response> {
  if (!SLUG_RE.test(slug)) return err(req, 404, "not_found", "not found");
  const body = await readJson(req);
  if (!body) return err(req, 400, "invalid_request", "invalid body");
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length || items.length > 50) return err(req, 422, "validation_failed", "items required", { items: "items required" });
  const rows: Array<Record<string, unknown>> = [];
  for (const raw of items) {
    const it = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const title = clean(it.title, 200, true);
    const quantity = Number(it.quantity);
    const unit = Number(it.unit_price);
    const pid = it.product_id === undefined || it.product_id === null ? null : String(it.product_id);
    if (!title || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000 || !Number.isFinite(unit) || unit < 0 || unit > 1000000000) {
      return err(req, 422, "validation_failed", "invalid item", { items: "invalid item" });
    }
    if (pid !== null && !UUID_RE.test(pid)) return err(req, 422, "validation_failed", "invalid product", { items: "invalid product" });
    rows.push({ title, quantity, unit_price: Math.round(unit * 100) / 100, product_id: pid });
  }
  const idemRaw = (req.headers.get("idempotency-key") ?? "").trim();
  const idem = idemRaw.length >= 8 && idemRaw.length <= 128 ? idemRaw : null;
  const r = await rpc("wb_create_public_order", {
    p_public_slug: slug, p_items: rows,
    p_customer_name: clean(body.customer_name, 120) || null,
    p_customer_contact: clean(body.customer_contact, 200) || null,
    p_note: clean(body.note, 1000) || null,
    p_idempotency_key: idem,
  });
  if (r.status >= 300 || !r.data || typeof r.data.id !== "string") return mapRpcError(req, r.data);
  const o = r.data;
  const order = { id: o.id, public_ref: o.public_ref, status: o.status, total_amount: Number(o.total_amount), currency: o.currency };
  return json(req, o.idempotent_replay ? 200 : 201, { ok: true, order });
}

async function handleLead(req: Request, slug: string): Promise<Response> {
  if (!SLUG_RE.test(slug)) return err(req, 404, "not_found", "not found");
  const body = await readJson(req);
  if (!body) return err(req, 400, "invalid_request", "invalid body");
  const rawContact = typeof body.contact === "string" ? body.contact.trim() : "";
  const rawMessage = typeof body.message === "string" ? body.message.trim() : "";
  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  const contactErr = !rawContact ? "required" : rawContact.length > 200 ? "too_long" : "";
  const messageErr = !rawMessage ? "required" : rawMessage.length > 4000 ? "too_long" : "";
  const nameErr = rawName.length > 120 ? "too_long" : "";
  if (contactErr || messageErr || nameErr) {
    return err(req, 422, "validation_failed", "invalid lead", {
      contact: contactErr, message: messageErr, ...(nameErr ? { name: nameErr } : {}),
    });
  }
  const contact = clean(body.contact, 200, true);
  const message = clean(body.message, 4000, true);
  const name = clean(body.name, 120) || null;
  const r = await rpc("wb_create_public_lead", { p_public_slug: slug, p_contact: contact, p_name: name, p_message: message });
  if (r.status >= 300 || !r.data || typeof r.data.id !== "string") return mapRpcError(req, r.data);
  return json(req, 201, { ok: true, lead: { id: r.data.id, status: r.data.status, created_at: r.data.created_at } });
}

async function handleSitePatch(req: Request, siteId: string, token: string): Promise<Response> {
  const body = await readJson(req);
  if (!body) return err(req, 422, "validation_failed", "invalid body");
  const forbidden: Record<string, string> = {};
  for (const k of IMMUTABLE_SITE_FIELDS) if (Object.prototype.hasOwnProperty.call(body, k)) forbidden[k] = "immutable";
  if (Object.keys(forbidden).length) return err(req, 422, "validation_failed", "immutable fields", forbidden);
  const hasName = Object.prototype.hasOwnProperty.call(body, "name");
  const hasStatus = Object.prototype.hasOwnProperty.call(body, "status");
  if (!hasName && !hasStatus) return err(req, 422, "validation_failed", "nothing to update");
  const patch: Record<string, string> = {};
  const fields: Record<string, string> = {};
  if (hasName) {
    const rawName = typeof body.name === "string" ? body.name.trim() : "";
    if (!rawName) fields.name = "required";
    else if (rawName.length > 80) fields.name = "too_long";
    else patch.name = clean(body.name, 80, true) ?? "";
  }
  if (hasStatus) {
    const status = typeof body.status === "string" ? body.status : "";
    if (!SITE_STATUSES.has(status)) fields.status = "invalid";
    else patch.status = status;
  }
  if (Object.keys(fields).length) return err(req, 422, "validation_failed", "invalid site", fields);
  const r = await rest(`sites?id=eq.${encodeURIComponent(siteId)}&deleted_at=is.null`, {
    method: "PATCH", body: JSON.stringify(patch),
  }, token, "return=representation");
  if (r.status >= 300) return err(req, 500, "internal_error", "update failed");
  const row = Array.isArray(r.data) ? r.data[0] : null;
  if (!row) return err(req, 404, "not_found", "not found");
  return json(req, 200, { ok: true, site: pickSite(row) });
}

async function memberRole(siteId: string, userId: string, token: string): Promise<string | null> {
  const r = await rest(`site_members?site_id=eq.${encodeURIComponent(siteId)}&user_id=eq.${encodeURIComponent(userId)}&status=eq.active&select=role&limit=1`, {}, token);
  if (r.status !== 200 || !Array.isArray(r.data) || r.data.length !== 1) return null;
  const role = r.data[0]?.role;
  return typeof role === "string" ? role : null;
}

// --- Agent task capability endpoints (#902) --------------------------------
// Contract: docs/website-builder-agent-site-contract.md. The Edge function
// holds no service key; capability issue/verify and private task storage are
// delegated to public.wb_agent_* RPCs through the anon key and never return
// raw customer text to any public surface.
const AGENT_CAP_RE = /^[0-9a-f]{64}$/;
const AGENT_SCOPES = new Set(["site:read", "task:progress", "content:write", "preview:create"]);
const AGENT_CAP_TTL_DEFAULT = 1200;
const AGENT_CAP_TTL_MAX = 1200;
const AGENT_PROGRESS = new Set(["in_progress", "ready-for-preview", "needs-customer", "partial", "blocked"]);
const AGENT_PAGE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const AGENT_CONTENT_MAX_BYTES = 65536;
const AGENT_PREVIEW_TTL_DEFAULT = 3600;
const AGENT_PREVIEW_TTL_MAX = 7 * 24 * 3600;
const AGENT_RPC_ERRORS: Record<string, [number, string]> = {
  unauthenticated: [401, "unauthenticated"],
  invalid_capability: [401, "invalid_capability"],
  token_expired: [401, "token_expired"],
  token_revoked: [401, "token_revoked"],
  forbidden: [403, "forbidden"],
  insufficient_scope: [403, "insufficient_scope"],
  not_found: [404, "not_found"],
  idempotency_conflict: [409, "idempotency_conflict"],
  validation_failed: [422, "validation_failed"],
};
function agentRpcError(req: Request, r: { status: number; data: any }): Response {
  const raw = typeof r.data?.message === "string" ? r.data.message : "";
  const pgCode = typeof r.data?.code === "string" ? r.data.code : "";
  if (pgCode === "PGRST202" || r.status === 404) return err(req, 503, "agent_api_unavailable", "agent task service unavailable");
  const key = raw.split(":")[0].trim().toLowerCase();
  const mapped = AGENT_RPC_ERRORS[key];
  if (mapped) return err(req, mapped[0], mapped[1], mapped[1].replace(/_/g, " "));
  return err(req, 500, "internal_error", "request failed");
}
function agentCapability(req: Request): string | null {
  const raw = bearer(req).toLowerCase();
  return AGENT_CAP_RE.test(raw) ? raw : null;
}
async function handleAgentTask(req: Request, method: string, siteRef: string, taskKey: string, action: string): Promise<Response> {
  if (!SITE_REF_RE.test(siteRef) || !TASK_KEY_RE.test(taskKey)) return err(req, 404, "not_found", "not found");
  const capability = agentCapability(req);
  if (!capability) return err(req, 401, "invalid_capability", "invalid capability");
  const base = { p_token_hash: await sha256Hex(capability), p_site_ref: siteRef, p_task_key: taskKey };
  if (method === "GET" && action === "request") {
    const r = await rpc("wb_agent_task_read", base);
    if (r.status >= 300) return agentRpcError(req, r);
    return json(req, 200, { ok: true, data: r.data ?? null });
  }
  if (method !== "POST") return err(req, 404, "not_found", "not found");
  if (action === "progress") {
    const key = idemKeyOf(req);
    if (!key) return err(req, 400, "invalid_request", "Idempotency-Key required");
    const body = await readJson(req);
    if (!body) return err(req, 400, "invalid_request", "invalid body");
    const status = typeof body.status === "string" ? body.status : "";
    if (!AGENT_PROGRESS.has(status)) return err(req, 422, "validation_failed", "invalid status", { status: "invalid" });
    const note = clean(body.note, 2000) || null;
    const r = await rpc("wb_agent_task_progress", { ...base, p_status: status, p_note: note, p_idempotency_key: key });
    if (r.status >= 300) return agentRpcError(req, r);
    return json(req, 200, { ok: true, progress: r.data ?? null });
  }
  if (action === "content") {
    const key = idemKeyOf(req);
    if (!key) return err(req, 400, "invalid_request", "Idempotency-Key required");
    const body = await readJson(req);
    if (!body) return err(req, 400, "invalid_request", "invalid body");
    const rawPages = body.pages;
    if (!Array.isArray(rawPages) || rawPages.length < 1 || rawPages.length > 20) {
      return err(req, 422, "validation_failed", "invalid pages", { pages: "1..20" });
    }
    const pages: Array<Record<string, unknown>> = [];
    for (const raw of rawPages) {
      const p = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
      const slug = typeof p?.slug === "string" ? p.slug.trim() : "";
      const title = typeof p?.title === "string" ? p.title.trim() : "";
      const cj = p?.content_json;
      if (!p || !AGENT_PAGE_SLUG_RE.test(slug) || !title || title.length > 200 || new TextEncoder().encode(title).length > 600) {
        return err(req, 422, "validation_failed", "invalid page", { pages: "invalid" });
      }
      if (!cj || typeof cj !== "object" || Array.isArray(cj)) return err(req, 422, "validation_failed", "invalid page", { pages: "invalid" });
      if (new TextEncoder().encode(JSON.stringify(cj)).length > AGENT_CONTENT_MAX_BYTES) {
        return err(req, 422, "validation_failed", "page content too large", { pages: "too_large" });
      }
      pages.push({ slug, title, content_json: cj });
    }
    const r = await rpc("wb_agent_task_write_content", { ...base, p_pages: pages, p_idempotency_key: key });
    if (r.status >= 300) return agentRpcError(req, r);
    return json(req, 200, { ok: true, content: r.data ?? null });
  }
  if (action === "preview") {
    const key = idemKeyOf(req);
    if (!key) return err(req, 400, "invalid_request", "Idempotency-Key required");
    const body = await readJson(req);
    if (!body) return err(req, 400, "invalid_request", "invalid body");
    let ttl = AGENT_PREVIEW_TTL_DEFAULT;
    if (body.ttl_seconds !== undefined) {
      const v = body.ttl_seconds;
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 60 || v > AGENT_PREVIEW_TTL_MAX) {
        return err(req, 422, "validation_failed", "invalid ttl_seconds", { ttl_seconds: "invalid" });
      }
      ttl = v;
    }
    const r = await rpc("wb_agent_task_create_preview", { ...base, p_ttl_seconds: ttl, p_idempotency_key: key });
    if (r.status >= 300) return agentRpcError(req, r);
    const data = r.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data : {};
    return json(req, 201, { ok: true, preview: { ...data, preview_ready: true, noindex: true, published: false } });
  }
  return err(req, 404, "not_found", "not found");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (!SUPABASE_URL || !KEY) return err(req, 500, "internal_error", "not configured");
  const url = new URL(req.url);
  const rawParts = url.pathname.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return ""; } });
  // Accept hosted (/functions/v1/website-builder-api/...) and bare (/website-builder-api/...) prefixes.
  const prefix = rawParts[0] === "functions" && rawParts[1] === "v1" && rawParts[2] === "website-builder-api"
    ? 3
    : rawParts[0] === "website-builder-api" ? 1 : 0;
  const parts = rawParts.slice(prefix);
  const method = req.method.toUpperCase();
  if (method === "GET" && parts.length === 1 && parts[0] === "health") {
    return json(req, 200, { ok: true, service: "website-builder-api" });
  }
  // Guest writes use anon RPCs; the public_slug=eq lookup lives inside both RPCs.
  if (method === "POST" && parts[0] === "store" && parts.length === 3 && parts[2] === "orders") return handleOrder(req, parts[1]);
  if (method === "POST" && parts[0] === "store" && parts.length === 3 && parts[2] === "leads") return handleLead(req, parts[1]);
  if (method === "POST" && parts[0] === "public" && parts.length === 4 && parts[1] === "sites" && parts[3] === "orders") return handleOrder(req, parts[2]);
  if (method === "POST" && parts[0] === "public" && parts.length === 4 && parts[1] === "sites" && parts[3] === "leads") return handleLead(req, parts[2]);
  if (parts[0] === "auth") return err(req, 404, "not_found", "not found");
  // Agent capability routes do not accept a user JWT; they authenticate only
  // with a short-lived, site/task-scoped capability sent as Bearer.
  if (parts[0] === "agent") {
    if (parts.length !== 6 || parts[1] !== "sites" || parts[3] !== "tasks") return err(req, 404, "not_found", "not found");
    return handleAgentTask(req, method, parts[2], parts[4], parts[5]);
  }

  const token = bearer(req);
  if (!token) return err(req, 401, "unauthenticated", "authentication required");
  const user = await authUser(token);
  if (!user) return err(req, 401, "unauthenticated", "invalid token");

  if (parts.length === 1 && parts[0] === "me" && method === "GET") {
    const pr = await rest(`profiles?id=eq.${encodeURIComponent(user.id)}&select=id,email,display_name,created_at,updated_at&limit=1`, {}, token);
    const profile = Array.isArray(pr.data) ? pr.data[0] ?? null : null;
    return json(req, 200, { ok: true, user: { id: user.id, email: user.email ?? null }, profile: profile ?? { id: user.id, email: user.email ?? null, display_name: null } });
  }

  if (parts[0] === "sites" && parts.length === 1) {
    if (method === "GET") {
      const mr = await rest(`site_members?user_id=eq.${encodeURIComponent(user.id)}&status=eq.active&select=site_id&limit=100`, {}, token);
      const ids = Array.isArray(mr.data) ? mr.data.map((r: any) => r?.site_id).filter((x: any) => typeof x === "string" && UUID_RE.test(x)) : [];
      if (!ids.length) return json(req, 200, { ok: true, data: [], page: { has_more: false } });
      const sr = await rest(`sites?id=in.(${ids.map(encodeURIComponent).join(",")})&deleted_at=is.null&select=id,name,site_type,public_slug,status,created_at,updated_at&order=created_at.desc&limit=100`, {}, token);
      if (sr.status >= 300 || !Array.isArray(sr.data)) return err(req, 500, "internal_error", "query failed");
      return json(req, 200, { ok: true, data: sr.data, page: { has_more: false } });
    }
    if (method === "POST") {
      const body = await readJson(req);
      if (!body) return err(req, 400, "invalid_request", "invalid body");
      const name = clean(body.name, 80, true);
      const siteType = typeof body.site_type === "string" ? body.site_type : "";
      if (!name || !TYPES.has(siteType)) {
        return err(req, 422, "validation_failed", "invalid site", { name: name ? "" : "required", site_type: TYPES.has(siteType) ? "" : "invalid" });
      }
      const key = idemKeyOf(req);
      if (!key) return err(req, 400, "invalid_request", "Idempotency-Key required");
      const scope = "user:" + user.id;
      const hash = await sha256Hex(JSON.stringify({ name, site_type: siteType }));
      const prev = await idemRead(scope, key, token);
      if (prev.state === "error") return err(req, 500, "internal_error", "idempotency lookup failed");
      if (prev.state === "found") return idemReplay(req, prev.row, hash);
      // Site creation runs through wb_create_site (#873): a direct PostgREST
      // INSERT ... RETURNING checks the member SELECT policy before the AFTER INSERT
      // trigger creates the owner membership, so it fails with an RLS error.
      let site: any = null;
      for (let i = 0; i < 3 && !site; i++) {
        const sr = await rest("rpc/wb_create_site", {
          method: "POST",
          body: JSON.stringify({ p_name: name, p_site_type: siteType, p_public_slug: slugFor() }),
        }, token);
        if (sr.status >= 300) {
          if (sr.status === 409) continue;
          return mapCreateSiteError(req, sr);
        }
        site = sr.data && typeof sr.data === "object" && !Array.isArray(sr.data) ? sr.data : null;
      }
      if (!site) return err(req, 409, "conflict", "slug conflict");
      // Owner membership and default settings row are created by the sites_bootstrap trigger.
      const responseBody = { ok: true, site: pickSite(site) };
      if (prev.state !== "absent_table") {
        const put = await idemStore(scope, key, site.id, hash, 201, responseBody, token);
        if (!put.stored) {
          await rest(`sites?id=eq.${encodeURIComponent(site.id)}`, { method: "DELETE" }, token);
          if (put.row) return idemReplay(req, put.row, hash);
          return err(req, 500, "internal_error", "idempotency store failed");
        }
      }
      return json(req, 201, responseBody);
    }
    return err(req, 404, "not_found", "not found");
  }

  if (parts[0] !== "sites" || parts.length < 2 || !UUID_RE.test(parts[1])) return err(req, 404, "not_found", "not found");
  const siteId = parts[1];
  const role = await memberRole(siteId, user.id, token);
  if (!role) return err(req, 404, "not_found", "not found");
  const siteRes = await rest(`sites?id=eq.${encodeURIComponent(siteId)}&deleted_at=is.null&select=id,name,site_type,public_slug,status,created_at,updated_at&limit=1`, {}, token);
  const site = Array.isArray(siteRes.data) ? siteRes.data[0] : null;
  if (!site) return err(req, 404, "not_found", "not found");
  if (parts.length === 2) {
    if (method === "GET") return json(req, 200, { ok: true, site: { ...site, role } });
    if (method === "PATCH") {
      if (role !== "owner" && role !== "editor") return err(req, 403, "forbidden", "forbidden");
      return handleSitePatch(req, siteId, token);
    }
    return err(req, 404, "not_found", "not found");
  }
  const sub = parts[2];
  const canWrite = role === "owner" || role === "editor";

  if (sub === "tasks" && parts.length === 5 && parts[4] === "capability") {
    if (method !== "POST") return err(req, 404, "not_found", "not found");
    if (!canWrite) return err(req, 403, "forbidden", "forbidden");
    const taskId = parts[3];
    if (!UUID_RE.test(taskId)) return err(req, 404, "not_found", "not found");
    const tr = await rest(`agent_tasks?id=eq.${encodeURIComponent(taskId)}&site_id=eq.${encodeURIComponent(siteId)}&select=id,site_ref,task_key&limit=1`, {}, token);
    if (tr.status >= 300) return err(req, 500, "internal_error", "query failed");
    const taskRow = Array.isArray(tr.data) ? tr.data[0] ?? null : null;
    if (!taskRow) return err(req, 404, "not_found", "not found");
    const siteRef = typeof taskRow.site_ref === "string" ? taskRow.site_ref : "";
    const taskKey = typeof taskRow.task_key === "string" ? taskRow.task_key : "";
    if (!SITE_REF_RE.test(siteRef) || !TASK_KEY_RE.test(taskKey)) return err(req, 409, "task_not_linked", "task is not linked to a public issue");
    const body = await readJson(req);
    if (!body) return err(req, 400, "invalid_request", "invalid body");
    let scopes: string[] = ["site:read", "task:progress", "content:write", "preview:create"];
    if (body.scopes !== undefined) {
      const rawScopes = body.scopes;
      if (!Array.isArray(rawScopes) || rawScopes.length < 1 || rawScopes.length > 4 || rawScopes.some((s: unknown) => typeof s !== "string" || !AGENT_SCOPES.has(s))) {
        return err(req, 422, "validation_failed", "invalid scopes", { scopes: "invalid" });
      }
      scopes = Array.from(new Set(rawScopes as string[]));
    }
    let ttl = AGENT_CAP_TTL_DEFAULT;
    if (body.ttl_seconds !== undefined) {
      const v = body.ttl_seconds;
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 30 || v > AGENT_CAP_TTL_MAX) {
        return err(req, 422, "validation_failed", "invalid ttl_seconds", { ttl_seconds: "invalid" });
      }
      ttl = v;
    }
    const rawCapability = randomToken();
    const rr = await rpc("wb_agent_issue_capability", {
      p_token_hash: await sha256Hex(rawCapability), p_site_ref: siteRef, p_task_key: taskKey, p_scopes: scopes, p_ttl_seconds: ttl,
    });
    if (rr.status >= 300) return agentRpcError(req, rr);
    const expiresAt = typeof rr.data?.expires_at === "string" ? rr.data.expires_at : new Date(Date.now() + ttl * 1000).toISOString();
    return json(req, 201, { ok: true, capability: { token: rawCapability, site_ref: siteRef, task_key: taskKey, scopes, ttl_seconds: ttl, expires_at: expiresAt } });
  }

  if (sub === "settings" && parts.length === 3) {
    const cur = await rest(`site_settings?site_id=eq.${encodeURIComponent(siteId)}&select=site_id,settings,version,updated_at&limit=1`, {}, token);
    if (cur.status >= 300) return err(req, 500, "internal_error", "query failed");
    const row = Array.isArray(cur.data) ? cur.data[0] ?? null : null;
    if (method === "GET") {
      return json(req, 200, { ok: true, settings: row ? mapSettings(row) : settingsFallback(site) });
    }
    if (method !== "PUT") return err(req, 404, "not_found", "not found");
    if (!canWrite) return err(req, 403, "forbidden", "forbidden");
    const body = await readJson(req);
    if (!body) return err(req, 400, "invalid_request", "invalid body");
    const sj = body.settings_json;
    if (!sj || typeof sj !== "object" || Array.isArray(sj)) return err(req, 422, "validation_failed", "invalid settings_json", { settings_json: "invalid" });
    if (new TextEncoder().encode(JSON.stringify(sj)).length > 32768) return err(req, 422, "validation_failed", "settings_json too large", { settings_json: "too_large" });
    const expected = body.expected_version;
    if (expected !== undefined && expected !== null && (!Number.isInteger(expected) || (expected as number) < 1)) {
      return err(req, 422, "validation_failed", "invalid expected_version", { expected_version: "invalid" });
    }
    const currentVersion = row ? Number(row.version) : 1;
    if (expected !== undefined && expected !== null && expected !== currentVersion) return err(req, 409, "conflict", "version conflict");
    let saved: any = null;
    if (row) {
      const pr = await rest(`site_settings?site_id=eq.${encodeURIComponent(siteId)}&version=eq.${currentVersion}`, {
        method: "PATCH", body: JSON.stringify({ settings: sj, version: currentVersion + 1 }),
      }, token, "return=representation");
      saved = Array.isArray(pr.data) ? pr.data[0] ?? null : null;
      if (!saved) return err(req, 409, "conflict", "version conflict");
    } else {
      const pr = await rest("site_settings", {
        method: "POST", body: JSON.stringify({ site_id: site.id, settings: sj, version: currentVersion + 1 }),
      }, token, "return=representation");
      saved = Array.isArray(pr.data) ? pr.data[0] ?? null : null;
      if (!saved) return err(req, 403, "forbidden", "forbidden");
    }
    return json(req, 200, { ok: true, settings: mapSettings(saved) });
  }

  if (sub === "pages" && parts.length === 3) {
    if (method !== "GET") return err(req, 404, "not_found", "not found");
    const limitRaw = url.searchParams.get("limit");
    let limit = PAGE_LIMIT_DEFAULT;
    if (limitRaw !== null) {
      if (!/^\d{1,4}$/.test(limitRaw)) return err(req, 422, "validation_failed", "invalid pagination", { limit: "invalid" });
      limit = Number(limitRaw);
      if (limit < 1 || limit > PAGE_LIMIT_MAX) return err(req, 422, "validation_failed", "invalid pagination", { limit: "invalid" });
    }
    const cursorRaw = url.searchParams.get("cursor");
    let cursor: { ts: string; id: string } | null = null;
    if (cursorRaw !== null && cursorRaw !== "") {
      cursor = decodeCursor(cursorRaw);
      if (!cursor) return err(req, 422, "validation_failed", "invalid pagination", { cursor: "invalid" });
    }
    let query = `site_pages?site_id=eq.${encodeURIComponent(siteId)}&deleted_at=is.null&select=id,site_id,slug,title,content_json,status,version,created_at,updated_at&order=created_at.desc,id.desc&limit=${limit}`;
    if (cursor) {
      const ts = encodeURIComponent(cursor.ts);
      const id = encodeURIComponent(cursor.id);
      query += `&or=(created_at.lt.${ts},and(created_at.eq.${ts},id.lt.${id}))`;
    }
    const pr = await rest(query, {}, token, "count=exact");
    if (pr.status >= 300 || !Array.isArray(pr.data)) return err(req, 500, "internal_error", "query failed");
    const rows = pr.data;
    const hasMore = pr.total !== null ? rows.length < pr.total : rows.length === limit;
    const last = rows[rows.length - 1];
    const nextCursor = hasMore && last ? cursorOf(last) : null;
    return json(req, 200, { ok: true, data: rows, page: { next_cursor: nextCursor, has_more: hasMore } });
  }

  if (sub === "previews" && parts.length === 4) {
    if (method !== "GET") return err(req, 404, "not_found", "not found");
    if (!canWrite) return err(req, 403, "forbidden", "forbidden");
    const releaseId = parts[3];
    if (!PREVIEW_ID_RE.test(releaseId)) return err(req, 400, "invalid_request", "invalid release_id");
    const rr = await rest(`site_releases?id=eq.${encodeURIComponent(releaseId)}&site_id=eq.${encodeURIComponent(siteId)}&select=id,site_id,version_no,status&limit=1`, {}, token);
    if (rr.status >= 300 || !Array.isArray(rr.data)) return err(req, 500, "internal_error", "query failed");
    const rel = rr.data[0] ?? null;
    if (!rel) return err(req, 404, "not_found", "not found");
    return json(req, 200, { ok: true, preview: { release_id: rel.id, version_no: rel.version_no, status: rel.status, noindex: true } });
  }

  if (sub === "previews" && parts.length === 5 && parts[4] === "token") {
    if (method !== "POST") return err(req, 404, "not_found", "not found");
    if (!canWrite) return err(req, 403, "forbidden", "forbidden");
    const releaseId = parts[3];
    if (!PREVIEW_ID_RE.test(releaseId)) return err(req, 400, "invalid_request", "invalid release_id");
    const rr = await rest(`site_releases?id=eq.${encodeURIComponent(releaseId)}&site_id=eq.${encodeURIComponent(siteId)}&select=id,site_id,version_no,status&limit=1`, {}, token);
    if (rr.status >= 300 || !Array.isArray(rr.data)) return err(req, 500, "internal_error", "query failed");
    const rel = rr.data[0] ?? null;
    if (!rel) return err(req, 404, "not_found", "not found");
    const body = await readJson(req);
    if (!body) return err(req, 400, "invalid_request", "invalid body");
    let ttl = PREVIEW_TTL_DEFAULT;
    if (body.ttl_seconds !== undefined) {
      const v = body.ttl_seconds;
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0 || v > PREVIEW_TTL_MAX) return err(req, 400, "invalid_request", "invalid ttl_seconds");
      ttl = v;
    }
    if (!PREVIEW_READY_STATUSES.has(String(rel.status))) return err(req, 409, "preview_not_ready", "preview is not ready for this release");
    const raw = randomToken();
    const nowMs = Date.now();
    const expiresAt = new Date(nowMs + ttl * 1000).toISOString();
    const tr = await rest("release_preview_tokens", {
      method: "POST",
      body: JSON.stringify({ token_hash: await sha256Hex(raw), site_id: siteId, release_id: releaseId, created_by: user.id, scopes_json: JSON.stringify(["read:release", "read:assets"]), created_at: new Date(nowMs).toISOString(), expires_at: expiresAt, revoked_at: null }),
    }, token, "return=representation");
    if (tr.status >= 300) return err(req, 500, "internal_error", "token store failed");
    return json(req, 201, { ok: true, preview: { release_id: releaseId, version_no: rel.version_no, status: rel.status, preview_url: PREVIEW_URL_BASE + raw, expires_at: expiresAt, noindex: true } });
  }

  if (sub === "requests" && parts.length === 3) {
    if (method !== "POST") return err(req, 404, "not_found", "not found");
    if (!canWrite) return err(req, 403, "forbidden", "forbidden");
    const body = await readJson(req);
    if (!body) return err(req, 400, "invalid_request", "invalid body");
    const rawText = typeof body.request_text === "string" ? body.request_text.trim() : "";
    const text = clean(body.request_text, 8000, true);
    const taskType = body.task_type === undefined || body.task_type === null
      ? "site_change" : (typeof body.task_type === "string" ? body.task_type.trim() : "");
    const taskTypeOk = ["site_change", "content", "publish_request"].includes(taskType);
    const fields: Record<string, string> = {};
    if (!text || text.length < 5) fields.request_text = "5..8000";
    else if (rawText.length > 8000) fields.request_text = "max_8000";
    if (!taskTypeOk) fields.task_type = "invalid";
    if (Object.keys(fields).length) return err(req, 422, "validation_failed", "invalid request", fields);
    const key = idemKeyOf(req);
    if (!key) return err(req, 400, "invalid_request", "Idempotency-Key required");
    const scope = "site:" + siteId;
    const hash = await sha256Hex(JSON.stringify({ request_text: text, task_type: taskType }));
    const prev = await idemRead(scope, key, token);
    if (prev.state === "error") return err(req, 500, "internal_error", "idempotency lookup failed");
    if (prev.state === "found") return idemReplay(req, prev.row, hash);
    const tr = await rest("agent_tasks", {
      method: "POST",
      body: JSON.stringify({ site_id: siteId, request_text: text, task_type: taskType, created_by: user.id, status: "queued" }),
    }, token, "return=representation");
    let task = Array.isArray(tr.data) ? tr.data[0] ?? null : null;
    if (!task || typeof task.id !== "string") return err(req, 403, "forbidden", "forbidden");
    const er = await rest("task_events", {
      method: "POST",
      body: JSON.stringify({ site_id: siteId, task_id: task.id, event_type: "task.created", actor_type: "user", payload_redacted: { created_by: user.id, task_type: taskType } }),
    }, token, "return=representation");
    const event = Array.isArray(er.data) ? er.data[0] ?? null : null;
    if (!event) {
      await rest(`agent_tasks?id=eq.${encodeURIComponent(task.id)}&site_id=eq.${encodeURIComponent(siteId)}`, { method: "DELETE" }, token);
      return err(req, 500, "internal_error", "create failed");
    }
    // Bridge step: turn the private request into a public BUILDER Issue that
    // agents can claim (docs/website-builder-gateway-bridge-contract.md).
    // Failure leaves no task, no event and no idempotency row, so a retry is safe.
    let bridgeLink: { issue_number: number; task_key: string; site_ref: string; role: string } | null = null;
    if (agentGithubToken() && await agentTaskSchemaReady(task.id, token)) {
      const siteRef = await siteRefFor(site);
      const taskKey = "builder-panel-" + (TASK_KEY_SLUG[taskType] ?? "site-change") + "-" + task.id.replace(/-/g, "").slice(0, 8);
      const role = AGENT_ROLE[taskType] ?? AGENT_ROLE.site_change;
      const correlationId = crypto.randomUUID();
      const issue = await createAgentIssue({ siteRef, taskKey, role, taskType, correlationId });
      const link = issue
        ? await rest(`agent_tasks?id=eq.${encodeURIComponent(task.id)}&site_id=eq.${encodeURIComponent(siteId)}`, {
          method: "PATCH",
          body: JSON.stringify({ site_ref: siteRef, task_key: taskKey, role, project_type: "BUILDER", issue_number: issue.number, issue_url: issue.url, correlation_id: correlationId }),
        }, token, "return=representation")
        : { status: 502, data: null };
      const linked = Array.isArray(link.data) ? link.data[0] ?? null : null;
      if (!issue || !linked || link.status >= 300) {
        // Close a half-made Issue so it cannot be claimed without a panel task.
        if (issue) await githubCall("PATCH", "/issues/" + issue.number, { state: "closed", state_reason: "not_planned" });
        await rest(`task_events?id=eq.${encodeURIComponent(event.id)}&site_id=eq.${encodeURIComponent(siteId)}`, { method: "DELETE" }, token);
        await rest(`agent_tasks?id=eq.${encodeURIComponent(task.id)}&site_id=eq.${encodeURIComponent(siteId)}`, { method: "DELETE" }, token);
        return err(req, 502, "publish_failed", "issue publisher failed");
      }
      task = linked;
      await rest("task_events", {
        method: "POST",
        body: JSON.stringify({ site_id: siteId, task_id: task.id, event_type: "task.queued", actor_type: "system", payload_redacted: { issue_number: issue.number, task_key: taskKey } }),
      }, token);
      bridgeLink = { issue_number: issue.number, task_key: taskKey, site_ref: siteRef, role };
    }
    const responseBody = { ok: true, task: { id: task.id, site_id: task.site_id, request_text: task.request_text, task_type: task.task_type, status: task.status, created_by: task.created_by ?? null, created_at: task.created_at, updated_at: task.updated_at, site_ref: task.site_ref ?? bridgeLink?.site_ref ?? null, task_key: task.task_key ?? bridgeLink?.task_key ?? null, issue_number: task.issue_number ?? bridgeLink?.issue_number ?? null }, event: { id: event.id, event_type: event.event_type, actor_type: event.actor_type, created_at: event.created_at }, ...(bridgeLink ? { bridge: bridgeLink } : {}) };
    if (prev.state !== "absent_table") {
      const put = await idemStore(scope, key, siteId, hash, 202, responseBody, token);
      if (!put.stored) {
        await rest(`task_events?id=eq.${encodeURIComponent(event.id)}&site_id=eq.${encodeURIComponent(siteId)}`, { method: "DELETE" }, token);
        await rest(`agent_tasks?id=eq.${encodeURIComponent(task.id)}&site_id=eq.${encodeURIComponent(siteId)}`, { method: "DELETE" }, token);
        if (put.row) return idemReplay(req, put.row, hash);
        return err(req, 500, "internal_error", "idempotency store failed");
      }
    }
    return json(req, 202, responseBody);
  }

  if (method === "GET" && sub === "tasks" && (parts.length === 3 || parts.length === 4 || parts.length === 5)) {
    // Select the bridge columns when the migration is applied, fall back to the
    // base columns otherwise so panel reads keep working before it lands.
    if (parts.length === 3) {
      let sr = await rest(`agent_tasks?site_id=eq.${encodeURIComponent(siteId)}&select=${TASK_SEL_FULL}&order=created_at.desc&limit=100`, {}, token);
      if (sr.status >= 300 || !Array.isArray(sr.data)) sr = await rest(`agent_tasks?site_id=eq.${encodeURIComponent(siteId)}&select=${TASK_SEL_BASE}&order=created_at.desc&limit=100`, {}, token);
      if (sr.status >= 300 || !Array.isArray(sr.data)) return err(req, 500, "internal_error", "query failed");
      const rows: any[] = [];
      for (const row of sr.data) rows.push(await syncTaskFromIssue(siteId, row, token));
      return json(req, 200, { ok: true, data: rows, page: { has_more: false } });
    }
    const taskId = parts[3];
    if (!UUID_RE.test(taskId)) return err(req, 404, "not_found", "not found");
    if (parts.length === 4) {
      let sr = await rest(`agent_tasks?id=eq.${encodeURIComponent(taskId)}&site_id=eq.${encodeURIComponent(siteId)}&select=${TASK_SEL_FULL}&limit=1`, {}, token);
      if (sr.status >= 300 || !Array.isArray(sr.data)) sr = await rest(`agent_tasks?id=eq.${encodeURIComponent(taskId)}&site_id=eq.${encodeURIComponent(siteId)}&select=${TASK_SEL_BASE}&limit=1`, {}, token);
      if (sr.status >= 300) return err(req, 500, "internal_error", "query failed");
      const found = Array.isArray(sr.data) ? sr.data[0] ?? null : null;
      if (!found) return err(req, 404, "not_found", "not found");
      return json(req, 200, { ok: true, task: await syncTaskFromIssue(siteId, found, token) });
    }
    if (parts[4] === "events") {
      const sr = await rest(`task_events?site_id=eq.${encodeURIComponent(siteId)}&task_id=eq.${encodeURIComponent(taskId)}&select=id,site_id,task_id,event_type,actor_type,payload_redacted,created_at&order=created_at.asc&limit=200`, {}, token);
      if (sr.status >= 300 || !Array.isArray(sr.data)) return err(req, 500, "internal_error", "query failed");
      return json(req, 200, { ok: true, data: sr.data, page: { has_more: false } });
    }
  }

  if (method === "GET" && parts.length === 3 && sub === "orders") {
    const sr = await rest(`orders?site_id=eq.${encodeURIComponent(siteId)}&select=id,site_id,public_ref,status,total_amount,currency,customer_name,customer_contact,note,created_at,updated_at&order=created_at.desc&limit=100`, {}, token);
    if (sr.status >= 300 || !Array.isArray(sr.data)) return err(req, 500, "internal_error", "query failed");
    return json(req, 200, { ok: true, data: sr.data, page: { has_more: false } });
  }

  if (method === "GET" && parts.length === 3 && sub === "order_items") {
    const oid = url.searchParams.get("order_id");
    if (oid !== null && !UUID_RE.test(oid)) return err(req, 422, "validation_failed", "invalid order_id", { order_id: "invalid" });
    const extra = oid ? `&order_id=eq.${encodeURIComponent(oid)}` : "";
    const sr = await rest(`order_items?site_id=eq.${encodeURIComponent(siteId)}${extra}&select=id,site_id,order_id,product_id,title_snapshot,quantity,unit_price,created_at&order=created_at.asc&limit=200`, {}, token);
    if (sr.status >= 300 || !Array.isArray(sr.data)) return err(req, 500, "internal_error", "query failed");
    return json(req, 200, { ok: true, data: sr.data, page: { has_more: false } });
  }

  if (method === "GET" && parts.length === 3 && sub === "leads") {
    const sr = await rest(`leads?site_id=eq.${encodeURIComponent(siteId)}&select=id,site_id,name,contact,message,status,created_at,updated_at&order=created_at.desc&limit=100`, {}, token);
    if (sr.status >= 300 || !Array.isArray(sr.data)) return err(req, 500, "internal_error", "query failed");
    return json(req, 200, { ok: true, data: sr.data, page: { has_more: false } });
  }

  if (method === "PATCH" && parts.length === 4 && sub === "leads") {
    if (!canWrite) return err(req, 403, "forbidden", "forbidden");
    const leadId = parts[3];
    if (!UUID_RE.test(leadId)) return err(req, 404, "not_found", "not found");
    const body = await readJson(req);
    if (!body) return err(req, 400, "invalid_request", "invalid body");
    const status = typeof body.status === "string" ? body.status : "";
    if (!LEAD_STATUSES.has(status)) return err(req, 422, "validation_failed", "invalid status", { status: "invalid" });
    const ur = await rest(`leads?id=eq.${encodeURIComponent(leadId)}&site_id=eq.${encodeURIComponent(siteId)}`, { method: "PATCH", body: JSON.stringify({ status }) }, token, "return=representation");
    if (ur.status >= 300 && ur.status !== 404) return err(req, 500, "internal_error", "update failed");
    const row = Array.isArray(ur.data) ? ur.data[0] : null;
    if (!row) return err(req, 404, "not_found", "not found");
    return json(req, 200, { ok: true, lead: { id: row.id, name: row.name, contact: row.contact, message: row.message, status: row.status, created_at: row.created_at } });
  }

  return err(req, 404, "not_found", "not found");
});
