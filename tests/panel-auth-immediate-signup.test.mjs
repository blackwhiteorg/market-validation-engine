// Immediate signup with email or mobile number (owner decision, 2026-12-20).
// Offline only: fake Supabase Auth transport, no network and no real account.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  createSupabaseAuth,
  normalizeIdentifier,
  normalizePhone,
  authPassword,
  SHORT_PASSWORD_SUFFIX,
} from "../website-builder/panel/supabase-auth.js";
import { PUBLIC_PANEL_REDIRECT_URL } from "../website-builder/panel/config.js";

const root = new URL("..", import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8");

const SESSION = {
  access_token: "access-immediate",
  refresh_token: "refresh-immediate",
  expires_in: 3600,
  user: { id: "u-1" },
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

function transport(replies) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
    const reply = typeof replies === "function" ? replies(String(url), init) : replies;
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

test("one identifier field accepts an email or an Iranian mobile number", () => {
  assert.deepEqual(normalizeIdentifier(" A@Example.test "), { kind: "email", value: "a@example.test" });
  assert.deepEqual(normalizeIdentifier("0912 345 6789"), { kind: "phone", value: "+989123456789" });
  assert.deepEqual(normalizeIdentifier("۰۹۱۲۳۴۵۶۷۸۹"), { kind: "phone", value: "+989123456789" });
  assert.equal(normalizePhone("+98 (912) 345-6789"), "+989123456789");
  assert.equal(normalizePhone("00989123456789"), "+989123456789");
  assert.equal(normalizePhone("9123456789"), "+989123456789");
  assert.deepEqual(normalizeIdentifier("not-an-email"), { kind: "", value: "" });
  assert.deepEqual(normalizeIdentifier(""), { kind: "", value: "" });
});

test("any non-empty password is accepted; short ones get the fixed suffix", () => {
  assert.equal(authPassword("a"), "a" + SHORT_PASSWORD_SUFFIX);
  assert.equal(authPassword("abcde").length >= 6, true);
  assert.equal(authPassword("abcdef"), "abcdef");
  assert.throws(() => authPassword(""), (e) => e.code === "password_required");
  assert.throws(() => authPassword(undefined), (e) => e.code === "password_required");
});

test("email signup stores a session at once and keeps the pinned recovery link", async () => {
  const storage = memoryStorage();
  const { calls, fetchImpl } = transport(SESSION);
  const auth = makeAuth(fetchImpl, storage);
  const result = await auth.signUp({ identifier: "new@example.test", password: "x", display_name: "نام" });
  assert.equal(result.needsVerification, false);
  assert.equal(result.session.access_token, SESSION.access_token);
  assert.equal(calls.length, 1);
  const signup = new URL(calls[0].url);
  assert.equal(signup.pathname, "/auth/v1/signup");
  assert.equal(signup.searchParams.get("redirect_to"), PUBLIC_PANEL_REDIRECT_URL);
  assert.equal(calls[0].body.email, "new@example.test");
  assert.equal(calls[0].body.password, "x" + SHORT_PASSWORD_SUFFIX);
  assert.equal(calls[0].body.phone, undefined);
  assert.ok(storage.store.mve_supabase_session_v1.includes("access-immediate"));
  assert.deepEqual(auth.apiHeaders(), { apikey: "anon-key", Authorization: "Bearer access-immediate" });
});

test("mobile signup sends the canonical phone, no email and no redirect, and enters at once", async () => {
  const storage = memoryStorage();
  const { calls, fetchImpl } = transport(SESSION);
  const auth = makeAuth(fetchImpl, storage);
  const result = await auth.signUp({ identifier: "0912 345 6789", password: "123" });
  assert.equal(result.needsVerification, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.phone, "+989123456789");
  assert.equal(calls[0].body.email, undefined);
  assert.equal(calls[0].body.password, "123" + SHORT_PASSWORD_SUFFIX);
  assert.equal(new URL(calls[0].url).searchParams.get("redirect_to"), null);
  assert.ok(storage.store.mve_supabase_session_v1);
});

test("a duplicate mobile number or email gives a clear Persian message", async () => {
  const phone = makeAuth(transport([422, { error_code: "user_already_exists", msg: "User already registered" }]).fetchImpl);
  await assert.rejects(phone.signUp({ identifier: "09123456789", password: "x" }), (e) => {
    assert.match(e.message, /شماره موبایل/);
    assert.equal(e.code, "user_already_exists");
    return true;
  });
  const email = makeAuth(transport([422, { error_code: "user_already_exists", msg: "User already registered" }]).fetchImpl);
  await assert.rejects(email.signUp({ identifier: "a@example.test", password: "x" }), (e) => {
    assert.match(e.message, /ایمیل/);
    return true;
  });
});

test("sign-in works with the email or the mobile number the user signed up with", async () => {
  const byPhone = transport(SESSION);
  const phoneAuth = makeAuth(byPhone.fetchImpl);
  await phoneAuth.signIn({ identifier: "09123456789", password: "x" });
  assert.equal(byPhone.calls[0].body.phone, "+989123456789");
  assert.equal(byPhone.calls[0].body.email, undefined);
  assert.equal(byPhone.calls[0].body.password, "x" + SHORT_PASSWORD_SUFFIX);

  const byEmail = transport(SESSION);
  const emailAuth = makeAuth(byEmail.fetchImpl);
  await emailAuth.signIn({ identifier: "A@Example.test", password: "abcdef" });
  assert.equal(byEmail.calls[0].body.email, "a@example.test");
  assert.equal(byEmail.calls[0].body.phone, undefined);
  assert.equal(byEmail.calls[0].body.password, "abcdef");

  const bad = transport(SESSION);
  const badAuth = makeAuth(bad.fetchImpl);
  await assert.rejects(badAuth.signIn({ identifier: "nope", password: "x" }), (e) => e.code === "invalid_identifier");
  await assert.rejects(badAuth.signIn({ identifier: "a@example.test", password: "" }), (e) => e.code === "password_required");
  assert.equal(bad.calls.length, 0);
});

test("Supabase Auth config turns email and phone confirmation off", () => {
  const toml = read("supabase/config.toml");
  const section = (name) => {
    const at = toml.indexOf(`[${name}]`);
    assert.ok(at > 0, `missing [${name}]`);
    return toml.slice(at, toml.indexOf("[", at + 1) > at ? toml.indexOf("[", at + 1) : undefined);
  };
  assert.match(section("auth.email"), /enable_confirmations = false/);
  assert.match(section("auth.email"), /enable_signup = true/);
  assert.match(section("auth.sms"), /enable_confirmations = false/);
  assert.match(section("auth.sms"), /enable_signup = true/);
});

test("migration stores a unique mobile number per profile", () => {
  const sql = read("supabase/migrations/20261220130000_website_builder_immediate_signup_phone.sql");
  assert.match(sql, /alter table public\.profiles add column if not exists phone text;/);
  assert.match(sql, /create unique index if not exists profiles_phone_key/);
  assert.match(sql, /on public\.profiles \(phone\)/);
  assert.match(sql, /insert into public\.profiles \(id, email, phone, display_name\)/);
  assert.match(sql, /new\.phone/);
  assert.match(sql, /create trigger on_auth_user_created after insert on auth\.users/);
});

test("the auth page defaults to email and has a resend control instead of a failed re-login prompt", () => {
  const html = read("website-builder/panel/index.html");
  const app = read("website-builder/panel/app.js");
  assert.match(html, /<label for="a-email"[^>]*>ایمیل<\/label>/);
  assert.match(html, /هر گذرواژه‌ای قبول است/);
  assert.match(html, /id="a-resend"/);
  assert.match(html, /ارسال دوباره ایمیل تأیید/);
  assert.doesNotMatch(app, /8 نویسه/);
  assert.doesNotMatch(app, /با همان ایمیل یا شماره دوباره وارد شوید/);
  assert.match(app, /resendVerification/);
});
