import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// website-builder-api Edge Function (issue #719): Supabase Auth JWT only.
// Identity comes from the verified token; service key stays server-side.
const SERVICE_KEY = (() => {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed.default === "string") return parsed.default;
    } catch { /* fall back */ }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
})();
const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const TYPES = new Set(["corporate", "catalog", "shop"]);

function keyHeaders(key: string, auth?: string): Record<string, string> {
  const h: Record<string, string> = { apikey: key, "Content-Type": "application/json", Accept: "application/json" };
  if (auth) h.Authorization = auth;
  else if (!key.startsWith("sb_secret_")) h.Authorization = "Bearer " + key;
  return h;
}
function cors(req: Request): Record<string, string> {
  const allowed = (Deno.env.get("WEBSITE_BUILDER_ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get("origin") ?? "";
  const pick = allowed.includes("*") ? "*" : (allowed.includes(origin) ? origin : allowed[0] ?? "null");
  return {
    "Access-Control-Allow-Origin": pick,
    "Access-Control-Allow-Headers": "authorization, content-type, idempotency-key, apikey",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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
async function rest(path: string, init: RequestInit = {}, prefer?: string): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = { ...keyHeaders(SERVICE_KEY), ...(init.headers as Record<string, string> | undefined) };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(SUPABASE_URL + "/rest/v1/" + path, { ...init, headers });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: res.status, data };
}
async function authUser(req: Request): Promise<{ id: string; email?: string } | null> {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(h);
  if (!m) return null;
  const token = m[1].trim();
  if (!token) return null;
  try {
    const res = await fetch(SUPABASE_URL + "/auth/v1/user", { headers: keyHeaders(SERVICE_KEY, "Bearer " + token) });
    if (!res.ok) return null;
    const user = await res.json();
    return user && typeof user.id === "string" && UUID_RE.test(user.id) ? { id: user.id, email: typeof user.email === "string" ? user.email : undefined } : null;
  } catch { return null; }
}
async function isMember(siteId: string, userId: string): Promise<boolean> {
  if (!UUID_RE.test(siteId)) return false;
  const r = await rest(`site_members?site_id=eq.${encodeURIComponent(siteId)}&user_id=eq.${encodeURIComponent(userId)}&status=eq.active&select=role&limit=1`);
  return r.status === 200 && Array.isArray(r.data) && r.data.length === 1;
}
async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > 32768) return null;
  try {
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

async function handleOrders(req: Request, slug: string): Promise<Response> {
  if (!SLUG_RE.test(slug)) return err(req, 404, "not_found", "not found");
  const sr = await rest(`sites?public_slug=eq.${encodeURIComponent(slug)}&status=eq.active&deleted_at=is.null&select=id,public_slug,status&limit=1`);
  const site = Array.isArray(sr.data) ? sr.data[0] : null;
  if (!site || typeof site.id !== "string") return err(req, 404, "not_found", "not found");
  const body = await readJson(req);
  if (!body) return err(req, 400, "invalid_request", "invalid body");
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length || items.length > 50) return err(req, 422, "validation_failed", "items required", { items: "items required" });
  const rows: Array<{ title: string; quantity: number; unit_price: number; product_id: string | null }> = [];
  for (const raw of items) {
    const it = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const title = clean(it.title, 200, true);
    const quantity = Number(it.quantity);
    const unit = Number(it.unit_price);
    const pid = it.product_id === undefined || it.product_id === null ? null : String(it.product_id);
    if (!title || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000 || !Number.isFinite(unit) || unit < 0) {
      return err(req, 422, "validation_failed", "invalid item", { items: "invalid item" });
    }
    if (pid !== null && !UUID_RE.test(pid)) return err(req, 422, "validation_failed", "invalid product", { items: "invalid product" });
    rows.push({ title, quantity, unit_price: Math.round(unit * 100) / 100, product_id: pid });
  }
  const total = Math.round(rows.reduce((sum, r) => sum + r.quantity * r.unit_price, 0) * 100) / 100;
  const idemRaw = req.headers.get("idempotency-key") ?? "";
  const idem = idemRaw.length >= 8 && idemRaw.length <= 128 ? idemRaw : null;
  if (idem) {
    const old = await rest(`orders?site_id=eq.${encodeURIComponent(site.id)}&idempotency_key=eq.${encodeURIComponent(idem)}&select=id,public_ref,status,total_amount,currency&limit=1`);
    if (Array.isArray(old.data) && old.data.length) return json(req, 200, { ok: true, order: old.data[0] });
  }
  const orderInsert = await rest("orders", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      site_id: site.id, public_ref: randomRef("ord-"), status: "pending", total_amount: total, currency: "IRR",
      customer_name: clean(body.customer_name, 120) || null,
      customer_contact: clean(body.customer_contact, 200) || null,
      note: clean(body.note, 1000) || null,
      idempotency_key: idem
    }),
  });
  const order = Array.isArray(orderInsert.data) ? orderInsert.data[0] : null;
  if (!order || typeof order.id !== "string") return err(req, 500, "internal_error", "order failed");
  const itemRows = rows.map((r) => ({ site_id: site.id, order_id: order.id, product_id: r.product_id, title_snapshot: r.title, quantity: r.quantity, unit_price: r.unit_price }));
  const itemInsert = await rest("order_items", { method: "POST", body: JSON.stringify(itemRows) });
  if (itemInsert.status >= 300) {
    await rest(`orders?id=eq.${encodeURIComponent(order.id)}&site_id=eq.${encodeURIComponent(site.id)}`, { method: "DELETE" });
    return err(req, 500, "internal_error", "items failed");
  }
  return json(req, 201, { ok: true, order: { id: order.id, public_ref: order.public_ref, status: order.status, total_amount: total, currency: "IRR" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (!SUPABASE_URL || !SERVICE_KEY) return err(req, 500, "internal_error", "not configured");
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return ""; } });
  const method = req.method.toUpperCase();
  if (method === "GET" && parts.length === 1 && parts[0] === "health") {
    return json(req, 200, { ok: true, service: "website-builder-api" });
  }
  if (parts[0] === "store" && parts.length === 3 && parts[2] === "orders" && method === "POST") {
    return await handleOrders(req, parts[1]);
  }
  if (parts[0] !== "sites") return err(req, 404, "not_found", "not found");
  const user = await authUser(req);
  if (!user) return err(req, 401, "unauthenticated", "authentication required");

  if (parts.length === 1 && method === "GET") {
    const r = await rest(`site_members?user_id=eq.${encodeURIComponent(user.id)}&status=eq.active&select=site_id`);
    const ids = Array.isArray(r.data) ? r.data.map((x: any) => x.site_id).filter((x: unknown) => typeof x === "string") : [];
    if (!ids.length) return json(req, 200, { ok: true, data: [], page: { has_more: false } });
    const sr = await rest(`sites?id=in.(${ids.map(encodeURIComponent).join(",")})&deleted_at=is.null&select=id,name,site_type,public_slug,status,created_at,updated_at&order=created_at.desc&limit=100`);
    if (sr.status >= 300 || !Array.isArray(sr.data)) return err(req, 500, "internal_error", "query failed");
    return json(req, 200, { ok: true, data: sr.data, page: { has_more: false } });
  }
  if (parts.length === 1 && method === "POST") {
    const body = await readJson(req);
    if (!body) return err(req, 400, "invalid_request", "invalid body");
    const name = clean(body.name, 80, true);
    const siteType = typeof body.site_type === "string" ? body.site_type : "";
    if (!name || !TYPES.has(siteType)) return err(req, 422, "validation_failed", "invalid site", { name: name ? "" : "required", site_type: TYPES.has(siteType) ? "" : "invalid" });
    let site: any = null;
    for (let i = 0; i < 3 && !site; i++) {
      const sr = await rest("sites", {
        method: "POST", headers: { Prefer: "return=representation" },
        body: JSON.stringify({ owner_id: user.id, public_slug: slugFor(), name, site_type: siteType, status: "draft" }),
      });
      site = Array.isArray(sr.data) ? sr.data[0] : null;
      if (!site && sr.status !== 409) return err(req, 500, "internal_error", "create failed");
    }
    if (!site) return err(req, 409, "conflict", "slug conflict");
    const mr = await rest("site_members", { method: "POST", body: JSON.stringify({ site_id: site.id, user_id: user.id, role: "owner", status: "active" }) });
    if (mr.status >= 300) {
      await rest(`sites?id=eq.${encodeURIComponent(site.id)}&owner_id=eq.${encodeURIComponent(user.id)}`, { method: "DELETE" });
      return err(req, 500, "internal_error", "membership failed");
    }
    return json(req, 201, { ok: true, site: { id: site.id, name: site.name, site_type: site.site_type, public_slug: site.public_slug, status: site.status, created_at: site.created_at, updated_at: site.updated_at } });
  }
  const siteId = parts[1] ?? "";
  if (!UUID_RE.test(siteId)) return err(req, 404, "not_found", "not found");
  if (!(await isMember(siteId, user.id))) return err(req, 404, "not_found", "not found");
  if (parts.length === 2 && method === "GET") {
    const sr = await rest(`sites?id=eq.${encodeURIComponent(siteId)}&deleted_at=is.null&select=id,name,site_type,public_slug,status,created_at,updated_at&limit=1`);
    const site = Array.isArray(sr.data) ? sr.data[0] : null;
    return site ? json(req, 200, { ok: true, site }) : err(req, 404, "not_found", "not found");
  }
  if (parts.length === 3 && parts[2] === "tasks" && method === "GET") {
    const sr = await rest(`agent_tasks?site_id=eq.${encodeURIComponent(siteId)}&select=id,site_id,task_type,status,created_at,updated_at&order=created_at.desc&limit=100`);
    return json(req, 200, { ok: true, data: Array.isArray(sr.data) ? sr.data : [], page: { has_more: false } });
  }
  return err(req, 404, "not_found", "not found");
});
