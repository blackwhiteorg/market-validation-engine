import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const src = fs.readFileSync(new URL("../../supabase/functions/website-builder-api/index.ts", import.meta.url), "utf8");
const js = stripTypeScriptTypes(src.replace(/^import .*$/m, ""), { mode: "transform" });

const OWNER = "11111111-1111-4111-8111-111111111111";
const VIEWER = "33333333-3333-4333-8333-333333333333";
const SITE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SITE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TASK = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SITE_REF = "site_0123456789abcdef";
const SITE_REF_B = "site_fedcba9876543210";
const TASK_KEY = "builder-panel-content-0001";
const TASK_KEY_B = "builder-panel-content-0002";

let handler;
let state;

function makeState() {
  return {
    sites: [
      { id: SITE, name: "A", site_type: "corporate", public_slug: "site-a", status: "draft", created_at: "2026-12-21T00:00:00.000Z", updated_at: "2026-12-21T00:00:00.000Z" },
      { id: SITE_B, name: "B", site_type: "corporate", public_slug: "site-b", status: "draft", created_at: "2026-12-21T00:00:00.000Z", updated_at: "2026-12-21T00:00:00.000Z" },
    ],
    members: { [OWNER]: "owner", [VIEWER]: "viewer" },
    tasks: [
      { id: TASK, site_id: SITE, site_ref: SITE_REF, task_key: TASK_KEY },
      { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", site_id: SITE, site_ref: SITE_REF_B, task_key: TASK_KEY_B },
      { id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", site_id: SITE, site_ref: null, task_key: null },
    ],
    caps: new Map(),
    rpcCalls: [],
    idem: new Map(),
  };
}

function eq(u, name) {
  const v = u.searchParams.get(name);
  return v && v.startsWith("eq.") ? decodeURIComponent(v.slice(3)) : null;
}
function reply(status, data) {
  return new Response(status === 204 ? "" : JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}
function sha(v) {
  return crypto.createHash("sha256").update(v).digest("hex");
}
function capCheck(b, scope) {
  const row = state.caps.get(b.p_token_hash);
  if (!row) return reply(400, { message: "invalid_capability" });
  if (row.revoked) return reply(400, { message: "token_revoked" });
  if (row.expires_at <= Date.now()) return reply(400, { message: "token_expired" });
  if (row.site_ref !== b.p_site_ref || row.task_key !== b.p_task_key) return reply(400, { message: "not_found" });
  if (!row.scopes.includes(scope)) return reply(400, { message: "insufficient_scope" });
  return null;
}

function mockFetch(url, init = {}) {
  const href = String(url);
  const method = (init.method || "GET").toUpperCase();
  const u = new URL(href);
  if (href === "https://supabase.test/auth/v1/user") {
    const tok = new Headers(init.headers).get("authorization") || "";
    const uid = tok.replace(/^Bearer\s+/, "");
    if (![OWNER, VIEWER].includes(uid)) return reply(401, { msg: "invalid" });
    return reply(200, { id: uid });
  }
  const path = u.pathname.replace(/^\/rest\/v1\//, "");
  const body = init.body ? JSON.parse(init.body) : undefined;
  if (path === "site_members") {
    const sid = eq(u, "site_id");
    const uid = eq(u, "user_id");
    const role = sid && state.members[uid] ? [{ role: state.members[uid], site_id: sid, user_id: uid }] : [];
    return reply(200, role);
  }
  if (path === "sites") {
    const id = eq(u, "id");
    return reply(200, state.sites.filter((s) => s.id === id));
  }
  if (path === "agent_tasks") {
    const id = eq(u, "id");
    const sid = eq(u, "site_id");
    const row = state.tasks.find((t) => t.id === id && t.site_id === sid);
    return reply(200, row ? [{ id: row.id, site_ref: row.site_ref, task_key: row.task_key }] : []);
  }
  if (path.startsWith("rpc/wb_agent_")) {
    const name = path.slice(4);
    state.rpcCalls.push({ name, body });
    if (name === "wb_agent_task_read" && state.readFail) return reply(state.readFail.status, state.readFail.data);
    if (name === "wb_agent_issue_capability") {
      if (!/^[0-9a-f]{64}$/.test(body.p_token_hash)) return reply(400, { message: "validation_failed: hash" });
      const expires_at = Date.now() + (body.p_ttl_seconds ?? 1200) * 1000;
      state.caps.set(body.p_token_hash, { site_ref: body.p_site_ref, task_key: body.p_task_key, scopes: body.p_scopes, expires_at, revoked: false });
      return reply(200, { expires_at: new Date(expires_at).toISOString() });
    }
    // Idempotency replay at the RPC layer: same key + same payload returns stored result.
    const idemKey = body.p_idempotency_key;
    if (idemKey) {
      const slot = name + ":" + idemKey;
      const prev = state.idem.get(slot);
      const sig = JSON.stringify({ ...body, p_idempotency_key: undefined });
      if (prev) {
        if (prev.sig !== sig) return reply(409, { code: "23505", message: "idempotency_conflict" });
        return reply(200, prev.result);
      }
      const fail = capCheck(body, name === "wb_agent_task_progress" ? "task:progress" : name === "wb_agent_task_write_content" ? "content:write" : "preview:create");
      if (fail) return fail;
      let result;
      if (name === "wb_agent_task_progress") result = { status: body.p_status, note: body.p_note ?? null };
      else if (name === "wb_agent_task_write_content") result = { pages: body.p_pages.length };
      else result = { preview_id: "prv-0001", preview_url: "https://sites.chabooksaz.ir/p/fake-preview-token" };
      state.idem.set(slot, { sig, result });
      return reply(200, result);
    }
    if (name === "wb_agent_task_read") {
      const fail = capCheck(body, "site:read");
      if (fail) return fail;
      return reply(200, { task_type: "content", status: "in_progress", request_text: "PRIVATE customer text" });
    }
    return reply(400, { message: "validation_failed: idempotency_key" });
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
  assert.equal(typeof handler, "function");
}

async function call(method, route, token, payload, idemKey) {
  const headers = {};
  if (token) headers.authorization = "Bearer " + token;
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (idemKey) headers["idempotency-key"] = idemKey;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    const req = new Request("https://edge.test" + route, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
    const res = await handler(req);
    return { status: res.status, data: await res.json() };
  } finally {
    globalThis.fetch = prevFetch;
  }
}

async function issueCap(payload = {}, token = OWNER, task = TASK) {
  const res = await call("POST", `/sites/${SITE}/tasks/${task}/capability`, token, payload);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.capability.token;
}
const base = `/agent/sites/${SITE_REF}/tasks/${TASK_KEY}`;

test("capability issue enforces role, linked task, scopes, ttl and sends only the hash", async () => {
  loadFresh();
  const viewer = await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, VIEWER, {});
  assert.equal(viewer.status, 403);
  const unlinked = await call("POST", `/sites/${SITE}/tasks/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/capability`, OWNER, {});
  assert.equal(unlinked.status, 409);
  assert.equal(unlinked.data.error.code, "task_not_linked");
  const missing = await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, OWNER, undefined);
  // empty body parses as {}, so a valid request is created
  assert.equal(missing.status, 201);
  const badScope = await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, OWNER, { scopes: ["publish:site"] });
  assert.equal(badScope.status, 422);
  const badTtl = await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, OWNER, { ttl_seconds: 99999 });
  assert.equal(badTtl.status, 422);
  const res = await call("POST", `/sites/${SITE}/tasks/${TASK}/capability`, OWNER, { scopes: ["site:read", "preview:create"], ttl_seconds: 600 });
  assert.equal(res.status, 201);
  const cap = res.data.capability;
  assert.match(cap.token, /^[0-9a-f]{64}$/);
  assert.deepEqual(cap.scopes, ["site:read", "preview:create"]);
  assert.equal(cap.site_ref, SITE_REF);
  assert.equal(cap.task_key, TASK_KEY);
  const rpc = state.rpcCalls.filter((c) => c.name === "wb_agent_issue_capability").at(-1);
  assert.equal(rpc.body.p_token_hash, sha(cap.token));
  assert.equal(JSON.stringify(rpc.body).includes(cap.token), false);
  assert.equal(JSON.stringify(state.caps).includes(cap.token), false);
});

test("valid capability reads the private request with hash-only RPC call", async () => {
  loadFresh();
  const cap = await issueCap();
  const res = await call("GET", base + "/request", cap);
  assert.equal(res.status, 200);
  assert.equal(res.data.data.request_text, "PRIVATE customer text");
  const rpc = state.rpcCalls.filter((c) => c.name === "wb_agent_task_read").at(-1);
  assert.equal(rpc.body.p_token_hash, sha(cap));
  assert.equal(rpc.body.p_site_ref, SITE_REF);
  assert.equal(rpc.body.p_task_key, TASK_KEY);
  assert.equal(JSON.stringify(rpc.body).includes(cap), false);
  // token never appears in the URL, only in the Authorization header
  assert.equal(base.includes(cap), false);
});

test("capability for another site or task gets 404 and no private data", async () => {
  loadFresh();
  const cap = await issueCap();
  const otherSite = await call("GET", `/agent/sites/${SITE_REF_B}/tasks/${TASK_KEY_B}/request`, cap);
  assert.equal(otherSite.status, 404);
  assert.equal(JSON.stringify(otherSite.data).includes("PRIVATE"), false);
  const otherTask = await call("GET", `/agent/sites/${SITE_REF}/tasks/${TASK_KEY_B}/request`, cap);
  assert.equal(otherTask.status, 404);
  const badRef = await call("GET", `/agent/sites/not-a-ref/tasks/${TASK_KEY}/request`, cap);
  assert.equal(badRef.status, 404);
});

test("expired and revoked capabilities are rejected with 401", async () => {
  loadFresh();
  const cap = await issueCap();
  const hash = sha(cap);
  state.caps.get(hash).expires_at = Date.now() - 1000;
  const expired = await call("GET", base + "/request", cap);
  assert.equal(expired.status, 401);
  assert.equal(expired.data.error.code, "token_expired");
  state.caps.get(hash).expires_at = Date.now() + 60000;
  state.caps.get(hash).revoked = true;
  const revoked = await call("GET", base + "/request", cap);
  assert.equal(revoked.status, 401);
  assert.equal(revoked.data.error.code, "token_revoked");
  // unknown but well-formed capability is rejected too
  const unknown = await call("GET", base + "/request", "a".repeat(64));
  assert.equal(unknown.status, 401);
  assert.equal(unknown.data.error.code, "invalid_capability");
});

test("malformed or missing capability format is rejected before any RPC", async () => {
  loadFresh();
  const noAuth = await call("GET", base + "/request", null);
  assert.equal(noAuth.status, 401);
  for (const bad of ["short", "z".repeat(64), "a".repeat(63), "a".repeat(65), "user-jwt-token"]) {
    const res = await call("GET", base + "/request", bad);
    assert.equal(res.status, 401);
    assert.equal(res.data.error.code, "invalid_capability");
  }
  assert.equal(state.rpcCalls.length, 0);
});

test("progress requires Idempotency-Key, rejects published and replays idempotently", async () => {
  loadFresh();
  const cap = await issueCap();
  const route = base + "/progress";
  const noKey = await call("POST", route, cap, { status: "in_progress" });
  assert.equal(noKey.status, 400);
  const published = await call("POST", route, cap, { status: "published" }, "idem-progress-0001");
  assert.equal(published.status, 422);
  const bad = await call("POST", route, cap, { status: "done" }, "idem-progress-0002");
  assert.equal(bad.status, 422);
  for (const status of ["in_progress", "ready-for-preview", "needs-customer", "partial", "blocked"]) {
    const res = await call("POST", route, cap, { status }, "idem-progress-" + status);
    assert.equal(res.status, 200, status);
    assert.equal(res.data.progress.status, status);
  }
  const first = await call("POST", route, cap, { status: "in_progress", note: "step 1" }, "idem-progress-0003");
  assert.equal(first.status, 200);
  const replay = await call("POST", route, cap, { status: "in_progress", note: "step 1" }, "idem-progress-0003");
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.data, first.data);
  const calls = state.rpcCalls.filter((c) => c.name === "wb_agent_task_progress" && c.body.p_idempotency_key === "idem-progress-0003");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.p_token_hash, sha(cap));
  const conflict = await call("POST", route, cap, { status: "partial" }, "idem-progress-0003");
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, "idempotency_conflict");
});

test("content write validates pages and scopes to the capability hash", async () => {
  loadFresh();
  const cap = await issueCap();
  const route = base + "/content";
  const noKey = await call("POST", route, cap, { pages: [{ slug: "home", title: "خانه", content_json: { blocks: [] } }] });
  assert.equal(noKey.status, 400);
  const empty = await call("POST", route, cap, { pages: [] }, "idem-content-0001");
  assert.equal(empty.status, 422);
  const badSlug = await call("POST", route, cap, { pages: [{ slug: "Bad Slug!", title: "x", content_json: {} }] }, "idem-content-0002");
  assert.equal(badSlug.status, 422);
  const badTitle = await call("POST", route, cap, { pages: [{ slug: "home", title: "x".repeat(201), content_json: {} }] }, "idem-content-0003");
  assert.equal(badTitle.status, 422);
  const big = await call("POST", route, cap, { pages: [{ slug: "home", title: "x", content_json: { blob: "y".repeat(66000) } }] }, "idem-content-0004");
  assert.equal(big.status, 400);
  assert.equal(big.data.error.code, "invalid_request");
  const ok = await call("POST", route, cap, { pages: [{ slug: "home", title: "خانه", content_json: { blocks: [{ type: "hero" }] } }] }, "idem-content-0005");
  assert.equal(ok.status, 200);
  assert.equal(ok.data.content.pages, 1);
  const replay = await call("POST", route, cap, { pages: [{ slug: "home", title: "خانه", content_json: { blocks: [{ type: "hero" }] } }] }, "idem-content-0005");
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.data, ok.data);
  const rpc = state.rpcCalls.filter((c) => c.name === "wb_agent_task_write_content").at(-1);
  assert.equal(rpc.body.p_token_hash, sha(cap));
  assert.equal(JSON.stringify(rpc.body).includes(cap), false);
});

test("preview requires key, returns private noindex preview and no publish route exists", async () => {
  loadFresh();
  const cap = await issueCap();
  const route = base + "/preview";
  const noKey = await call("POST", route, cap, {});
  assert.equal(noKey.status, 400);
  const badTtl = await call("POST", route, cap, { ttl_seconds: 1 }, "idem-preview-0001");
  assert.equal(badTtl.status, 422);
  const res = await call("POST", route, cap, { ttl_seconds: 300 }, "idem-preview-0002");
  assert.equal(res.status, 201);
  assert.equal(res.data.preview.preview_ready, true);
  assert.equal(res.data.preview.noindex, true);
  assert.equal(res.data.preview.published, false);
  assert.equal(res.data.preview.preview_id, "prv-0001");
  const rpc = state.rpcCalls.filter((c) => c.name === "wb_agent_task_create_preview").at(-1);
  assert.equal(rpc.body.p_ttl_seconds, 300);
  assert.equal(rpc.body.p_token_hash, sha(cap));
  for (const [method, action, payload] of [["POST", "publish", {}], ["POST", "release", {}], ["DELETE", "request", undefined], ["PUT", "content", {}]]) {
    const r = await call(method, base + "/" + action, cap, payload, "idem-extra-0001");
    assert.equal(r.status, 404, method + " " + action);
  }
});

test("RPC errors map to safe statuses without leaking internal messages", async () => {
  loadFresh();
  const cap = await issueCap();
  const limited = await issueCap({ scopes: ["site:read"] });
  const contentDenied = await call("POST", base + "/content", limited, { pages: [{ slug: "home", title: "x", content_json: {} }] }, "idem-scope-0001");
  assert.equal(contentDenied.status, 403);
  assert.equal(contentDenied.data.error.code, "insufficient_scope");
  // force a missing RPC (PGRST202 -> 503) and an unknown error (-> 500)
  const originalRpc = state.rpcCalls;
  state.readFail = { status: 404, data: { code: "PGRST202", message: "secret-db-detail internal" } };
  const missing = await call("GET", base + "/request", cap);
  state.readFail = { status: 500, data: { code: "XX000", message: "secret-db-detail" } };
  const unknown = await call("GET", base + "/request", cap);
  state.readFail = null;
  assert.equal(missing.status, 503);
  assert.equal(missing.data.error.code, "agent_api_unavailable");
  assert.equal(unknown.status, 500);
  assert.equal(unknown.data.error.code, "internal_error");
  assert.equal(JSON.stringify(unknown.data).includes("secret-db-detail"), false);
  assert.ok(Array.isArray(originalRpc));
  // source never references service role keys
  assert.doesNotMatch(src, /service_role|SERVICE_ROLE|SUPABASE_SERVICE/);
  assert.equal(JSON.stringify(state.caps).includes(cap), false);
});
