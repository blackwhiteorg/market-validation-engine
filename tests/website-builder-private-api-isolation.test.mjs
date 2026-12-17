// Independent offline isolation/authorization contract for #684/#745. No network, no real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SQL = fs.readFileSync(path.join(ROOT, 'website-builder/migrations/20261217_website_builder_private_api.sql'), 'utf8');
const API = fs.readFileSync(path.join(ROOT, 'supabase/functions/website-builder-api/index.ts'), 'utf8');
const block = (start, end) => SQL.slice(SQL.indexOf(start), SQL.indexOf(end, SQL.indexOf(start)) + end.length);
const policies = [...SQL.matchAll(/create policy .+;/g)].map((m) => m[0]);

test('RLS: site metadata update/delete and member management are owner-only', () => {
  assert.doesNotMatch(SQL, /create policy sites_update_editor/);
  assert.match(SQL, /create policy sites_update_owner on public\.sites for update to authenticated using \(public\.wb_has_role\(id, array\['owner'\]\)\) with check \(public\.wb_has_role\(id, array\['owner'\]\)\);/);
  assert.match(SQL, /create policy sites_delete_owner on public\.sites for delete to authenticated using \(public\.wb_has_role\(id, array\['owner'\]\)\);/);
  for (const name of ['site_members_insert_owner', 'site_members_update_owner', 'site_members_delete_owner']) {
    const p = policies.find((x) => x.includes(` ${name} `));
    assert.ok(p, `policy ${name} existed`);
    assert.match(p, /public\.wb_has_role\(site_id, array\['owner'\]\)/);
    assert.doesNotMatch(p, /'editor'|'viewer'/);
  }
  assert.match(SQL, /create policy sites_insert_owner on public\.sites for insert to authenticated with check \(owner_id = auth\.uid\(\)\);/);
});

test('RLS: viewers read only; owner/editor write site content/orders/leads; deletes owner-only', () => {
  for (const table of ['site_settings', 'agent_tasks', 'task_events', 'orders', 'order_items', 'leads']) {
    const select = policies.filter((p) => p.includes(` on public.${table} `) && p.includes(' for select '));
    const writes = policies.filter((p) => p.includes(` on public.${table} `) && / for (insert|update) /.test(p));
    const deletes = policies.filter((p) => p.includes(` on public.${table} `) && p.includes(' for delete '));
    assert.ok(select.length >= 1, `${table} has select policy`);
    for (const p of select) assert.match(p, /public\.wb_is_member\(site_id\)/);
    assert.ok(writes.length >= 1, `${table} has write policies`);
    for (const p of writes) {
      assert.match(p, /to authenticated/);
      assert.match(p, /public\.wb_has_role\(site_id, array\['owner','editor'\]\)/);
    }
    for (const p of deletes) {
      assert.match(p, /to authenticated/);
      assert.match(p, /public\.wb_has_role\(site_id, array\['owner'\]\)/);
    }
  }
  assert.match(SQL, /revoke all on public\.%I from anon, authenticated/);
  assert.doesNotMatch(SQL, /grant [^;]+ on public\.(?:orders|order_items|leads|sites|site_members|site_settings|agent_tasks|task_events|profiles)\b[^;]* to (?:anon|public)/i);
  assert.doesNotMatch(SQL, /create policy [^;]+ to anon/i);
});

test('guest RPCs are active-site insert-only security definer functions with no table access', () => {
  for (const [name, sig, insert] of [
    ['wb_create_public_order', 'text, jsonb, text, text, text, text', /insert into public\.orders/],
    ['wb_create_public_lead', 'text, text, text, text', /insert into public\.leads/],
  ]) {
    const body = block(`create or replace function public.${name}(`, 'end; $$;');
    assert.match(body, /language plpgsql security definer set search_path = ''/);
    assert.match(body, /where s\.public_slug = p_public_slug and s\.status = 'active' and s\.deleted_at is null/);
    assert.match(body, insert);
    assert.doesNotMatch(body, /select[^;]+ from public\.(?:orders|leads|order_items)[^;]*into (?!v_order)/i);
    assert.doesNotMatch(body, /\bdelete from\b|\btruncate\b/i);
    assert.match(SQL, new RegExp(`revoke all on function public\\.${name}\\(${sig.replace(/[()]/g, '\\$&')}\\) from public;`));
    assert.match(SQL, new RegExp(`grant execute on function public\\.${name}\\(${sig.replace(/[()]/g, '\\$&')}\\) to anon, authenticated;`));
  }
  assert.match(SQL, /revoke all on function public\.wb_create_public_order\([^)]*\) from public;\s*revoke all on function public\.wb_create_public_lead\([^)]*\) from public;/);
  assert.match(SQL, /create or replace function public\.wb_sites_bootstrap\(\)[\s\S]*?values \(new\.id, new\.owner_id, 'owner', 'active'\)/);
  assert.match(SQL, /revoke all on function public\.wb_sites_bootstrap\(\) from public, anon, authenticated;/);
  assert.match(SQL, /revoke all on function public\.wb_handle_new_user\(\) from public, anon, authenticated;/);
  assert.doesNotMatch(SQL, /security definer[\s\S]{0,200}?language sql[^$]*?(?<!set search_path = '')/);
});

test('task_events cannot reference a task from another site (composite tenant FK)', () => {
  const events = block('create table if not exists public.task_events (', ');');
  assert.match(events, /foreign key \(task_id, site_id\) references public\.agent_tasks\(id, site_id\) on delete cascade/);
  assert.doesNotMatch(events, /task_id uuid not null references public\.agent_tasks\(id\)/);
  assert.match(SQL, /constraint agent_tasks_id_site_key unique \(id, site_id\)/);
  assert.match(SQL, /foreign key \(order_id, site_id\) references public\.orders\(id, site_id\)/);
});

test('guest order total accumulates in unbounded numeric before 422 validation', () => {
  const body = block('create or replace function public.wb_create_public_order(', 'end; $$;');
  assert.match(body, /v_total numeric := 0;/);
  assert.doesNotMatch(body, /v_total numeric\(12,2\)/);
  assert.match(body, /v_total := round\(v_total, 2\);\s*if v_total > 9999999999\.99 then raise exception 'validation_failed: total' using errcode = '22023'; end if;\s*insert into public\.orders/);
});

test('Edge API: protected routes require verified user JWT; membership checked before site data', () => {
  assert.match(API, /if \(parts\[0\] === "auth"\) return err\(req, 404/);
  assert.match(API, /const token = bearer\(req\);\s*if \(!token\) return err\(req, 401, "unauthenticated"/);
  assert.match(API, /const user = await authUser\(token\);\s*if \(!user\) return err\(req, 401, "unauthenticated"/);
  assert.match(API, /const res = await fetch\(SUPABASE_URL \+ "\/auth\/v1\/user", \{ headers: keyHeaders\(token\) \}\)/);
  assert.match(API, /return user && typeof user\.id === "string" && UUID_RE\.test\(user\.id\)/);
  assert.match(API, /const role = await memberRole\(siteId, user\.id, token\);\s*if \(!role\) return err\(req, 404/);
  assert.match(API, /memberRole[\s\S]*?site_members\?site_id=eq\.\$\{encodeURIComponent\(siteId\)\}&user_id=eq\.\$\{encodeURIComponent\(userId\)\}&status=eq\.active&select=role&limit=1/);
  assert.match(API, /sites\?id=eq\.\$\{encodeURIComponent\(siteId\)\}&deleted_at=is\.null/);
  for (const table of ['site_settings', 'agent_tasks', 'task_events', 'orders', 'order_items', 'leads']) {
    assert.match(API, new RegExp(`${table}\\?site_id=eq\\.\\$\\{encodeURIComponent\\(siteId\\)\\}`));
  }
  assert.doesNotMatch(API, /body\.site_id|body\.user_id|body\.role|body\.owner_id/);
});

test('Edge API: viewer is read-only for settings; editors update only own site row', () => {
  assert.match(API, /const canWrite = role === "owner" \|\| role === "editor";/);
  assert.match(API, /if \(method !== "PUT"\) return err\(req, 404, "not_found", "not found"\);\s*if \(!canWrite\) return err\(req, 403, "forbidden", "forbidden"\);/);
  assert.match(API, /site_settings\?site_id=eq\.\$\{encodeURIComponent\(siteId\)\}&version=eq\.\$\{currentVersion\}/);
  assert.match(API, /method: "PATCH", body: JSON\.stringify\(\{ settings: sj, version: currentVersion \+ 1 \}\)/);
  const settingsStart = API.indexOf('if (sub === "settings" && parts.length === 3)');
  const settingsEnd = API.indexOf('if (sub === "requests" && parts.length === 3)', settingsStart);
  const settings = API.slice(settingsStart, settingsEnd);
  assert.ok(settingsStart > 0 && settingsEnd > settingsStart, 'settings route segment present');
  assert.doesNotMatch(settings, /method: "DELETE"/);
  assert.doesNotMatch(settings, /method: "PATCH"[\s\S]{0,160}(?:owner_id|deleted_at|status)/);
  assert.match(settings, /body: JSON\.stringify\(\{ settings: sj, version: currentVersion \+ 1 \}\)/);
});

test('Edge API: public guest routes only POST order/lead with slug validation and anon RPC', () => {
  for (const pathRe of [
    /method === "POST" && parts\[0\] === "store" && parts\.length === 3 && parts\[2\] === "orders"/,
    /method === "POST" && parts\[0\] === "store" && parts\.length === 3 && parts\[2\] === "leads"/,
    /method === "POST" && parts\[0\] === "public" && parts\.length === 4 && parts\[1\] === "sites" && parts\[3\] === "orders"/,
    /method === "POST" && parts\[0\] === "public" && parts\.length === 4 && parts\[1\] === "sites" && parts\[3\] === "leads"/,
  ]) assert.match(API, pathRe);
  assert.match(API, /if \(!SLUG_RE\.test\(slug\)\) return err\(req, 404, "not_found", "not found"\);/);
  assert.match(API, /rpc\("wb_create_public_order", \{/);
  assert.match(API, /rpc\("wb_create_public_lead", \{/);
  assert.doesNotMatch(API, /method === "(?:GET|PUT|PATCH|DELETE)" && parts\[0\] === "(?:store|public)"/);
  assert.match(API, /return err\(req, 404, "not_found", "not found"\);\s*\}\);/);
});

test('Edge API: no service/secret key, no credentials CORS, generic DB error mapping', () => {
  for (const forbidden of [/SUPABASE_SECRET_KEYS/, /SUPABASE_SERVICE_ROLE_KEY/, /SERVICE_KEY/, /SERVICE_ROLE/, /sb_secret_/, /private_key/i, /BEGIN [A-Z ]*PRIVATE KEY/, /eyJ[A-Za-z0-9_-]{20,}/, /service_role/i]) {
    assert.doesNotMatch(API, forbidden);
  }
  for (const allowed of [/SUPABASE_PUBLISHABLE_KEYS/, /SUPABASE_PUBLISHABLE_KEY/, /SUPABASE_ANON_KEY/]) assert.match(API, allowed);
  assert.doesNotMatch(API, /Access-Control-Allow-Credentials/);
  assert.match(API, /function mapRpcError[\s\S]*?return err\(req, 500, "internal_error", "request failed"\);/);
  assert.doesNotMatch(API, /return json\(req, [^,]+, \{ ok: false, error: \{[^}]*data\??\.message/);
  assert.match(API, /if \(!SUPABASE_URL \|\| !KEY\) return err\(req, 500, "internal_error", "not configured"\);/);
});

test('SQL secrets/permissions scan: no raw credentials or anon table grants in migration', () => {
  assert.doesNotMatch(SQL, /sb_secret_|eyJ[A-Za-z0-9_-]{20,}|BEGIN [A-Z ]*PRIVATE KEY|service_role_key/i);
  const anonFunctionGrants = [...SQL.matchAll(/grant execute on function ([^;]+?) to ([^;]+);/g)]
    .filter((m) => /\banon\b/.test(m[2]));
  assert.deepEqual(anonFunctionGrants.map((m) => m[1].replace(/\s+/g, ' ').trim()).sort(), [
    'public.wb_create_public_lead(text, text, text, text)',
    'public.wb_create_public_order(text, jsonb, text, text, text, text)',
  ]);
});
