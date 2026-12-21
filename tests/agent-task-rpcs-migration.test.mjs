import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const migration = fs.readFileSync(
  new URL("../supabase/migrations/20261221090000_website_builder_agent_task_rpcs.sql", import.meta.url),
  "utf8",
);
const api = fs.readFileSync(new URL("../supabase/functions/website-builder-api/index.ts", import.meta.url), "utf8");

const rpcSignatures = [
  "public.wb_agent_issue_capability(text, uuid, uuid, text[], timestamptz, uuid)",
  "public.wb_agent_task_read(text, text, text, text)",
  "public.wb_agent_task_progress(text, text, text, text, text, text)",
  "public.wb_agent_task_write_content(text, text, text, text, jsonb)",
  "public.wb_agent_task_create_preview(text, text, text, text, integer)",
];

test("migration defines every wb_agent_* RPC called by the Edge API as SECURITY DEFINER", () => {
  for (const sig of rpcSignatures) {
    const name = sig.split("(")[0];
    assert.match(migration, new RegExp(`create or replace function ${name.replace(".", "\\\\.")}\\(`));
    assert.match(migration, new RegExp(`revoke all on function ${sig.replace(/[()[\]]/g, "\\$&")} from public`));
    assert.match(migration, new RegExp(`grant execute on function ${sig.replace(/[()[\]]/g, "\\$&")} to `));
  }
  assert.match(migration, /security definer set search_path = ''/);
  assert.match(migration, /create table if not exists public\.agent_capabilities/);
  assert.match(migration, /token_hash text not null unique check \(token_hash ~ '\^\[a-f0-9\]\{64\}\$'\)/);
  assert.match(migration, /revoke all on public\.agent_capabilities from anon, authenticated/);
});

test("migration enforces scopes, expiry, revocation and per-task/site isolation", () => {
  assert.match(migration, /scopes <@ array\['site:read', 'content:write', 'preview:create', 'task:progress'\]::text\[\]/);
  assert.match(migration, /not \(p_scope = any \(v_cap\.scopes\)\)/);
  assert.match(migration, /v_cap\.revoked_at is not null/);
  assert.match(migration, /v_cap\.expires_at > v_now/);
  assert.match(migration, /v_cap\.site_ref <> p_site_ref or v_cap\.task_key <> p_task_key/);
  assert.match(migration, /p_status not in \('in_progress', 'ready-for-preview', 'needs-customer', 'partial', 'blocked'\)/);
  assert.match(migration, /raise exception 'token_expired'/);
  assert.match(migration, /raise exception 'token_revoked'/);
  assert.match(migration, /raise exception 'insufficient_scope'/);
  assert.match(migration, /raise exception 'not_found'/);
  assert.match(migration, /revoked_reason = 'reissued'/);
});

test("migration supports idempotency, rate limits and hash-only audit", () => {
  assert.match(migration, /create table if not exists public\.idempotency_keys/);
  assert.match(migration, /raise exception 'idempotency_conflict'/);
  assert.match(migration, /perform public\.wb_agent_idem_key_ok\(p_idempotency_key\)/);
  assert.match(migration, /public\.wb_agent_idem_check\(/);
  assert.match(migration, /public\.wb_agent_idem_store\(/);
  assert.match(migration, /create table if not exists public\.agent_capability_audit/);
  assert.match(migration, /raise exception 'rate_limited'/);
  assert.match(migration, /v_count > 60/);
  // Audit rows never carry a token or token hash column.
  const auditBlock = /create table if not exists public\.agent_capability_audit \(([\s\S]*?)\n\);/.exec(migration);
  assert.ok(auditBlock);
  assert.doesNotMatch(auditBlock[1], /token/i);
});

test("migration never publishes a site or release from the agent path", () => {
  assert.doesNotMatch(migration, /update public\.sites\s+set\s+status\s*=\s*'active'/i);
  assert.doesNotMatch(migration, /insert into public\.deployments/i);
  assert.doesNotMatch(migration, /update public\.(?:sites|site_pages|site_releases)[\s\S]{0,200}'published'/i);
  assert.match(migration, /values \(v_task\.site_id, v_slug, v_title, v_content, 'draft', 1, v_now, v_now\)/);
  assert.match(migration, /set title = v_title, content_json = v_content, status = 'draft'/);
  assert.match(migration, /'status', 'preview_ready'/);
  assert.match(migration, /'published', false/);
  assert.match(migration, /create unique index if not exists site_releases_one_published/);
});

test("Edge API matches the migration signatures and sends the user token for capability issuance", () => {
  assert.match(api, /"wb_agent_issue_capability"/);
  assert.match(api, /const AGENT_ACTIONS: Record<string, string> = \{ request: "read", progress: "progress", content: "write_content", preview: "create_preview" \};/);
  assert.match(api, /rpcAgent\("wb_agent_task_" \+ rpcAction, params\)/);
  assert.match(api, /async function rpcAgent\(name: string, body: Record<string, unknown>, token\?: string\)/);
  assert.match(api, /p_expires_at: expiresAt, p_created_by: user\.id,\s*\}\s*, token\);/);
  assert.match(api, /rate_limited: \[429, "rate_limited", "rate limit exceeded"\]/);
});
