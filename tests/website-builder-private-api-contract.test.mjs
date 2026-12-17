// Offline contract for the private website-builder API (#684).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SQL = fs.readFileSync(path.join(ROOT, 'website-builder/migrations/20261217_website_builder_private_api.sql'), 'utf8');
const API = fs.readFileSync(path.join(ROOT, 'supabase/functions/website-builder-api/index.ts'), 'utf8');
const fn = (name) => SQL.slice(SQL.indexOf(`create or replace function public.${name}`)).split('end; $$;')[0];

test('guest RPCs are security definer, active-site scoped, and anon-executable only via function', () => {
  for (const name of ['wb_create_public_order', 'wb_create_public_lead']) {
    const body = fn(name);
    assert.match(body, /security definer set search_path = ''/);
    assert.match(body, /status = 'active' and s\.deleted_at is null/);
    assert.match(SQL, new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public`));
    assert.match(SQL, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to anon, authenticated`));
  }
  assert.match(fn('wb_create_public_order'), /jsonb_array_length\(p_items\) > 50[\s\S]*idempotency_key[\s\S]*insert into public\.order_items/);
  assert.match(fn('wb_create_public_lead'), /insert into public\.leads/);
  assert.match(SQL, /revoke all on public\.%I from anon, authenticated/);
  assert.doesNotMatch(SQL, /grant [^;]* on public\.(orders|leads|order_items)[^;]* to anon/i);
});

test('SQL bootstraps owner membership/settings and keeps RLS on tables', () => {
  const boot = fn('wb_sites_bootstrap');
  assert.match(boot, /values \(new\.id, new\.owner_id, 'owner', 'active'\)/);
  assert.match(boot, /insert into public\.site_settings/);
  assert.match(SQL, /create trigger sites_bootstrap after insert on public\.sites/);
  assert.match(SQL, /alter table public\.%I enable row level security/);
});

test('Edge Function uses only publishable/anon key and exposes all endpoints', () => {
  for (const re of [/SUPABASE_PUBLISHABLE_KEYS/, /SUPABASE_PUBLISHABLE_KEY/, /SUPABASE_ANON_KEY/, /\/auth\/v1\/user/,
    /"me"/, /"settings"/, /"tasks"/, /"events"/, /"orders"/, /"order_items"/, /"leads"/, /wb_create_public_order/, /wb_create_public_lead/,
    /parts\[0\] === "public" && parts\.length === 4 && parts\[1\] === "sites" && parts\[3\] === "orders"/,
    /parts\[0\] === "public" && parts\.length === 4 && parts\[1\] === "sites" && parts\[3\] === "leads"/,
    /settings_json/, /method !== "PUT"/, /mapRpcError\(req, r\.data\)/]) {
    assert.match(API, re);
  }
  assert.doesNotMatch(API, /SUPABASE_SECRET_KEYS|SERVICE_ROLE|SERVICE_KEY|sb_secret_|body\.user_id/);
});

test('POST /sites/:id/requests creates a queued task and initial task event for owner/editor only', () => {
  const start = API.indexOf('sub === "requests"');
  assert.ok(start > 0, 'requests endpoint present');
  const seg = API.slice(start, API.indexOf('method === "GET" && sub === "tasks"', start));
  assert.match(seg, /if \(method !== "POST"\)/);
  assert.match(seg, /if \(!canWrite\) return err\(req, 403, "forbidden", "forbidden"\)/);
  assert.match(API, /const canWrite = role === "owner" \|\| role === "editor"/);
  assert.match(API, /if \(!role\) return err\(req, 404, "not_found", "not found"\)/);
  assert.match(seg, /request_text/);
  assert.match(seg, /if \(!text \|\| text\.length < 5\) fields\.request_text = "5\.\.8000"/);
  assert.match(seg, /\["site_change", "content", "publish_request"\]\.includes\(taskType\)/);
  assert.match(seg, /method: "POST",\s*body: JSON\.stringify\(\{ site_id: siteId, request_text: text, task_type: taskType, created_by: user\.id, status: "queued" \}\)/);
  assert.match(seg, /"task_events",\s*\{[\s\S]*?event_type: "task\.created", actor_type: "user"/);
  assert.match(seg, /payload_redacted: \{ created_by: user\.id, task_type: taskType \}/);
  assert.match(seg, /method: "DELETE"/);
  assert.match(seg, /json\(req, 201, \{ ok: true, task:/);
  assert.doesNotMatch(seg, /SERVICE|secret|body\.user_id|body\.created_by/);
  assert.doesNotMatch(seg, /request_text: text,\s*created_by: body/);
});
