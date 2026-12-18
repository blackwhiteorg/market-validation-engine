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
async function rest(path: string, init: RequestInit = {}, token?: string, prefer?: string): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = { ...keyHeaders(token), ...(init.headers as Record<string, string> | undefined) };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(SUPABASE_URL + "/rest/v1/" + path, { ...init, headers });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: res.status, data };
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
function mapRpcError(req: Request, data: any): Response {
  const msg = typeof data?.message === "string" ? data.message : "";
  if (msg.includes("site_not_found")) return err(req, 404, "not_found", "not found");
  if (msg.startsWith("validation_failed")) return err(req, 422, "validation_failed", "invalid input");
  return err(req, 500, "internal_error", "request failed");
}
async function rpc(name: string, body: Record<string, unknown>): Promise<{ status: number; data: any }> {
  return rest("rpc/" + name, { method: "POST", body: JSON.stringify(body) });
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
      let site: any = null;
      for (let i = 0; i < 3 && !site; i++) {
        const sr = await rest("sites", {
          method: "POST",
          body: JSON.stringify({ owner_id: user.id, public_slug: slugFor(), name, site_type: siteType, status: "draft" }),
        }, token, "return=representation");
        site = Array.isArray(sr.data) ? sr.data[0] : null;
        if (!site && sr.status !== 409) return err(req, 500, "internal_error", "create failed");
      }
      if (!site) return err(req, 409, "conflict", "slug conflict");
      // Owner membership and default settings row are created by the sites_bootstrap trigger.
      return json(req, 201, { ok: true, site: pickSite(site) });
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
    const tr = await rest("agent_tasks", {
      method: "POST",
      body: JSON.stringify({ site_id: siteId, request_text: text, task_type: taskType, created_by: user.id, status: "queued" }),
    }, token, "return=representation");
    const task = Array.isArray(tr.data) ? tr.data[0] ?? null : null;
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
    return json(req, 201, { ok: true, task: { id: task.id, site_id: task.site_id, request_text: task.request_text, task_type: task.task_type, status: task.status, created_by: task.created_by ?? null, created_at: task.created_at, updated_at: task.updated_at }, event: { id: event.id, event_type: event.event_type, actor_type: event.actor_type, created_at: event.created_at } });
  }

  if (method === "GET" && sub === "tasks" && (parts.length === 3 || parts.length === 4 || parts.length === 5)) {
    const taskSel = "id,site_id,task_type,status,created_at,updated_at";
    if (parts.length === 3) {
      const sr = await rest(`agent_tasks?site_id=eq.${encodeURIComponent(siteId)}&select=${taskSel}&order=created_at.desc&limit=100`, {}, token);
      if (sr.status >= 300 || !Array.isArray(sr.data)) return err(req, 500, "internal_error", "query failed");
      return json(req, 200, { ok: true, data: sr.data, page: { has_more: false } });
    }
    const taskId = parts[3];
    if (!UUID_RE.test(taskId)) return err(req, 404, "not_found", "not found");
    if (parts.length === 4) {
      const sr = await rest(`agent_tasks?id=eq.${encodeURIComponent(taskId)}&site_id=eq.${encodeURIComponent(siteId)}&select=${taskSel}&limit=1`, {}, token);
      if (sr.status >= 300) return err(req, 500, "internal_error", "query failed");
      const task = Array.isArray(sr.data) ? sr.data[0] ?? null : null;
      return task ? json(req, 200, { ok: true, task }) : err(req, 404, "not_found", "not found");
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
