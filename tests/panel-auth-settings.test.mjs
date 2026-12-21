// Panel auth aligned with live Supabase Auth settings (#884).
// Offline only: fake transport for /auth/v1/settings, /signup, /token and /resend.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  createSupabaseAuth,
  normalizeAuthSettings,
  PHONE_DISABLED_MESSAGE,
} from "../website-builder/panel/supabase-auth.js";
import { PUBLIC_PANEL_REDIRECT_URL } from "../website-builder/panel/config.js";

const root = new URL("..", import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8");

const SESSION = {
  access_token: "access-settings",
  refresh_token: "refresh-settings",
  expires_in: 3600,
  user: { id: "u-1" },
};
const LIVE_SETTINGS = {
  external: { email: true, phone: false },
  disable_signup: false,
  mailer_autoconfirm: false,
  phone_autoconfirm: false,
};

function memoryStorage() {
  const store = {};
  return {
    store,
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
}

function transport(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    const call = { url: u, method: init.method || "GET", init, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    const reply = await handler(u, call);
    const [status, body] = Array.isArray(reply) ? reply : [200, reply];
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { calls, fetchImpl };
}

function makeAuth(fetchImpl, storage = memoryStorage()) {
  return createSupabaseAuth({
    url: "https://supabase.test",
    anonKey: "anon-key",
    fetchImpl,
    storage,
    redirectTo: PUBLIC_PANEL_REDIRECT_URL,
  });
}

test("normalizeAuthSettings reads the live Supabase settings shape", () => {
  assert.deepEqual(normalizeAuthSettings(LIVE_SETTINGS), {
    email: true,
    phone: false,
    mailerAutoconfirm: false,
    disableSignup: false,
  });
  assert.deepEqual(normalizeAuthSettings({ external: { email: true, phone: false }, mailer_autoconfirm: true, disable_signup: false }), {
    email: true,
    phone: false,
    mailerAutoconfirm: true,
    disableSignup: false,
  });
  assert.equal(normalizeAuthSettings({}).phone, false);
  assert.equal(normalizeAuthSettings({}).mailerAutoconfirm, null);
});

test("loadSettings reads /auth/v1/settings with the anon key and caches the result", async () => {
  const { calls, fetchImpl } = transport(() => LIVE_SETTINGS);
  const auth = makeAuth(fetchImpl);
  const first = await auth.loadSettings();
  const second = await auth.loadSettings();
  assert.deepEqual(first, { email: true, phone: false, mailerAutoconfirm: false, disableSignup: false });
  assert.deepEqual(second, first);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.equal(new URL(calls[0].url).pathname, "/auth/v1/settings");
  assert.equal(calls[0].init.headers.apikey, "anon-key");
  assert.equal(calls[0].init.credentials, "omit");
});

test("phone=false rejects phone signup and sign-in before any request with a clear Persian message", async () => {
  const { calls, fetchImpl } = transport((url) => {
    if (url.endsWith("/auth/v1/settings")) return LIVE_SETTINGS;
    return SESSION;
  });
  const auth = makeAuth(fetchImpl);
  await auth.loadSettings();
  const before = calls.length;
  await assert.rejects(auth.signUp({ identifier: "0912 345 6789", password: "x" }), (e) => {
    assert.equal(e.code, "phone_disabled");
    assert.equal(e.message, PHONE_DISABLED_MESSAGE);
    return true;
  });
  await assert.rejects(auth.signIn({ identifier: "09123456789", password: "x" }), (e) => {
    assert.equal(e.code, "phone_disabled");
    assert.equal(e.message, PHONE_DISABLED_MESSAGE);
    return true;
  });
  assert.equal(calls.length, before, "no signup or token request goes to the server for a disabled phone");
  assert.equal(calls.some((c) => c.url.includes("/signup") || c.url.includes("/token")), false);
});

test("a raw phone_provider_disabled error from the server is mapped to the same clear message", async () => {
  const { fetchImpl } = transport(() => [422, { error_code: "phone_provider_disabled", msg: "Phone logins are disabled" }]);
  const auth = makeAuth(fetchImpl);
  await assert.rejects(auth.signUp({ identifier: "09123456789", password: "x" }), (e) => {
    assert.equal(e.code, "phone_provider_disabled");
    assert.equal(e.message, PHONE_DISABLED_MESSAGE);
    return true;
  });
});

test("mailer_autoconfirm=false email signup returns needsVerification without a failed sign-in attempt", async () => {
  const storage = memoryStorage();
  const { calls, fetchImpl } = transport((url) => {
    if (url.endsWith("/auth/v1/settings")) return LIVE_SETTINGS;
    if (url.includes("/auth/v1/signup")) return [200, { user: { id: "u-2", email: "new@example.test" }, session: null }];
    return [400, { error_code: "email_not_confirmed", msg: "Email not confirmed" }];
  });
  const auth = makeAuth(fetchImpl, storage);
  await auth.loadSettings();
  const result = await auth.signUp({ identifier: "new@example.test", password: "x", display_name: "نام" });
  assert.equal(result.needsVerification, true);
  assert.equal(result.session, null);
  assert.equal(result.identifier, "new@example.test");
  assert.equal(result.kind, "email");
  assert.equal(calls.filter((c) => c.url.includes("/signup")).length, 1);
  assert.equal(calls.some((c) => c.url.includes("/token")), false, "no misleading sign-in attempt");
  assert.equal(storage.store.mve_supabase_session_v1, undefined);
});

test("resendVerification posts the pending email to /resend and validates the address", async () => {
  const { calls, fetchImpl } = transport((url) => {
    if (url.endsWith("/auth/v1/settings")) return LIVE_SETTINGS;
    if (url.includes("/auth/v1/resend")) return [200, {}];
    return [404, {}];
  });
  const auth = makeAuth(fetchImpl);
  await assert.rejects(auth.resendVerification("not-an-email"), (e) => e.code === "invalid_email");
  assert.equal(await auth.resendVerification(" New@Example.test "), true);
  const resend = calls.filter((c) => c.url.includes("/auth/v1/resend"));
  assert.equal(resend.length, 1);
  assert.equal(resend[0].method, "POST");
  assert.deepEqual(resend[0].body, { type: "signup", email: "new@example.test" });
});

test("mailer_autoconfirm=true keeps the immediate signup path for a session or token response", async () => {
  const confirmed = { external: { email: true, phone: false }, mailer_autoconfirm: true };
  const withSession = transport((url) => {
    if (url.endsWith("/auth/v1/settings")) return confirmed;
    return SESSION;
  });
  const authSession = makeAuth(withSession.fetchImpl);
  await authSession.loadSettings();
  const immediate = await authSession.signUp({ identifier: "a@example.test", password: "x" });
  assert.equal(immediate.needsVerification, false);
  assert.equal(immediate.session.access_token, SESSION.access_token);
  assert.equal(withSession.calls.some((c) => c.url.includes("/token")), false);

  const fallback = transport((url) => {
    if (url.endsWith("/auth/v1/settings")) return confirmed;
    if (url.includes("/auth/v1/signup")) return [200, { user: { id: "u-3" }, session: null }];
    if (url.includes("/auth/v1/token")) return SESSION;
    return [404, {}];
  });
  const authFallback = makeAuth(fallback.fetchImpl);
  await authFallback.loadSettings();
  const signed = await authFallback.signUp({ identifier: "b@example.test", password: "x" });
  assert.equal(signed.needsVerification, false);
  assert.equal(signed.session.access_token, SESSION.access_token);
  assert.equal(fallback.calls.filter((c) => c.url.includes("/token")).length, 1);
});

test("the panel loads settings at boot and shows the Persian resend and verification flow", () => {
  const app = read("website-builder/panel/app.js");
  const html = read("website-builder/panel/index.html");
  assert.match(app, /MVEAuth\.loadSettings\(\)/);
  assert.match(app, /applySettings/);
  assert.match(app, /ایمیل تأیید را باز کنید/);
  assert.match(app, /ارسال دوباره/);
  assert.match(html, /id="verify-wrap"[^>]*class="hide"/);
  assert.match(html, /id="auth-hint"/);
  assert.match(html, /ثبت‌نام با ایمیل انجام می‌شود/);
});
