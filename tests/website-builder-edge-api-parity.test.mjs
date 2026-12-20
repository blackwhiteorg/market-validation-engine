import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const src = fs.readFileSync(new URL("../supabase/functions/website-builder-api/index.ts", import.meta.url), "utf8");
const js = stripTypeScriptTypes(src.replace(/^import .*$/m, ""), { mode: "transform" });

const OWNER = "11111111-1111-4111-8111-111111111111";
const EDITOR = "22222222-2222-4222-8222-222222222222";
const VIEWER = "33333333-3333-4333-8333-333333333333";
const OUTSIDER = "44444444-4444-4444-8444-444444444444";
const SITE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RELEASE = "rel-20261218-01";

let handler;
let state;

function makeState() {
  return {
    sites: [{ id: SITE, owner_id: OWNER, name: "Demo", slug: "demo", site_type: "corporate", status: "draft", created_at: "2026-12-18T00:00:00.000Z", updated_at: "2026-12-18T00:00:00.000Z" }],
    members: { [OWNER]: "owner", [EDITOR]: "editor", [VIEWER]: "viewer" },
    pages: [
      { id: "page-1", site_id: SITE, slug: "home", title: "Home", content_json: { blocks: [] }, status: "draft", version: 1, created_at: "2026-12-18T01:00:00.000Z", updated_at: "2026-12-18T02:00:00.000Z", deleted_at: null },
    ],
    releases: [{ id: RELEASE, site_id: SITE, version_no: 3, status: "preview_ready" }],
    tokens: [],
    idem: [],
    tasks: [],
    events: [],
    lastPagesUrl: null,
    lastPagesPrefer: null,
    createCalls: [],
  };
}

function eq(u, name) {
  const v = u.searchParams.get(name);
  return v && v.startsWith("eq.") ? decodeURIComponent(v.slice(3)) : null;
}
function reply(status, data, total) {
  const text = status === 204 ? "" : JSON.stringify(data);
  const headers = { "content-type": "application/json" };
  if (typeof total === "number") {
    const end = Array.isArray(data) && data.length ? data.length - 1 : 0;
    headers["content-range"] = `${end}/${total}`;
  }
  return new Response(text, { status, headers });
}
function pagesQuery(u) {
  const rows = state.pages.filter((p) => p.site_id === eq(u, "site_id") && p.deleted_at === null);
  const or = u.searchParams.get("or");
  const m = or && /^\(created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)\)$/.exec(or);
  const after = m ? { ts: decodeURIComponent(m[1]), id: decodeURIComponent(m[3]) } : null;
  const page = rows
    .filter((p) => !after || p.created_at < after.ts || (p.created_at === after.ts && p.id < after.id))
    .sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : (a.created_at < b.created_at ? 1 : -1)));
  return { rows: page, after };
}
function hasIdem(body) {
  return state.idem.some((r) => r.scope === body.scope && r.key === body.key);
}

function mockFetch(url, init = {}) {
  const href = String(url);
  const method = (init.method || "GET").toUpperCase();
  const u = new URL(href);
  if (href === "https://supabase.test/auth/v1/user") {
    const tok = new Headers(init.headers).get("authorization") || "";
    const uid = tok.replace(/^Bearer\s+/, "");
    if (![OWNER, EDITOR, VIEWER, OUTSIDER].includes(uid)) return reply(401, { msg: "invalid" });
    return reply(200, { id: uid });
  }
  const path = u.pathname.replace(/^\/rest\/v1\//, "");
  const body = init.body ? JSON.parse(init.body) : undefined;
  if (path === "site_members") {
    const sid = eq(u, "site_id");
    const uid = eq(u, "user_id");
    const role = sid === SITE && state.members[uid] ? [{ role: state.members[uid], site_id: sid, user_id: uid }] : [];
    return reply(200, role);
  }
  if (path === "rpc/wb_create_site") {
    state.createCalls.push({ href, body });
    const uid = new Headers(init.headers).get("authorization")?.replace(/^Bearer\s+/, "") || "";
    const name = typeof body?.p_name === "string" ? body.p_name.trim() : "";
    const type = body?.p_site_type;
    const slug = typeof body?.p_public_slug === "string" ? body.p_public_slug : "";
    if (!name || name.length > 80) return reply(400, { code: "22023", message: "validation_failed: name" });
    if (!["corporate", "catalog", "shop"].includes(type)) return reply(400, { code: "22023", message: "validation_failed: site_type" });
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug)) return reply(400, { code: "22023", message: "validation_failed: public_slug" });
    if (state.sites.some((s) => s.public_slug === slug)) return reply(409, { code: "23505", message: "duplicate key value" });
    const now = new Date().toISOString();
    const row = { id: crypto.randomUUID(), owner_id: uid, public_slug: slug, name, site_type: type, status: "draft", created_at: now, updated_at: now };
    state.sites.push(row);
    return reply(201, row);
  }
  if (path === "sites") {
    const id = eq(u, "id");
    if (method === "GET") return reply(200, id ? state.sites.filter((s) => s.id === id) : state.sites);
    if (method === "POST") {
      const row = { id: crypto.randomUUID(), owner_id: OWNER, status: "draft", created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...body };
      state.sites.push(row);
      return reply(201, [row]);
    }
    if (method === "DELETE") {
      state.sites = state.sites.filter((s) => s.id !== id);
      return reply(204, null);
    }
  }
  if (path === "idempotency_keys") {
    const scope = eq(u, "scope");
    const key = eq(u, "key");
    if (method === "GET") return reply(200, state.idem.filter((r) => r.scope === scope && r.key === key));
    if (method === "POST") {
      if (hasIdem(body)) return reply(409, { code: "23505" });
      state.idem.push({ ...body });
      return reply(201, [body]);
    }
    if (method === "DELETE") {
      state.idem = state.idem.filter((r) => !(r.scope === scope && r.key === key));
      return reply(204, null);
    }
  }
  if (path === "site_pages") {
    state.lastPagesUrl = href;
    state.lastPagesPrefer = new Headers(init.headers).get("prefer");
    const { rows } = pagesQuery(u);
    const limit = Number(u.searchParams.get("limit") || rows.length || 1);
    return reply(200, rows.slice(0, limit), rows.length);
  }
  if (path === "site_releases") return reply(200, state.releases.filter((r) => r.id === eq(u, "id") && r.site_id === eq(u, "site_id")));
  if (path === "release_preview_tokens") {
    const row = { id: crypto.randomUUID(), ...body };
    state.tokens.push(row);
    return reply(201, [row]);
  }
  if (path === "agent_tasks") {
    if (method === "POST") {
      const row = { id: crypto.randomUUID(), status: "queued", created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...body };
      state.tasks.push(row);
      return reply(201, [row]);
    }
    if (method === "DELETE") {
      const id = eq(u, "id");
      state.tasks = state.tasks.filter((t) => t.id !== id);
      return reply(204, null);
    }
  }
  if (path === "task_events") {
    if (method === "POST") {
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body };
      state.events.push(row);
      return reply(201, [row]);
    }
    if (method === "DELETE") {
      const id = eq(u, "id");
      state.events = state.events.filter((e) => e.id !== id);
      return reply(204, null);
    }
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
    const req = new Request("https://edge.test" + route, {
      method,
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const res = await handler(req);
    const data = await res.json();
    return { status: res.status, data };
  } finally {
    globalThis.fetch = prevFetch;
  }
}

test("new routes require auth and enforce membership roles", async () => {
  loadFresh();
  const routes = [
    ["GET", `/sites/${SITE}/pages`],
    ["GET", `/sites/${SITE}/previews/${RELEASE}`],
    ["POST", `/sites/${SITE}/previews/${RELEASE}/token`],
  ];
  for (const [method, route] of routes) {
    const noAuth = await call(method, route, null, method === "POST" ? {} : undefined);
    assert.equal(noAuth.status, 401);
    const bad = await call(method, route, "not-a-user", method === "POST" ? {} : undefined);
    assert.equal(bad.status, 401);
    const outsider = await call(method, route, OUTSIDER, method === "POST" ? {} : undefined);
    assert.equal(outsider.status, 404);
    assert.equal(outsider.data.error.code, "not_found");
  }
  const viewerPages = await call("GET", `/sites/${SITE}/pages`, VIEWER);
  assert.equal(viewerPages.status, 200);
  const viewerMeta = await call("GET", `/sites/${SITE}/previews/${RELEASE}`, VIEWER);
  assert.equal(viewerMeta.status, 403);
  assert.equal(viewerMeta.data.error.code, "forbidden");
  const viewerToken = await call("POST", `/sites/${SITE}/previews/${RELEASE}/token`, VIEWER, {});
  assert.equal(viewerToken.status, 403);
});

test("GET pages lists live pages ordered with pagination envelope", async () => {
  loadFresh();
  state.pages.push({ id: "page-del", site_id: SITE, slug: "old", title: "Old", content_json: {}, status: "draft", version: 1, created_at: "2026-12-18T01:00:00.000Z", updated_at: "2026-12-18T01:00:00.000Z", deleted_at: "2026-12-18T03:00:00.000Z" });
  const res = await call("GET", `/sites/${SITE}/pages`, EDITOR);
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.data.length, 1);
  assert.equal(res.data.data[0].slug, "home");
  assert.equal(res.data.page.has_more, false);
});

test("GET preview validates id, scopes to site, and returns noindex metadata", async () => {
  loadFresh();
  const bad = await call("GET", `/sites/${SITE}/previews/bad%20id`, OWNER);
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error.code, "invalid_request");
  const missing = await call("GET", `/sites/${SITE}/previews/rel-missing`, OWNER);
  assert.equal(missing.status, 404);
  const ok = await call("GET", `/sites/${SITE}/previews/${RELEASE}`, EDITOR);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data, { ok: true, preview: { release_id: RELEASE, version_no: 3, status: "preview_ready", noindex: true } });
  state.releases[0].site_id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const cross = await call("GET", `/sites/${SITE}/previews/${RELEASE}`, OWNER);
  assert.equal(cross.status, 404);
});

test("GET pages pagination sends limit and cursor to REST and walks all rows", async () => {
  loadFresh();
  const mk = (n, created) => ({ id: crypto.randomUUID(), site_id: SITE, slug: `p-${n}`, title: `P${n}`, content_json: {}, status: "draft", version: 1, created_at: created, updated_at: created, deleted_at: null });
  state.pages = [mk(1, "2026-12-18T01:00:00.000Z"), mk(2, "2026-12-18T02:00:00.000Z"), mk(3, "2026-12-18T03:00:00.000Z")];
  const first = await call("GET", `/sites/${SITE}/pages?limit=2`, EDITOR);
  assert.equal(first.status, 200);
  assert.equal(first.data.data.length, 2);
  assert.equal(first.data.page.has_more, true);
  assert.equal(typeof first.data.page.next_cursor, "string");
  assert.deepEqual(first.data.data.map((p) => p.slug), ["p-3", "p-2"]);
  assert.match(state.lastPagesUrl, /[?&]limit=2(&|$)/);
  assert.match(state.lastPagesUrl, /order=created_at\.desc,id\.desc/);
  assert.equal(new URL(state.lastPagesUrl).searchParams.get("or"), null);
  assert.equal(state.lastPagesPrefer, "count=exact");
  const second = await call("GET", `/sites/${SITE}/pages?limit=2&cursor=${encodeURIComponent(first.data.page.next_cursor)}`, EDITOR);
  assert.equal(second.status, 200);
  assert.deepEqual(second.data.data.map((p) => p.slug), ["p-1"]);
  assert.equal(second.data.page.has_more, false);
  assert.equal(second.data.page.next_cursor, null);
  assert.match(state.lastPagesUrl, /or=\(created_at\.lt\./);
});

test("GET pages uses default limit 20 and rejects bad limit or cursor", async () => {
  loadFresh();
  const def = await call("GET", `/sites/${SITE}/pages`, VIEWER);
  assert.equal(def.status, 200);
  assert.match(state.lastPagesUrl, /[?&]limit=20(&|$)/);
  assert.deepEqual(def.data.page, { next_cursor: null, has_more: false });
  for (const bad of ["0", "51", "abc", "-1", "1.5"]) {
    const res = await call("GET", `/sites/${SITE}/pages?limit=${encodeURIComponent(bad)}`, EDITOR);
    assert.equal(res.status, 422, `limit=${bad}`);
    assert.equal(res.data.error.code, "validation_failed");
    assert.equal(res.data.error.fields.limit, "invalid");
  }
  const badCursor = await call("GET", `/sites/${SITE}/pages?cursor=not-a-cursor`, EDITOR);
  assert.equal(badCursor.status, 422);
  assert.equal(badCursor.data.error.fields.cursor, "invalid");
  const unauthorized = await call("GET", `/sites/${SITE}/pages?limit=2`, OUTSIDER);
  assert.equal(unauthorized.status, 404);
});

test("POST preview token hashes token at rest and validates ttl and release status", async () => {
  loadFresh();
  const badTtl = await call("POST", `/sites/${SITE}/previews/${RELEASE}/token`, OWNER, { ttl_seconds: 7 * 24 * 3600 + 1 });
  assert.equal(badTtl.status, 400);
  assert.equal(badTtl.data.error.code, "invalid_request");
  const zeroTtl = await call("POST", `/sites/${SITE}/previews/${RELEASE}/token`, OWNER, { ttl_seconds: 0 });
  assert.equal(zeroTtl.status, 400);
  state.releases[0].status = "draft";
  const notReady = await call("POST", `/sites/${SITE}/previews/${RELEASE}/token`, OWNER, {});
  assert.equal(notReady.status, 409);
  assert.equal(notReady.data.error.code, "preview_not_ready");
  state.releases[0].status = "approved";
  const before = Date.now();
  const res = await call("POST", `/sites/${SITE}/previews/${RELEASE}/token`, EDITOR, { ttl_seconds: 120 });
  assert.equal(res.status, 201);
  assert.equal(res.data.ok, true);
  const p = res.data.preview;
  assert.equal(p.release_id, RELEASE);
  assert.equal(p.version_no, 3);
  assert.equal(p.status, "approved");
  assert.equal(p.noindex, true);
  assert.ok(p.preview_url.startsWith("https://sites.chabooksaz.ir/p/"));
  const raw = p.preview_url.slice("https://sites.chabooksaz.ir/p/".length);
  assert.match(raw, /^[0-9a-f]{64}$/);
  assert.equal(state.tokens.length, 1);
  const row = state.tokens[0];
  assert.equal(row.site_id, SITE);
  assert.equal(row.release_id, RELEASE);
  assert.equal(row.created_by, EDITOR);
  assert.match(row.token_hash, /^[0-9a-f]{64}$/);
  assert.equal(row.expires_at, p.expires_at);
  const expires = Date.parse(p.expires_at);
  assert.ok(expires >= before + 120000 && expires <= Date.now() + 120000 + 5000);
  assert.deepEqual(JSON.parse(row.scopes_json), ["read:release", "read:assets"]);
  assert.equal(row.revoked_at, null);
  const crypto = await import("node:crypto");
  const expectedHash = crypto.createHash("sha256").update(raw).digest("hex");
  assert.equal(row.token_hash, expectedHash);
  assert.equal(JSON.stringify(state.tokens).includes(raw), false);
  const def = await call("POST", `/sites/${SITE}/previews/${RELEASE}/token`, OWNER, {});
  assert.equal(def.status, 201);
  const diff = Date.parse(def.data.preview.expires_at) - Date.now();
  assert.ok(diff > 47.9 * 3600 * 1000 && diff <= 48 * 3600 * 1000 + 5000);
  const del = state.tokens[1];
  assert.equal(JSON.stringify(del).includes(def.data.preview.preview_url.split("/p/")[1]), false);
});

test("POST /sites requires Idempotency-Key and replays stored response", async () => {
  loadFresh();
  const missing = await call("POST", "/sites", OWNER, { name: "My Site", site_type: "corporate" });
  assert.equal(missing.status, 400);
  assert.equal(missing.data.error.code, "invalid_request");
  const shortKey = await call("POST", "/sites", OWNER, { name: "My Site", site_type: "corporate" }, "short");
  assert.equal(shortKey.status, 400);
  assert.equal(state.sites.length, 1);
  const first = await call("POST", "/sites", OWNER, { name: "My Site", site_type: "corporate" }, "idem-site-0001");
  assert.equal(first.status, 201);
  assert.equal(first.data.ok, true);
  const createdId = first.data.site.id;
  assert.ok(createdId);
  assert.equal(state.sites.length, 2);
  const replay = await call("POST", "/sites", OWNER, { name: "My Site", site_type: "corporate" }, "idem-site-0001");
  assert.equal(replay.status, 201);
  assert.deepEqual(replay.data, first.data);
  assert.equal(state.sites.length, 2);
  const conflict = await call("POST", "/sites", OWNER, { name: "Other Site", site_type: "corporate" }, "idem-site-0001");
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, "idempotency_conflict");
  assert.equal(state.sites.length, 2);
  const otherUser = await call("POST", "/sites", EDITOR, { name: "Other Site", site_type: "corporate" }, "idem-site-0001");
  assert.equal(otherUser.status, 201);
  assert.equal(state.sites.length, 3);
});

test("POST /sites creates through wb_create_site RPC, not a direct REST insert", async () => {
  loadFresh();
  const first = await call("POST", "/sites", OWNER, { name: "RPC Site", site_type: "catalog" }, "idem-rpc-0001");
  assert.equal(first.status, 201);
  assert.equal(first.data.site.name, "RPC Site");
  assert.equal(state.createCalls.length, 1);
  assert.match(state.createCalls[0].href, /\/rest\/v1\/rpc\/wb_create_site$/);
  assert.equal(state.createCalls[0].body.p_name, "RPC Site");
  assert.equal(state.createCalls[0].body.p_site_type, "catalog");
  assert.match(state.createCalls[0].body.p_public_slug, /^[a-z0-9][a-z0-9-]{1,62}$/);
  assert.equal("owner_id" in state.createCalls[0].body, false);
  const replay = await call("POST", "/sites", OWNER, { name: "RPC Site", site_type: "catalog" }, "idem-rpc-0001");
  assert.equal(replay.status, 201);
  assert.deepEqual(replay.data, first.data);
  assert.equal(state.createCalls.length, 1);
  const badType = await call("POST", "/sites", OWNER, { name: "RPC Site", site_type: "blog" }, "idem-rpc-0002");
  assert.equal(badType.status, 422);
  assert.equal(badType.data.error.code, "validation_failed");
  assert.equal(state.createCalls.length, 1);
});

test("POST requests returns 202 and replays without duplicate task or event", async () => {
  loadFresh();
  const route = `/sites/${SITE}/requests`;
  const body = { request_text: "Update the homepage headline", task_type: "content" };
  const viewer = await call("POST", route, VIEWER, body, "idem-req-0001");
  assert.equal(viewer.status, 403);
  const missing = await call("POST", route, EDITOR, body);
  assert.equal(missing.status, 400);
  assert.equal(missing.data.error.code, "invalid_request");
  assert.equal(state.tasks.length, 0);
  const first = await call("POST", route, EDITOR, body, "idem-req-0001");
  assert.equal(first.status, 202);
  assert.equal(first.data.ok, true);
  assert.equal(first.data.task.status, "queued");
  assert.equal(first.data.task.site_id, SITE);
  assert.equal(first.data.task.created_by, EDITOR);
  assert.equal(first.data.event.event_type, "task.created");
  assert.equal(state.tasks.length, 1);
  assert.equal(state.events.length, 1);
  const replay = await call("POST", route, EDITOR, body, "idem-req-0001");
  assert.equal(replay.status, 202);
  assert.deepEqual(replay.data, first.data);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.events.length, 1);
  const conflict = await call("POST", route, EDITOR, { request_text: "Different request text", task_type: "content" }, "idem-req-0001");
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, "idempotency_conflict");
  assert.equal(state.tasks.length, 1);
  assert.equal(state.events.length, 1);
  const scoped = await call("POST", route, OWNER, { request_text: "Update the homepage headline", task_type: "content" }, "idem-req-0002");
  assert.equal(scoped.status, 202);
  assert.notEqual(scoped.data.task.id, first.data.task.id);
  assert.equal(state.tasks.length, 2);
});
