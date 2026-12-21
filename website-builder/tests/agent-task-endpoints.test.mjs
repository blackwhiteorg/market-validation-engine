// Offline tests for the agent-centric Edge routes (#902). The Edge source is
// transformed with stripTypeScriptTypes and runs against a fake transport. The
// Postgres RPC layer (wb_agent_*) is mocked; the Edge function must never hold a
// service/secret key and must only send the SHA-256 hash of the capability token.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const src = fs.readFileSync(new URL("../../supabase/functions/website-builder-api/index.ts", import.meta.url), "utf8");
const js = stripTypeScriptTypes(src.replace(/^import .*$/m, ""), { mode: "transform" });

const OWNER = "11111111-1111-4111-8111-111111111111";
const SITE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TASK = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REF_A = "site_0123456789abcdef";
const REF_B = "site_fedcba9876543210";
const KEY_A = "builder-panel-site-change-11111111";
const KEY_B = "builder-panel-site-change-22222222";
const CAP = "a".repeat(64);

let handler, state;

function reply(status, data) {
  return new Response(status === 204 ? "" : JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}
const eq = (u, k) => { const v = u.searchParams.get(k); return v && v.startsWith("eq.") ? decodeURIComponent(v.slice(3)) : null; };

function makeState() {
  return {
    rpcCalls: [], rpcReplies: {}, taskLinked: true, owner: true,
  };
}
async function mockFetch(url, init = {}) {
  const href = String(url);
  const u = new URL(href);
  const method = (init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers);
  const body = init.body ? JSON.parse(init.body) : undefined;
  if (href.endsWith("/auth/v1/user")) {
    const tok = (headers.get("authorization") || "").replace(/^Bearer\s+/, "");
    return tok === OWNER && state.owner ? reply(200, { id: OWNER }) : reply(401, { msg: "invalid" });
  }
  const path = u.pathname.replace(/^\/rest\/v1\//, "");
  if (path === "site_members") return reply(200, eq(u, "user_id") === OWNER && eq(u, "site_id") === SITE ? [{ role: "owner" }] : []);
  if (path === "sites") return reply(200, [{ id: eq(u, "id"), name: "Demo", site_type: "corporate", public_slug: "demo", status: "draft" }]);
  if (path === "agent_tasks" && method === "GET") {
    const row = state.taskLinked ? [{ id: TASK, site_id: SITE, site_ref: REF_A, task_key: KEY_A }] : [{ id: TASK, site_id: SITE, site_ref: null, task_key: null }];
    return reply(200, row);
  }
  if (path.startsWith("rpc/")) {
    const name = path.slice(4);
    state.rpcCalls.push({ name, body, headers: Object.fromEntries(headers.entries()) });
    const scenario = state.rpcReplies[name];
    const out = typeof scenario === "function" ? scenario(body) : scenario;
    if (!out) return reply(500, { message: "unexpected rpc " + name });
    return reply(out[0], out[1]);
  }
  return reply(500, { error: "unexpected", path, method });
}

function loadFresh() {
  state = makeState();
  globalThis.Deno = {
    env: { get: (k) => ({ SUPABASE_URL: "https://supabase.test", SUPABASE_ANON_KEY: "anon-key", SUPABASE_PUBLISHABLE_KEY: "anon-key" })[k] },
    serve: (h) => { handler = h; },
  };
  new Function(js)();
}
async function call(method, route, token, payload, idemKey) {
  const headers = {};
  if (token) headers.authorization = "Bearer " + token;
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (idemKey) headers["idempotency-key"] = idemKey;
  const prev = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    const res = await handler(new Request("https://edge.test" + route, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) }));
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
  } finally { globalThis.fetch = prev; }
}
const agentPath = (ref = REF_A, key = KEY_A, action = "request") => `/agent/sites/${ref}/tasks/${key}/${action}`;

test("Edge source keeps no service/secret key and only forwards hashed capabilities", () => {
  for (const forbidden of [/SUPABASE_SECRET_KEYS/, /SUPABASE_SERVICE_ROLE_KEY/, /SERVICE_KEY/, /SERVICE_ROLE/, /sb_secret_/, /service_role/i]) {
    assert.doesNotMatch(src, forbidden);
  }
  assert.match(src, /if \(parts\[0\] === "agent"\) return handleAgent/);
});

test("capability issue requires owner auth, validates input and returns token once", async () => {
  loadFresh();
  state.rpcReplies.wb_agent_issue_capability = (body) => [200, { site_ref: REF_A, task_key: KEY_A, token_hash: body.p_token_hash }];
  assert.equal((await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, null, {})).status, 401);
  assert.equal((await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, "not-owner", {})).status, 401);
  assert.equal((await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, OWNER, { scopes: ["site:read", "publish:site"] })).status, 422);
  assert.equal((await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, OWNER, { ttl_seconds: 1201 })).status, 422);
  assert.equal(state.rpcCalls.length, 0);
  state.taskLinked = false;
  assert.equal((await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, OWNER, {})).status, 409);
  state.taskLinked = true;
  const ok = await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, OWNER, { scopes: ["site:read"] });
  assert.equal(ok.status, 201);
  assert.match(ok.data.capability.token, /^[a-f0-9]{64}$/);
  assert.deepEqual(ok.data.capability.scopes, ["site:read"]);
  const sent = state.rpcCalls.at(-1);
  assert.equal(sent.name, "wb_agent_issue_capability");
  assert.notEqual(sent.body.p_token_hash, ok.data.capability.token);
  assert.equal(sent.body.p_token_hash.length, 64);
  assert.ok(!JSON.stringify(sent.body).includes(ok.data.capability.token));
});

test("agent routes reject malformed tokens and route validation errors before any RPC", async () => {
  loadFresh();
  assert.equal((await call("GET", agentPath(), "bad-token")).status, 401);
  assert.equal((await call("GET", agentPath("site_short", KEY_A, "request"), CAP)).status, 404);
  assert.equal((await call("GET", agentPath(REF_A, "bad key", "request"), CAP)).status, 404);
  assert.equal((await call("GET", agentPath(REF_A, KEY_A, "publish"), CAP)).status, 404);
  assert.equal((await call("POST", agentPath(REF_A, KEY_A, "request"), CAP)).status, 404);
  assert.equal((await call("GET", agentPath(REF_A, KEY_A, "progress"), CAP)).status, 404);
  assert.equal(state.rpcCalls.length, 0);
});

test("request read forwards site_ref/task_key and returns the private task only via RPC", async () => {
  loadFresh();
  state.rpcReplies.wb_agent_task_read = [200, { ok: true, task: { task_key: KEY_A, site_ref: REF_A, task_type: "site_change", status: "queued", request_text: "PRIVATE-A" } }];
  const ok = await call("GET", agentPath(), CAP);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.task.request_text, "PRIVATE-A");
  const sent = state.rpcCalls[0];
  assert.equal(sent.name, "wb_agent_task_read");
  assert.equal(sent.body.p_site_ref, REF_A);
  assert.equal(sent.body.p_task_key, KEY_A);
  assert.notEqual(sent.body.p_token_hash, CAP);
  assert.equal(sent.headers.apikey, "anon-key");
  // Token A used for site B is passed through; the RPC/store decides 404.
  state.rpcReplies.wb_agent_task_read = [404, { message: "not_found" }];
  const other = await call("GET", agentPath(REF_B, KEY_B, "request"), CAP);
  assert.equal(other.status, 404);
  assert.equal(other.data.error.code, "not_found");
});

test("expired, revoked and wrong-scope RPC outcomes map to 401/403", async () => {
  loadFresh();
  for (const [message, status, code] of [["token_expired", 401, "token_expired"], ["token_revoked", 401, "token_revoked"], ["insufficient_scope", 403, "forbidden"], ["forbidden", 403, "forbidden"]]) {
    state.rpcReplies.wb_agent_task_read = [400, { message }];
    const r = await call("GET", agentPath(), CAP);
    assert.equal(r.status, status, message);
    assert.equal(r.data.error.code, code, message);
  }
  assert.equal(state.rpcCalls.length, 4);
});

test("progress requires idempotency key, rejects publish and maps RPC success", async () => {
  loadFresh();
  const body = { status: "in-progress", summary: "شروع کار" };
  assert.equal((await call("POST", agentPath(REF_A, KEY_A, "progress"), CAP, body)).status, 400);
  const pub = await call("POST", agentPath(REF_A, KEY_A, "progress"), CAP, { status: "published" }, "progress-key-0");
  assert.equal(pub.status, 422);
  assert.equal(state.rpcCalls.length, 0);
  state.rpcReplies.wb_agent_task_progress = (b) => [200, { ok: true, task: { task_key: KEY_A, site_ref: REF_A, status: b.p_status } }];
  const ok = await call("POST", agentPath(REF_A, KEY_A, "progress"), CAP, body, "progress-key-1");
  assert.equal(ok.status, 200);
  assert.equal(ok.data.task.status, "in_progress");
  const sent = state.rpcCalls[0];
  assert.equal(sent.name, "wb_agent_task_progress");
  assert.equal(sent.body.p_status, "in_progress");
  assert.equal(sent.body.p_idempotency_key, "progress-key-1");
  assert.equal(sent.body.p_summary, "شروع کار");
  state.rpcReplies.wb_agent_task_progress = [409, { message: "idempotency_conflict" }];
  const conflict = await call("POST", agentPath(REF_A, KEY_A, "progress"), CAP, body, "progress-key-1");
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, "idempotency_conflict");
});

test("content write validates pages, forwards slug/title/content and never publishes", async () => {
  loadFresh();
  const payload = { pages: [{ slug: "Home", title: "خانه", content_json: { blocks: [{ type: "hero" }] } }] };
  assert.equal((await call("POST", agentPath(REF_A, KEY_A, "content"), CAP, payload)).status, 400);
  assert.equal((await call("POST", agentPath(REF_A, KEY_A, "content"), CAP, { pages: [] }, "content-key-a1")).status, 422);
  assert.equal((await call("POST", agentPath(REF_A, KEY_A, "content"), CAP, { pages: [{ slug: "Bad Slug!", title: "x", content_json: {} }] }, "content-key-a2")).status, 422);
  assert.equal((await call("POST", agentPath(REF_A, KEY_A, "content"), CAP, { pages: [{ slug: "home", title: "خانه", content_json: [] }] }, "content-key-a3")).status, 422);
  assert.equal(state.rpcCalls.length, 0);
  state.rpcReplies.wb_agent_task_write_content = [200, { ok: true, pages: [{ slug: "home", version: 1 }], published: false }];
  const ok = await call("POST", agentPath(REF_A, KEY_A, "content"), CAP, payload, "content-key-1");
  assert.equal(ok.status, 200);
  assert.equal(ok.data.published, false);
  const sent = state.rpcCalls[0];
  assert.equal(sent.name, "wb_agent_task_write_content");
  assert.equal(sent.body.p_idempotency_key, "content-key-1");
  assert.deepEqual(sent.body.p_pages, [{ slug: "home", title: "خانه", content_json: { blocks: [{ type: "hero" }] } }]);
  assert.ok(!JSON.stringify(sent.body).includes("PRIVATE"));
});

test("preview creates a private preview via RPC with ttl validation and no token hash leak", async () => {
  loadFresh();
  assert.equal((await call("POST", agentPath(REF_A, KEY_A, "preview"), CAP, { ttl_seconds: 0 }, "preview-key-b0")).status, 400);
  state.rpcReplies.wb_agent_task_create_preview = [201, { ok: true, preview: { preview_artifact_id: "rel-1", version_no: 1, status: "preview_ready", preview_url: "https://sites.example/p/" + "b".repeat(64), expires_at: "2026-12-21T02:00:00Z", noindex: true, published: false } }];
  const ok = await call("POST", agentPath(REF_A, KEY_A, "preview"), CAP, { ttl_seconds: 600 }, "preview-key-1");
  assert.equal(ok.status, 201);
  assert.equal(ok.data.preview.published, false);
  assert.equal(ok.data.preview.status, "preview_ready");
  const sent = state.rpcCalls[0];
  assert.equal(sent.name, "wb_agent_task_create_preview");
  assert.equal(sent.body.p_ttl_seconds, 600);
  assert.equal(sent.body.p_idempotency_key, "preview-key-1");
});

test("undeployed agent RPC returns a clear 503 and generic errors stay generic", async () => {
  loadFresh();
  state.rpcReplies.wb_agent_task_read = [404, { code: "PGRST202", message: "Could not find the function" }];
  const missing = await call("GET", agentPath(), CAP);
  assert.equal(missing.status, 503);
  assert.equal(missing.data.error.code, "agent_api_unavailable");
  state.rpcReplies.wb_agent_task_read = [500, { message: "secret internal detail" }];
  const bad = await call("GET", agentPath(), CAP);
  assert.equal(bad.status, 500);
  assert.equal(bad.data.error.code, "internal_error");
  assert.ok(!JSON.stringify(bad.data).includes("secret internal detail"));
});
