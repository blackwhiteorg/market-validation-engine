// Repeatable live smoke for the private website-builder API (#738).
// Zero dependencies. Read-only probes run by default. Full account/isolation
// checks run only with --full and WBS_SUPABASE_ANON_KEY; no PII, no secrets printed.
const API = process.env.WBS_API_BASE || "https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/website-builder-api";
const SUPA = (process.env.WBS_SUPABASE_URL || "https://hypvkvewzzbwnqoqokdx.supabase.co").replace(/\/$/, "");
const ANON = process.env.WBS_SUPABASE_ANON_KEY || "";
const FULL = process.argv.includes("--full");
const NOT_DEPLOYED = "Requested function was not found";

function clean(text, max = 240) {
  let s = String(text ?? "");
  if (ANON) s = s.split(ANON).join("[REDACTED]");
  return s.replace(/eyJ[A-Za-z0-9._-]{10,}/g, "[REDACTED]").slice(0, max);
}
async function call(url, { method = "GET", headers = {}, body } = {}) {
  const h = { Accept: "application/json", ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  const res = await fetch(url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  return {
    status: res.status,
    date: res.headers.get("date"),
    sbError: res.headers.get("sb-error-code"),
    servedBy: res.headers.get("x-served-by"),
    json,
    excerpt: clean(text, 240),
  };
}
const authH = (token) => ({ apikey: ANON, Authorization: "Bearer " + (token || ANON) });

const results = [];
function record(name, pass, expected, detail) {
  results.push({ name, pass, expected, detail: clean(detail, 400) });
}

async function readOnlyProbes() {
  const uid = "00000000-0000-4000-8000-000000000001";
  const probes = [
    ["health_200", "GET", "/health", undefined, 200],
    ["me_no_token_401", "GET", "/me", undefined, 401],
    ["sites_no_token_401", "GET", "/sites", undefined, 401],
    ["sites_post_no_token_401", "POST", "/sites", {}, 401],
    ["orders_no_token_401", "GET", `/sites/${uid}/orders`, undefined, 401],
    ["leads_no_token_401", "GET", `/sites/${uid}/leads`, undefined, 401],
    ["public_order_no_site_404", "POST", "/public/sites/smoke-none/orders", { items: [{ title: "x", quantity: 1, unit_price: 1 }] }, 404],
    ["public_lead_no_site_404", "POST", "/public/sites/smoke-none/leads", { contact: "smoke", message: "smoke" }, 404],
  ];
  const out = {};
  for (const [name, method, path, body, expected] of probes) {
    const r = await call(API + path, { method, body });
    out[name] = r;
    const notDeployed = r.status === 404 && r.sbError === "NOT_FOUND" && r.excerpt.includes(NOT_DEPLOYED);
    const pass = !notDeployed && r.status === expected;
    record(name, pass, expected, notDeployed ? "function not deployed (gateway NOT_FOUND)" : `status=${r.status} body=${r.excerpt}`);
  }
  return out;
}

const evidence = { generated_at: new Date().toISOString(), api: API, mode: FULL ? "full" : "probes", checks: results };

export async function run() {
  const probes = await readOnlyProbes();
  const deployed = !Object.values(probes).every((r) => r.sbError === "NOT_FOUND" && r.excerpt.includes(NOT_DEPLOYED));
  evidence.deployed = deployed;
  evidence.probes = Object.fromEntries(Object.entries(probes).map(([k, v]) => [k, { status: v.status, date: v.date, sb_error: v.sbError, served_by: v.servedBy, body: v.excerpt }]));
  if (deployed && FULL) await fullChecks();
  else if (FULL) evidence.blocked = "function not deployed; full account/isolation checks not run";
  return { evidence, results };
}
async function fullChecks() {
  if (!ANON) { evidence.blocked = "WBS_SUPABASE_ANON_KEY not set; cannot create test accounts"; return; }
  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const password = "Smoke!" + crypto.randomUUID() + "aA1";
  async function signup(tag) {
    const r = await call(SUPA + "/auth/v1/signup", { method: "POST", headers: { apikey: ANON }, body: { email: `wb-smoke-${tag}-${stamp}@example.invalid`, password } });
    const token = r.json?.access_token || r.json?.session?.access_token || "";
    return { token, status: r.status, userId: r.json?.user?.id || r.json?.session?.user?.id || null };
  }
  const a = await signup("a"), b = await signup("b");
  record("signup_two_test_accounts", Boolean(a.token && b.token), "access tokens", a.token && b.token ? `users created (A=${a.status}, B=${b.status})` : `signup returned no session (A=${a.status}, B=${b.status}); email confirmation may be required`);
  if (!a.token || !b.token) { evidence.blocked = "signup returned no access token"; return; }
  const me = await call(API + "/me", { headers: authH(a.token) });
  record("me_with_token_200", me.status === 200 && me.json?.ok === true, 200, `status=${me.status}`);
  async function createSite(tok, name) {
    const r = await call(API + "/sites", { method: "POST", headers: authH(tok), body: { name, site_type: "shop" } });
    return { r, site: r.json?.site || null };
  }
  const sa = await createSite(a.token, `Smoke A ${stamp}`), sb = await createSite(b.token, `Smoke B ${stamp}`);
  record("create_site_a_201", sa.r.status === 201 && Boolean(sa.site?.id), 201, `status=${sa.r.status}`);
  record("create_site_b_201", sb.r.status === 201 && Boolean(sb.site?.id), 201, `status=${sb.r.status}`);
  if (!sa.site?.id || !sb.site?.id) { evidence.blocked = "site creation failed"; return; }
  const A = sa.site.id, B = sb.site.id;
  const crossSite = await call(API + `/sites/${B}`, { headers: authH(a.token) });
  record("cross_user_site_404", crossSite.status === 404, 404, `status=${crossSite.status}`);
  const crossOrdersB = await call(API + `/sites/${B}/orders`, { headers: authH(a.token) });
  record("cross_user_orders_404", crossOrdersB.status === 404, 404, `status=${crossOrdersB.status}`);
  const crossLeadsB = await call(API + `/sites/${B}/leads`, { headers: authH(a.token) });
  record("cross_user_leads_404", crossLeadsB.status === 404, 404, `status=${crossLeadsB.status}`);
  // Activation uses PostgREST because the function has no PATCH /sites/:id yet.
  const act = await call(SUPA + `/rest/v1/sites?id=eq.${A}`, { method: "PATCH", headers: { ...authH(a.token), Prefer: "return=representation" }, body: { status: "active" } });
  const active = Array.isArray(act.json) && act.json[0]?.status === "active";
  record("site_a_active_postgrest", active, "active", `status=${act.status} body=${clean(act.excerpt, 120)}`);
  const ord = await call(API + `/public/sites/${sa.site.public_slug}/orders`, { method: "POST", headers: authH(), body: { items: [{ title: "smoke item one", quantity: 1, unit_price: 1000 }, { title: "smoke item two", quantity: 2, unit_price: 500 }], customer_name: "Smoke Test Only", customer_contact: "smoke-test-only", note: "synthetic isolation test; not a customer" } });
  const orderId = ord.json?.order?.id || null;
  record("guest_order_201", ord.status === 201 && Boolean(orderId) && Number(ord.json?.order?.total_amount) === 2000, 201, `status=${ord.status}`);
  const listA = await call(API + `/sites/${A}/orders`, { headers: authH(a.token) });
  const seenA = Array.isArray(listA.json?.data) && listA.json.data.some((o) => o.id === orderId && o.site_id === A);
  record("owner_sees_own_order", listA.status === 200 && seenA, 200, `status=${listA.status} count=${Array.isArray(listA.json?.data) ? listA.json.data.length : -1}`);
  const itemsA = await call(API + `/sites/${A}/order_items?order_id=${orderId || "00000000-0000-4000-8000-000000000001"}`, { headers: authH(a.token) });
  const itemsOk = itemsA.status === 200 && Array.isArray(itemsA.json?.data) && itemsA.json.data.length === 2 && itemsA.json.data.every((i) => i.site_id === A && i.order_id === orderId);
  record("order_items_same_site_id", itemsOk, "2 items on site A", `status=${itemsA.status} count=${Array.isArray(itemsA.json?.data) ? itemsA.json.data.length : -1}`);
  const crossOrderA = await call(API + `/sites/${A}/orders`, { headers: authH(b.token) });
  record("other_user_cannot_read_order", crossOrderA.status === 404, 404, `status=${crossOrderA.status}`);
  const directAnon = await call(SUPA + "/rest/v1/orders?select=id,site_id&limit=5", { headers: authH() });
  const anonRows = Array.isArray(directAnon.json) ? directAnon.json.length : 0;
  record("anon_cannot_read_orders", directAnon.status >= 400 || (Array.isArray(directAnon.json) && anonRows === 0), "denied or empty", `status=${directAnon.status} rows=${anonRows}`);
  const lead = await call(API + `/public/sites/${sa.site.public_slug}/leads`, { method: "POST", headers: authH(), body: { contact: "smoke-test-only", name: "Smoke Test Only", message: "synthetic isolation test lead; not a customer" } });
  const leadId = lead.json?.lead?.id || null;
  record("guest_lead_201", lead.status === 201 && Boolean(leadId), 201, `status=${lead.status}`);
  const leadsA = await call(API + `/sites/${A}/leads`, { headers: authH(a.token) });
  record("owner_sees_own_lead", leadsA.status === 200 && Array.isArray(leadsA.json?.data) && leadsA.json.data.some((l) => l.id === leadId && l.site_id === A), 200, `status=${leadsA.status}`);
  const crossLeadA = await call(API + `/sites/${A}/leads`, { headers: authH(b.token) });
  record("other_user_cannot_read_lead", crossLeadA.status === 404, 404, `status=${crossLeadA.status}`);
  const directLeads = await call(SUPA + "/rest/v1/leads?select=id,site_id&limit=5", { headers: authH() });
  const leadRows = Array.isArray(directLeads.json) ? directLeads.json.length : 0;
  record("anon_cannot_read_leads", directLeads.status >= 400 || (Array.isArray(directLeads.json) && leadRows === 0), "denied or empty", `status=${directLeads.status} rows=${leadRows}`);
  evidence.created = { site_a: A, site_b: B, order_id: orderId, lead_id: leadId, note: "synthetic test rows; no real customer data" };
}
// FULL
if (process.argv[1] && process.argv[1].endsWith("website-builder-live-smoke.mjs")) {
  run().then(({ evidence }) => {
    console.log(JSON.stringify(evidence, null, 2));
    process.exit(evidence.checks.every((c) => c.pass) && !evidence.blocked ? 0 : 1);
  }).catch((e) => { console.error(clean(e && e.stack || e, 500)); process.exit(2); });
}
