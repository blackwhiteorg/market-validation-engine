// Offline structural contract for Supabase Auth based builder API (#719).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SQL = fs.readFileSync(path.join(ROOT, 'website-builder/migrations/20261217_website_builder_private_api.sql'), 'utf8');
const API = fs.readFileSync(path.join(ROOT, 'supabase/functions/website-builder-api/index.ts'), 'utf8');

test('SQL uses Supabase Auth profiles and no custom users/sessions', () => {
  assert.doesNotMatch(SQL, /create table(?: if not exists)?(?: public\.)?(?:users|sessions)\b/i);
  assert.doesNotMatch(SQL, /password_hash/i);
  assert.match(SQL, /profiles[\s\S]*references auth\.users\(id\)/);
  for (const t of ['profiles', 'site_members', 'sites', 'site_settings', 'agent_tasks', 'task_events', 'orders', 'order_items', 'leads']) {
    assert.match(SQL, new RegExp(`create table if not exists public\\.${t}\\b`));
    assert.match(SQL, new RegExp(`alter table public\\.%I enable row level security|foreach t in array array\\[.*'${t}'`));
  }
  assert.match(SQL, /auth\.uid\(\)/);
  assert.match(SQL, /public\.site_members/);
  assert.match(SQL, /wb_has_role/);
  assert.match(SQL, /foreign key \(order_id, site_id\) references public\.orders\(id, site_id\)/);
  assert.match(SQL, /on_auth_user_created/);
});

test('Edge Function enforces Supabase Auth and site_id isolation', () => {
  assert.match(API, /\/auth\/v1\/user/);
  assert.match(API, /"health"/);
  assert.match(API, /json\(req, 200, \{ ok: true, service: "website-builder-api" \}\)/);
  assert.match(API, /err\(req, 401, "unauthenticated"/);
  assert.match(API, /site_members\?site_id=eq/);
  assert.match(API, /public_slug=eq/);
  assert.match(API, /orders/);
  assert.match(API, /order_items/);
  assert.match(API, /site_id: site\.id/);
  assert.doesNotMatch(API, /sb_secret_[A-Za-z0-9]/);
  assert.doesNotMatch(API, /user_id.*body\.user_id|body\.user_id/);
});

test('Edge Function exposes contract public routes before auth and keeps store aliases', () => {
  assert.match(API, /method === "POST" && parts\[0\] === "public" && parts\.length === 4 && parts\[1\] === "sites" && parts\[3\] === "leads"/);
  assert.match(API, /method === "POST" && parts\[0\] === "public" && parts\.length === 4 && parts\[1\] === "sites" && parts\[3\] === "orders"/);
  assert.match(API, /method === "POST" && parts\[0\] === "store" && parts\.length === 3 && parts\[2\] === "orders"/);
  assert.match(API, /method === "POST" && parts\[0\] === "store" && parts\.length === 3 && parts\[2\] === "leads"/);
  assert.match(API, /rpc\("wb_create_public_lead"/);
  assert.match(API, /rpc\("wb_create_public_order"/);
  assert.match(API, /if \(!token\) return err\(req, 401, "unauthenticated"/);
  const publicLeadAt = API.indexOf('parts[0] === "public"');
  const authAt = API.indexOf('if (!token) return err(req, 401');
  assert.ok(publicLeadAt > 0 && authAt > publicLeadAt, 'public routes must run before bearer token check');
  assert.match(API, /SUPABASE_ANON_KEY/);
});
