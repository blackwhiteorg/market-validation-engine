import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createSupabaseAuth, resolveAuthRedirect } from "../website-builder/panel/supabase-auth.js";
import { PUBLIC_PANEL_REDIRECT_URL } from "../website-builder/panel/config.js";

const PANEL_URL = "https://blackwhiteorg.github.io/market-validation-engine/website-builder/panel/index.html";

function fakeWindow(extra = {}) {
  return { location: { origin: "http://localhost:3000", pathname: "/index.html" }, document: { querySelector: () => null }, ...extra };
}

function recorder(payload = { user: { id: "u-1" }, access_token: "token-1" }) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

test("email link target defaults to the published panel, never the browser origin", () => {
  assert.equal(PUBLIC_PANEL_REDIRECT_URL, PANEL_URL);
  const resolved = resolveAuthRedirect(fakeWindow());
  assert.equal(resolved, PANEL_URL);
  assert.equal(resolved.includes("localhost"), false);
  assert.equal(resolveAuthRedirect(fakeWindow({ location: { origin: "https://preview.example.test", pathname: "/p/index.html" } })), PANEL_URL);
  assert.equal(resolveAuthRedirect({}), PANEL_URL);
});

test("deployers can override the target explicitly", () => {
  const custom = "https://panel.example.test/auth/callback";
  assert.equal(resolveAuthRedirect(fakeWindow({ MVE_AUTH_REDIRECT_URL: custom })), custom);
  assert.equal(resolveAuthRedirect(fakeWindow({ MVE_CONFIG: { authRedirectUrl: custom } })), custom);
  assert.equal(resolveAuthRedirect(fakeWindow({ document: { querySelector: () => ({ content: custom }) } })), custom);
});

test("signup and password reset send redirect_to with the published panel URL", async () => {
  const { calls, fetchImpl } = recorder();
  const auth = createSupabaseAuth({
    url: "https://supabase.test",
    anonKey: "anon-key",
    fetchImpl,
    storage: null,
    redirectTo: resolveAuthRedirect(fakeWindow()),
  });
  await auth.signUp({ email: "a@example.test", password: "secret-123" });
  await auth.requestPasswordReset("a@example.test");
  assert.equal(calls.length, 2);
  for (const call of calls) {
    const target = new URL(call.url);
    assert.equal(target.searchParams.get("redirect_to"), PANEL_URL);
    assert.equal(target.searchParams.get("redirect_to").includes("localhost"), false);
  }
  assert.match(calls[0].url, /\/auth\/v1\/signup\?/);
  assert.match(calls[1].url, /\/auth\/v1\/recover\?/);
});

test("Supabase Auth config pins site_url and allows the published panel", () => {
  const toml = fs.readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");
  assert.match(toml, /\[auth\]/);
  assert.match(toml, new RegExp(`site_url = "${PANEL_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  const block = toml.slice(toml.indexOf("[auth]"));
  assert.match(block, /additional_redirect_urls = \[/);
  assert.equal(block.includes(PANEL_URL), true);
  assert.doesNotMatch(block, /site_url = "http:\/\/localhost/);
});
