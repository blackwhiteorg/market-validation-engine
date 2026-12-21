import test from "node:test";
import assert from "node:assert/strict";
import { agentConfig, agentRoute, runAgentScenario } from "./website-builder-live-smoke.mjs";

const CAP = "a".repeat(64);
const ENV = { WBS_AGENT_CAPABILITY: CAP, WBS_AGENT_SITE_REF: "site_0123456789abcdef", WBS_AGENT_TASK_KEY: "builder-smoke-0001" };

test("agentConfig skips with reason when env is missing or invalid", () => {
  const none = agentConfig({});
  assert.equal(none.ready, false);
  assert.equal(none.status, "skipped");
  assert.match(none.reason, /not set/);
  const badCap = agentConfig({ ...ENV, WBS_AGENT_CAPABILITY: "short" });
  assert.equal(badCap.ready, false);
  assert.equal(badCap.status, "skipped");
  assert.match(badCap.reason, /64 hex/);
  const upperCap = agentConfig({ ...ENV, WBS_AGENT_CAPABILITY: "A".repeat(64) });
  assert.equal(upperCap.ready, false);
  assert.equal(upperCap.status, "skipped");
  assert.match(upperCap.reason, /lowercase/);
  const badRef = agentConfig({ ...ENV, WBS_AGENT_SITE_REF: "site_bad" });
  assert.equal(badRef.ready, false);
  assert.match(badRef.reason, /site_/);
  const badKey = agentConfig({ ...ENV, WBS_AGENT_TASK_KEY: "smoke-0001" });
  assert.equal(badKey.ready, false);
  assert.match(badKey.reason, /builder-/);
});

test("agentConfig accepts valid env and route never includes the capability", () => {
  const cfg = agentConfig(ENV);
  assert.equal(cfg.ready, true);
  assert.equal(cfg.status, "ready");
  const route = agentRoute(cfg.siteRef, cfg.taskKey, "request");
  assert.equal(route, "/agent/sites/site_0123456789abcdef/tasks/builder-smoke-0001/request");
  assert.equal(route.includes(CAP), false);
});

test("runAgentScenario skips without calling the network when env is missing", async () => {
  let calls = 0;
  const res = await runAgentScenario({}, async () => { calls += 1; return { status: 200 }; });
  assert.equal(res.status, "skipped");
  assert.equal(calls, 0);
  assert.match(res.reason, /not set/);
});

test("runAgentScenario reports blocked with 503 when RPC migration is absent", async () => {
  const calls = [];
  const res = await runAgentScenario(ENV, async (url, opts) => {
    calls.push({ url, opts });
    return { status: 503, json: { ok: false, error: { code: "agent_api_unavailable" } }, excerpt: "503" };
  });
  assert.equal(res.status, "blocked");
  assert.match(res.reason, /503/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.includes(CAP), false);
  assert.equal(calls[0].opts.headers.Authorization, "Bearer " + CAP);
});

test("runAgentScenario runs request/progress/content/private preview with capability only in headers", async () => {
  const calls = [];
  const fake = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.endsWith("/request")) return { status: 200, json: { ok: true, data: { request_text: "synthetic" } } };
    if (url.endsWith("/progress")) return { status: 200, json: { ok: true, progress: { status: "in_progress" } } };
    if (url.endsWith("/content")) return { status: 200, json: { ok: true, published: false, pages: [{ slug: "smoke", version: 1 }] } };
    if (url.endsWith("/preview")) return { status: 201, json: { ok: true, preview: { preview_ready: true, noindex: true, published: false, preview_id: "prv-smoke" } } };
    return { status: 500, json: null };
  };
  const res = await runAgentScenario(ENV, fake);
  assert.equal(res.status, "passed", res.reason);
  assert.equal(res.checks.length, 4);
  assert.deepEqual(calls.map((c) => c.url.split("/").at(-1)), ["request", "progress", "content", "preview"]);
  for (const c of calls) {
    assert.equal(c.url.includes(CAP), false);
    assert.equal(c.opts.headers.Authorization, "Bearer " + CAP);
  }
  for (const c of calls.slice(1)) {
    assert.match(c.opts.headers["Idempotency-Key"], /^smoke-/);
    assert.equal(c.opts.method, "POST");
  }
  assert.equal(calls.some((c) => c.url.includes("publish")), false);
  const previewBody = calls[3].opts.body;
  assert.equal(previewBody.ttl_seconds, 120);
});

test("runAgentScenario fails when a response is not private preview or request is rejected", async () => {
  const fakePreviewPublic = async (url, opts = {}) => {
    if (url.endsWith("/request")) return { status: 200, json: { ok: true } };
    if (url.endsWith("/preview")) return { status: 201, json: { ok: true, preview: { noindex: true, published: true } } };
    if (url.endsWith("/content")) return { status: 200, json: { ok: true, published: false } };
    return { status: 200, json: { ok: true } };
  };
  const pub = await runAgentScenario(ENV, fakePreviewPublic);
  assert.equal(pub.status, "failed");
  const failed = pub.checks.find((c) => c.name === "agent_preview_private_201");
  assert.equal(failed.pass, false);
  const rejected = await runAgentScenario(ENV, async () => ({ status: 401, json: { ok: false, error: { code: "invalid_capability" } } }));
  assert.equal(rejected.status, "failed");
  assert.match(rejected.reason, /401/);
});

test("runAgentScenario fails when content write reports published:true or omits published:false", async () => {
  const fakeContentPublished = async (url) => {
    if (url.endsWith("/request")) return { status: 200, json: { ok: true } };
    if (url.endsWith("/progress")) return { status: 200, json: { ok: true } };
    if (url.endsWith("/content")) return { status: 200, json: { ok: true, published: true } };
    if (url.endsWith("/preview")) return { status: 201, json: { ok: true, preview: { noindex: true, published: false } } };
    return { status: 500, json: null };
  };
  const published = await runAgentScenario(ENV, fakeContentPublished);
  assert.equal(published.status, "failed");
  const contentCheck = published.checks.find((c) => c.name === "agent_content_200");
  assert.equal(contentCheck.pass, false);
  assert.match(contentCheck.detail, /published=true/);

  const fakeContentMissing = async (url) => {
    if (url.endsWith("/content")) return { status: 200, json: { ok: true } };
    return fakeContentPublished(url);
  };
  const missing = await runAgentScenario(ENV, fakeContentMissing);
  assert.equal(missing.status, "failed");
  assert.equal(missing.checks.find((c) => c.name === "agent_content_200").pass, false);
});

test("runAgentScenario skips without network for uppercase hex capability", async () => {
  let calls = 0;
  const res = await runAgentScenario({ ...ENV, WBS_AGENT_CAPABILITY: "F".repeat(64) }, async () => { calls += 1; return { status: 200 }; });
  assert.equal(res.status, "skipped");
  assert.match(res.reason, /lowercase/);
  assert.equal(calls, 0);
});
