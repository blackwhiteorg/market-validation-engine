import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";

// Offline bridge test: the real website-builder-api source runs against a mock
// GitHub Issues API and a mock Supabase REST API. No network, no secret.
const src = fs.readFileSync(new URL("../supabase/functions/website-builder-api/index.ts", import.meta.url), "utf8");
const js = stripTypeScriptTypes(src.replace(/^import .*$/m, ""), { mode: "transform" });

const OWNER = "11111111-1111-4111-8111-111111111111";
const VIEWER = "33333333-3333-4333-8333-333333333333";
const SITE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REPO_PATH = "/repos/blackwhiteorg/market-validation-engine";
const PRIVATE_TEXT = "متن خصوصی مشتری: user@example.test و کد پیگیری PRIVATE-42";

let handler;
let state;

function makeState(options = {}) {
  return {
    env: options.token === null ? {} : { WEBSITE_BUILDER_GITHUB_TOKEN: options.token ?? "ghp_test_token_value" },
    sites: [{
      id: SITE, owner_id: OWNER, name: "فروشگاه نمونه", site_type: "shop", public_slug: "shop-demo",
      status: "draft", created_at: "2026-12-20T00:00:00.000Z", updated_at: "2026-12-20T00:00:00.000Z",
    }],
    members: { [OWNER]: "owner", [VIEWER]: "viewer" },
    tasks: [],
    events: [],
    idem: [],
    issues: new Map(),
    nextIssue: 701,
    ghCalls: [],
    schemaReady: options.schemaReady !== false,
    failIssue: false,
  };
}

function eq(u, name) {
  const v = u.searchParams.get(name);
  if (v === null) return null;
  return v.startsWith("eq.") ? decodeURIComponent(v.slice(3)) : v;
}
function reply(status, data) {
  if (status === 204) return new Response(null, { status });
  return new Response(JSON.stringify(data), {
    status, headers: { "content-type": "application/json" },
  });
}

function githubFetch(u, method, body) {
  state.ghCalls.push({ method, path: u.pathname, body });
  if (method === "POST" && u.pathname === `${REPO_PATH}/issues`) {
    if (state.failIssue) return reply(503, { message: "github unavailable" });
    const number = state.nextIssue++;
    const issue = {
      number, title: body.title, body: body.body, state: "open",
      labels: (body.labels || []).map((name) => ({ name })),
      html_url: `https://github.invalid/blackwhiteorg/market-validation-engine/issues/${number}`,
    };
    state.issues.set(number, issue);
    return reply(201, issue);
  }
  const m = new RegExp(`^${REPO_PATH}/issues/(\\d+)$`).exec(u.pathname);
  if (m && method === "GET") {
    const issue = state.issues.get(Number(m[1]));
    return issue ? reply(200, issue) : reply(404, { message: "not found" });
  }
  if (m && method === "PATCH") {
    const issue = state.issues.get(Number(m[1]));
    if (!issue) return reply(404, { message: "not found" });
    if (body.state) issue.state = body.state;
    if (Array.isArray(body.labels)) issue.labels = body.labels.map((name) => (typeof name === "string" ? { name } : name));
    return reply(200, issue);
  }
  return reply(404, { message: "not found" });
}

function restFetch(u, method, body) {
  const path = u.pathname.replace(/^\/rest\/v1\//, "");
  if (path === "site_members") {
    const sid = eq(u, "site_id");
    const uid = eq(u, "user_id");
    const role = sid === SITE && state.members[uid] ? [{ role: state.members[uid] }] : [];
    return reply(200, role);
  }
  if (path === "sites") {
    const id = eq(u, "id");
    return reply(200, id ? state.sites.filter((s) => s.id === id) : state.sites);
  }
  if (path === "agent_tasks") {
    const select = u.searchParams.get("select") || "";
    if (!state.schemaReady && select.includes("issue_number")) return reply(400, { code: "42703", message: "column does not exist" });
    if (method === "GET") {
      const id = eq(u, "id");
      const sid = eq(u, "site_id");
      return reply(200, state.tasks.filter((t) => (!id || t.id === id) && (!sid || t.site_id === sid)));
    }
    if (method === "POST") {
      const now = "2026-12-20T10:00:00.000Z";
      const row = { id: crypto.randomUUID(), status: "queued", created_at: now, updated_at: now, ...body };
      state.tasks.push(row);
      return reply(201, [row]);
    }
    if (method === "PATCH") {
      const id = eq(u, "id");
      const sid = eq(u, "site_id");
      const changed = [];
      for (const row of state.tasks) {
        if ((!id || row.id === id) && (!sid || row.site_id === sid)) { Object.assign(row, body); changed.push(row); }
      }
      return reply(200, changed);
    }
    if (method === "DELETE") {
      const id = eq(u, "id");
      state.tasks = state.tasks.filter((t) => t.id !== id);
      return reply(204, null);
    }
  }
  if (path === "task_events") {
    if (method === "GET") {
      const tid = eq(u, "task_id");
      return reply(200, state.events.filter((e) => !tid || e.task_id === tid));
    }
    if (method === "POST") {
      const row = { id: crypto.randomUUID(), created_at: "2026-12-20T10:00:00.000Z", ...body };
      state.events.push(row);
      return reply(201, [row]);
    }
    if (method === "DELETE") {
      const id = eq(u, "id");
      state.events = state.events.filter((e) => e.id !== id);
      return reply(204, null);
    }
  }
  if (path === "idempotency_keys") {
    const scope = eq(u, "scope");
    const key = eq(u, "key");
    if (method === "GET") return reply(200, state.idem.filter((r) => r.scope === scope && r.key === key));
    if (method === "POST") {
      if (state.idem.some((r) => r.scope === body.scope && r.key === body.key)) return reply(409, { code: "23505" });
      state.idem.push({ ...body });
      return reply(201, [body]);
    }
    if (method === "DELETE") {
      state.idem = state.idem.filter((r) => !(r.scope === scope && r.key === key));
      return reply(204, null);
    }
  }
  return reply(500, { error: "unexpected_rest_call", path, method });
}

function mockFetch(url, init = {}) {
  const href = String(url);
  const u = new URL(href);
  const method = (init.method || "GET").toUpperCase();
  const body = init.body ? JSON.parse(init.body) : undefined;
  if (href === "https://supabase.test/auth/v1/user") {
    const uid = new Headers(init.headers).get("authorization")?.replace(/^Bearer\s+/, "") || "";
    if (![OWNER, VIEWER].includes(uid)) return reply(401, { msg: "invalid" });
    return reply(200, { id: uid });
  }
  if (u.origin === "https://api.github.com") return githubFetch(u, method, body);
  if (u.origin === "https://supabase.test") return restFetch(u, method, body);
  return reply(500, { error: "unexpected_host", href });
}

function loadFresh(options = {}) {
  state = makeState(options);
  globalThis.Deno = {
    env: {
      get: (k) => ({
        SUPABASE_URL: "https://supabase.test",
        SUPABASE_ANON_KEY: "anon-key",
        SUPABASE_PUBLISHABLE_KEY: "anon-key",
        ...state.env,
      })[k],
    },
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
  const prev = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    const req = new Request("https://edge.test" + route, {
      method, headers, body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const res = await handler(req);
    return { status: res.status, data: await res.json() };
  } finally {
    globalThis.fetch = prev;
  }
}

const requestBody = () => ({ request_text: PRIVATE_TEXT, task_type: "content" });
const issueCalls = () => state.ghCalls.filter((c) => c.method === "POST" && c.path === `${REPO_PATH}/issues`);
const onlyIssue = () => [...state.issues.values()][0];

test("panel request opens a BUILDER Issue with public identifiers only", async () => {
  loadFresh();
  const res = await call("POST", `/sites/${SITE}/requests`, OWNER, requestBody(), "bridge-key-0001");
  assert.equal(res.status, 202);
  assert.equal(res.data.ok, true);
  assert.equal(issueCalls().length, 1);
  const issue = onlyIssue();
  assert.ok(issue.title.startsWith("[AGENT-TASK] [BUILDER] "), issue.title);
  assert.match(issue.body, /## Agent role\nbuilder-content-editor\n/);
  assert.match(issue.body, /## Project type\nBUILDER\n/);
  assert.match(issue.body, /MVE_SITE_REF: site_[a-z0-9]{16}/);
  assert.match(issue.body, /<!-- MVE_TASK_KEY: builder-panel-content-[0-9a-f]{8} -->/);
  assert.match(issue.body, /## Parent issue\n#682\n/);
  assert.ok(issue.labels.some((l) => l.name === "status:ready"));
  assert.ok(issue.labels.some((l) => l.name === "project:builder"));
  const publicText = issue.title + "\n" + issue.body;
  for (const forbidden of [PRIVATE_TEXT, "user@example.test", "PRIVATE-42", OWNER, SITE]) {
    assert.equal(publicText.includes(forbidden), false, forbidden);
  }
  // Public text is only site_ref, task_key, task_type, role and a safe summary.
  assert.equal(res.data.bridge.issue_number, issue.number);
  const task = state.tasks[0];
  assert.equal(task.issue_number, issue.number);
  assert.equal(task.site_ref, res.data.bridge.site_ref);
  assert.equal(task.task_key, res.data.bridge.task_key);
  assert.equal(task.role, "builder-content-editor");
  assert.equal(task.status, "queued");
  assert.equal(task.request_text, PRIVATE_TEXT);
  assert.equal(JSON.stringify(state.events).includes(PRIVATE_TEXT), false);
  assert.ok(state.events.some((e) => e.event_type === "task.queued" && e.payload_redacted.issue_number === issue.number));
  assert.equal(state.events.filter((e) => e.event_type === "task.created").length, 1);
  // The GitHub token never reaches the panel or an event payload.
  assert.equal(JSON.stringify(state.events).includes("ghp_test_token_value"), false);
});

test("the same Idempotency-Key never opens a second Issue", async () => {
  loadFresh();
  const first = await call("POST", `/sites/${SITE}/requests`, OWNER, requestBody(), "bridge-key-0002");
  assert.equal(first.status, 202);
  const replay = await call("POST", `/sites/${SITE}/requests`, OWNER, requestBody(), "bridge-key-0002");
  assert.equal(replay.status, 202);
  assert.equal(replay.data.bridge.issue_number, first.data.bridge.issue_number);
  assert.equal(issueCalls().length, 1);
  const conflict = await call("POST", `/sites/${SITE}/requests`, OWNER, { request_text: "متن متفاوت برای همان کلید", task_type: "content" }, "bridge-key-0002");
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, "idempotency_conflict");
  assert.equal(issueCalls().length, 1);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.issues.size, 1);
});

test("a GitHub failure leaves no task, event or idempotency row and a retry succeeds", async () => {
  loadFresh();
  state.failIssue = true;
  const failed = await call("POST", `/sites/${SITE}/requests`, OWNER, requestBody(), "bridge-key-0003");
  assert.equal(failed.status, 502);
  assert.equal(failed.data.error.code, "publish_failed");
  assert.equal(state.tasks.length, 0);
  assert.equal(state.events.length, 0);
  assert.equal(state.idem.length, 0);
  state.failIssue = false;
  const retried = await call("POST", `/sites/${SITE}/requests`, OWNER, requestBody(), "bridge-key-0003");
  assert.equal(retried.status, 202);
  assert.equal(state.issues.size, 1);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.events.filter((e) => e.event_type === "task.queued").length, 1);
});

test("agent status labels sync back into agent_tasks and task_events once per change", async () => {
  loadFresh();
  const created = await call("POST", `/sites/${SITE}/requests`, OWNER, requestBody(), "bridge-key-0004");
  const issue = onlyIssue();
  const taskId = created.data.task.id;
  const setLabel = (name) => { issue.labels = [{ name }]; };

  const initial = await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(initial.status, 200);
  assert.equal(initial.data.data[0].status, "queued");
  assert.equal(initial.data.data[0].issue_number, issue.number);
  assert.equal(state.events.filter((e) => e.event_type === "task.status_changed").length, 0);

  setLabel("status:claimed");
  let listed = await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(listed.data.data[0].status, "claimed");
  let changes = state.events.filter((e) => e.event_type === "task.status_changed");
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].payload_redacted, { from_status: "queued", to_status: "claimed", issue_number: issue.number });
  assert.equal(JSON.stringify(changes).includes(PRIVATE_TEXT), false);

  await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(state.events.filter((e) => e.event_type === "task.status_changed").length, 1);

  setLabel("status:in-progress");
  listed = await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(listed.data.data[0].status, "in_progress");

  setLabel("status:ready-for-preview");
  listed = await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(listed.data.data[0].status, "ready-for-preview");

  const detail = await call("GET", `/sites/${SITE}/tasks/${taskId}`, OWNER);
  assert.equal(detail.data.task.status, "ready-for-preview");

  issue.state = "closed";
  setLabel("status:done");
  listed = await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(listed.data.data[0].status, "done");
  assert.equal(state.tasks[0].status, "done");
  assert.equal(state.events.filter((e) => e.event_type === "task.status_changed").length, 4);
  const events = await call("GET", `/sites/${SITE}/tasks/${taskId}/events`, OWNER);
  assert.equal(events.status, 200);
  assert.equal(JSON.stringify(events.data).includes(PRIVATE_TEXT), false);
});

test("partial and blocked reports map to the contract panel statuses", async () => {
  loadFresh();
  await call("POST", `/sites/${SITE}/requests`, OWNER, requestBody(), "bridge-key-0005");
  const issue = onlyIssue();
  issue.labels = [{ name: "status:partial" }];
  let listed = await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(listed.data.data[0].status, "partial");
  issue.labels = [{ name: "status:blocked" }];
  listed = await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(listed.data.data[0].status, "blocked");
  issue.labels = [{ name: "status:unverified" }];
  issue.state = "closed";
  listed = await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(listed.data.data[0].status, "awaiting_review");
});

test("members without write access can read synced status but create no Issue", async () => {
  loadFresh();
  const denied = await call("POST", `/sites/${SITE}/requests`, VIEWER, requestBody(), "bridge-key-0006");
  assert.equal(denied.status, 403);
  assert.equal(issueCalls().length, 0);
});

test("without the GitHub token the request stays queued and opens no Issue", async () => {
  loadFresh({ token: null });
  const res = await call("POST", `/sites/${SITE}/requests`, OWNER, requestBody(), "bridge-key-0007");
  assert.equal(res.status, 202);
  assert.equal(res.data.task.status, "queued");
  assert.equal(res.data.bridge, undefined);
  assert.equal(state.ghCalls.length, 0);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].issue_number, undefined);
  const listed = await call("GET", `/sites/${SITE}/tasks`, OWNER);
  assert.equal(listed.status, 200);
  assert.equal(state.ghCalls.length, 0);
});

test("the bridge stays off until its migration is applied", async () => {
  loadFresh({ schemaReady: false });
  const res = await call("POST", `/sites/${SITE}/requests`, OWNER, requestBody(), "bridge-key-0008");
  assert.equal(res.status, 202);
  assert.equal(res.data.bridge, undefined);
  assert.equal(issueCalls().length, 0);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].issue_number, undefined);
});
