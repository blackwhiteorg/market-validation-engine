-- Agent-centric BUILDER task API (#902): capability issuance, private request
-- read, progress, draft content write and private preview creation.
-- Contract: docs/website-builder-agent-site-contract.md
-- Model: website-builder/src/agent-capability.mjs
--
-- Security boundary:
--   * Only SHA-256 hashes of the 64-hex capability tokens are stored.
--   * Every task RPC checks token hash, scope, expiry, revocation, site_ref and
--     task_key before any read or write.
--   * Agents can write draft pages and private previews. There is no publish path:
--     no agent RPC changes sites.status, creates a deployment, or marks a release
--     or page as published.
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Supporting tables (idempotent; existing local/D1 store shapes where relevant)
-- ---------------------------------------------------------------------------
create table if not exists public.idempotency_keys (
  scope text not null,
  key text not null,
  site_id uuid references public.sites(id) on delete cascade,
  request_hash text not null,
  response_json jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (scope, key)
);
create index if not exists idempotency_keys_site_idx on public.idempotency_keys (site_id, created_at);

create table if not exists public.site_pages (
  id uuid primary key default extensions.gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  title text not null check (char_length(title) between 1 and 200),
  content_json jsonb not null default '{}'::jsonb check (jsonb_typeof(content_json) = 'object'),
  status text not null default 'draft' check (status in ('draft', 'published')),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint site_pages_site_slug_key unique (site_id, slug)
);
create index if not exists site_pages_site_idx on public.site_pages (site_id, updated_at desc);

create table if not exists public.site_releases (
  id uuid primary key default extensions.gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  version_no integer not null check (version_no >= 1),
  task_id uuid,
  status text not null check (status in ('working', 'preview_ready', 'needs_review', 'approved', 'activating', 'published', 'superseded', 'rolled_back', 'archived')),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  snapshot_json jsonb not null default '{}'::jsonb,
  error_code text,
  created_at timestamptz not null default now(),
  built_at timestamptz,
  published_at timestamptz,
  rolled_back_at timestamptz,
  constraint site_releases_site_id_key unique (site_id, id),
  constraint site_releases_site_version_key unique (site_id, version_no)
);
create index if not exists site_releases_site_status_idx on public.site_releases (site_id, status);
create unique index if not exists site_releases_one_published on public.site_releases (site_id) where status = 'published';
create index if not exists site_releases_task_idx on public.site_releases (task_id) where task_id is not null;

create table if not exists public.release_preview_tokens (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  site_id uuid not null references public.sites(id) on delete cascade,
  release_id uuid not null,
  created_by uuid references public.profiles(id) on delete set null,
  scopes_json text not null default '[]',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  constraint release_preview_tokens_release_fk foreign key (site_id, release_id) references public.site_releases(site_id, id) on delete cascade
);
create index if not exists release_preview_tokens_release_idx on public.release_preview_tokens (site_id, release_id);

create table if not exists public.agent_capabilities (
  id uuid primary key default extensions.gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  site_id uuid not null,
  task_id uuid not null,
  site_ref text not null check (site_ref ~ '^site_[a-z0-9]{16}$'),
  task_key text not null check (task_key ~ '^builder-[a-z0-9-]{3,60}$'),
  scopes text[] not null,
  nonce text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_reason text,
  revoked_by text,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint agent_capabilities_task_fk foreign key (task_id, site_id) references public.agent_tasks(id, site_id) on delete cascade,
  constraint agent_capabilities_scopes_shape check (
    cardinality(scopes) between 1 and 4
    and scopes <@ array['site:read', 'content:write', 'preview:create', 'task:progress']::text[]
  )
);
create unique index if not exists agent_capabilities_one_active
  on public.agent_capabilities (site_ref, task_key) where revoked_at is null;
create index if not exists agent_capabilities_task_idx on public.agent_capabilities (site_ref, task_key);

create table if not exists public.agent_capability_audit (
  id bigserial primary key,
  action text not null,
  result text not null check (result in ('allow', 'deny')),
  reason_code text not null,
  site_ref text,
  task_key text,
  resource_id uuid,
  actor_type text not null default 'system',
  created_at timestamptz not null default now()
);
create index if not exists agent_capability_audit_created_idx on public.agent_capability_audit (created_at desc);

create table if not exists public.agent_rate_limits (
  token_hash text primary key references public.agent_capabilities(token_hash) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null default 0
);

-- ---------------------------------------------------------------------------
-- RLS and grants for the supporting tables
-- ---------------------------------------------------------------------------
alter table public.idempotency_keys enable row level security;
alter table public.site_pages enable row level security;
alter table public.site_releases enable row level security;
alter table public.release_preview_tokens enable row level security;
alter table public.agent_capabilities enable row level security;
alter table public.agent_capability_audit enable row level security;
alter table public.agent_rate_limits enable row level security;

revoke all on public.idempotency_keys from anon, authenticated;
grant select, insert, delete on public.idempotency_keys to authenticated;
grant all on public.idempotency_keys to service_role;
create policy idempotency_keys_select on public.idempotency_keys for select to authenticated
  using (scope = 'user:' || auth.uid()::text or (site_id is not null and public.wb_is_member(site_id)));
create policy idempotency_keys_insert on public.idempotency_keys for insert to authenticated
  with check (scope = 'user:' || auth.uid()::text or (site_id is not null and public.wb_is_member(site_id)));
create policy idempotency_keys_delete on public.idempotency_keys for delete to authenticated
  using (scope = 'user:' || auth.uid()::text or (site_id is not null and public.wb_has_role(site_id, array['owner', 'editor'])));

revoke all on public.site_pages from anon, authenticated;
grant select, insert, update, delete on public.site_pages to authenticated;
grant all on public.site_pages to service_role;
create policy site_pages_select on public.site_pages for select to authenticated using (public.wb_is_member(site_id));
create policy site_pages_insert on public.site_pages for insert to authenticated with check (public.wb_has_role(site_id, array['owner', 'editor']));
create policy site_pages_update on public.site_pages for update to authenticated using (public.wb_has_role(site_id, array['owner', 'editor'])) with check (public.wb_has_role(site_id, array['owner', 'editor']));
create policy site_pages_delete on public.site_pages for delete to authenticated using (public.wb_has_role(site_id, array['owner']));
drop trigger if exists site_pages_touch on public.site_pages;
create trigger site_pages_touch before update on public.site_pages
for each row execute function public.wb_touch_updated_at();

revoke all on public.site_releases from anon, authenticated;
grant select on public.site_releases to authenticated;
grant all on public.site_releases to service_role;
create policy site_releases_select on public.site_releases for select to authenticated using (public.wb_is_member(site_id));

revoke all on public.release_preview_tokens from anon, authenticated;
grant select, insert, update on public.release_preview_tokens to authenticated;
grant all on public.release_preview_tokens to service_role;
create policy release_preview_tokens_select on public.release_preview_tokens for select to authenticated using (public.wb_has_role(site_id, array['owner', 'editor']));
create policy release_preview_tokens_insert on public.release_preview_tokens for insert to authenticated with check (public.wb_has_role(site_id, array['owner', 'editor']));
create policy release_preview_tokens_update on public.release_preview_tokens for update to authenticated using (public.wb_has_role(site_id, array['owner', 'editor'])) with check (public.wb_has_role(site_id, array['owner', 'editor']));

-- Capability hashes, audit rows and rate buckets are never exposed to clients.
-- Only SECURITY DEFINER RPCs below touch them.
revoke all on public.agent_capabilities from anon, authenticated;
revoke all on public.agent_capability_audit from anon, authenticated;
revoke all on public.agent_rate_limits from anon, authenticated;
grant all on public.agent_capabilities to service_role;
grant all on public.agent_capability_audit to service_role;
grant all on public.agent_rate_limits to service_role;

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable by anon/authenticated)
-- ---------------------------------------------------------------------------
create or replace function public.wb_agent_audit(
  p_action text,
  p_result text,
  p_reason text,
  p_site_ref text,
  p_task_key text,
  p_resource uuid,
  p_actor text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.agent_capability_audit (action, result, reason_code, site_ref, task_key, resource_id, actor_type)
  values (
    p_action,
    p_result,
    p_reason,
    case when p_site_ref ~ '^site_[a-z0-9]{16}$' then p_site_ref else null end,
    case when p_task_key ~ '^builder-[a-z0-9-]{3,60}$' then p_task_key else null end,
    p_resource,
    coalesce(nullif(p_actor, ''), 'system')
  );
end; $$;
revoke all on function public.wb_agent_audit(text, text, text, text, text, uuid, text) from public, anon, authenticated;

-- Resolve the linked task by public identifiers only (never by internal site_id).
create or replace function public.wb_agent_task_row(p_site_ref text, p_task_key text)
returns public.agent_tasks language plpgsql security definer set search_path = '' as $$
declare
  v_task public.agent_tasks%rowtype;
begin
  select a.* into v_task
  from public.agent_tasks a
  join public.sites s on s.id = a.site_id
  where a.site_ref = p_site_ref
    and a.task_key = p_task_key
    and s.site_ref = p_site_ref
    and s.deleted_at is null
  limit 1;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_task;
end; $$;
revoke all on function public.wb_agent_task_row(text, text) from public, anon, authenticated;

-- Verify capability hash, tenant/task binding, revocation, expiry and scope,
-- then consume the per-token rate limit (60 requests per 60 seconds).
create or replace function public.wb_agent_authorize(
  p_token_hash text,
  p_site_ref text,
  p_task_key text,
  p_scope text
) returns public.agent_capabilities language plpgsql security definer set search_path = '' as $$
declare
  v_cap public.agent_capabilities%rowtype;
  v_now timestamptz := now();
  v_count integer;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  select * into v_cap from public.agent_capabilities c where c.token_hash = p_token_hash;
  if not found then
    perform public.wb_agent_audit('capability.authorize', 'deny', 'unknown_token', p_site_ref, p_task_key, null, 'runtime');
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if p_site_ref is null or p_task_key is null or v_cap.site_ref <> p_site_ref or v_cap.task_key <> p_task_key then
    perform public.wb_agent_audit('capability.authorize', 'deny', 'tenant_or_task_mismatch', p_site_ref, p_task_key, v_cap.id, 'runtime');
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_cap.revoked_at is not null then
    perform public.wb_agent_audit('capability.authorize', 'deny', 'token_revoked', v_cap.site_ref, v_cap.task_key, v_cap.id, 'runtime');
    raise exception 'token_revoked' using errcode = '28000';
  end if;
  if not (v_cap.expires_at > v_now) then
    perform public.wb_agent_audit('capability.authorize', 'deny', 'token_expired', v_cap.site_ref, v_cap.task_key, v_cap.id, 'runtime');
    raise exception 'token_expired' using errcode = '28000';
  end if;
  if p_scope is null or not (p_scope = any (v_cap.scopes)) then
    perform public.wb_agent_audit('capability.authorize', 'deny', 'scope_missing', v_cap.site_ref, v_cap.task_key, v_cap.id, 'runtime');
    raise exception 'insufficient_scope' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.sites s
    where s.id = v_cap.site_id and s.site_ref = v_cap.site_ref and s.deleted_at is null
  ) then
    perform public.wb_agent_audit('capability.authorize', 'deny', 'tenant_missing', v_cap.site_ref, v_cap.task_key, v_cap.id, 'runtime');
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  insert into public.agent_rate_limits (token_hash, window_start, request_count)
  values (p_token_hash, v_now, 1)
  on conflict (token_hash) do update
    set window_start = case when public.agent_rate_limits.window_start <= v_now - interval '60 seconds' then v_now else public.agent_rate_limits.window_start end,
        request_count = case when public.agent_rate_limits.window_start <= v_now - interval '60 seconds' then 1 else public.agent_rate_limits.request_count + 1 end
  returning request_count into v_count;
  if v_count > 60 then
    perform public.wb_agent_audit('capability.rate_limit', 'deny', 'rate_limited', v_cap.site_ref, v_cap.task_key, v_cap.id, 'runtime');
    raise exception 'rate_limited' using errcode = '54000';
  end if;

  perform public.wb_agent_audit('capability.authorize', 'allow', p_scope, v_cap.site_ref, v_cap.task_key, v_cap.id, 'runtime');
  return v_cap;
end; $$;
revoke all on function public.wb_agent_authorize(text, text, text, text) from public, anon, authenticated;

create or replace function public.wb_agent_idem_key_ok(p_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_key is null or char_length(p_key) < 8 or char_length(p_key) > 128 then
    raise exception 'validation_failed: idempotency_key' using errcode = '22023';
  end if;
end; $$;
revoke all on function public.wb_agent_idem_key_ok(text) from public, anon, authenticated;

create or replace function public.wb_agent_idem_check(
  p_scope text,
  p_key text,
  p_site_id uuid,
  p_request_hash text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_row public.idempotency_keys%rowtype;
begin
  delete from public.idempotency_keys
  where scope = p_scope and key = p_key and created_at < now() - interval '24 hours';
  select * into v_row from public.idempotency_keys where scope = p_scope and key = p_key limit 1;
  if not found then
    return null;
  end if;
  if v_row.request_hash <> p_request_hash then
    raise exception 'idempotency_conflict' using errcode = '23505';
  end if;
  return v_row.response_json;
end; $$;
revoke all on function public.wb_agent_idem_check(text, text, uuid, text) from public, anon, authenticated;

create or replace function public.wb_agent_idem_store(
  p_scope text,
  p_key text,
  p_site_id uuid,
  p_request_hash text,
  p_response jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_row public.idempotency_keys%rowtype;
begin
  insert into public.idempotency_keys (scope, key, site_id, request_hash, response_json, created_at)
  values (p_scope, p_key, p_site_id, p_request_hash, p_response, now())
  on conflict (scope, key) do nothing;
  select * into v_row from public.idempotency_keys where scope = p_scope and key = p_key limit 1;
  if v_row.request_hash <> p_request_hash then
    raise exception 'idempotency_conflict' using errcode = '23505';
  end if;
  return v_row.response_json;
end; $$;
revoke all on function public.wb_agent_idem_store(text, text, uuid, text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Public RPCs used by website-builder-api
-- ---------------------------------------------------------------------------

-- POST /sites/{site_id}/tasks/{task_id}/capability (authenticated owner/editor).
-- Stores only the hash; returns public identifiers for the task.
create or replace function public.wb_agent_issue_capability(
  p_token_hash text,
  p_site_id uuid,
  p_task_id uuid,
  p_scopes text[],
  p_expires_at timestamptz,
  p_created_by uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_task public.agent_tasks%rowtype;
  v_scopes text[];
  v_now timestamptz := now();
  v_id uuid := extensions.gen_random_uuid();
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if p_created_by is null or p_created_by <> v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.site_members m
    where m.site_id = p_site_id and m.user_id = v_uid and m.status = 'active' and m.role in ('owner', 'editor')
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'validation_failed: token_hash' using errcode = '22023';
  end if;
  if p_scopes is null or cardinality(p_scopes) < 1 or cardinality(p_scopes) > 4 then
    raise exception 'validation_failed: scopes' using errcode = '22023';
  end if;
  select array_agg(distinct s) into v_scopes from unnest(p_scopes) as s;
  if exists (
    select 1 from unnest(v_scopes) as s
    where s not in ('site:read', 'content:write', 'preview:create', 'task:progress')
  ) then
    raise exception 'validation_failed: scopes' using errcode = '22023';
  end if;
  if p_expires_at is null or p_expires_at <= v_now or p_expires_at > v_now + interval '21 minutes' then
    raise exception 'validation_failed: expires_at' using errcode = '22023';
  end if;

  select * into v_task from public.agent_tasks a
  where a.id = p_task_id and a.site_id = p_site_id
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_task.site_ref is null or v_task.task_key is null then
    raise exception 'validation_failed: task_link' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.sites s
    where s.id = p_site_id and s.site_ref = v_task.site_ref and s.deleted_at is null
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- Only one active capability per task. Re-issuing revokes the old one.
  update public.agent_capabilities
  set revoked_at = v_now, revoked_reason = 'reissued', revoked_by = 'system'
  where site_ref = v_task.site_ref and task_key = v_task.task_key and revoked_at is null;
  if found then
    perform public.wb_agent_audit('capability.revoke_task', 'allow', 'reissued', v_task.site_ref, v_task.task_key, null, 'system');
  end if;

  insert into public.agent_capabilities (
    id, token_hash, site_id, task_id, site_ref, task_key, scopes, nonce, expires_at, created_by, created_at
  ) values (
    v_id, p_token_hash, p_site_id, p_task_id, v_task.site_ref, v_task.task_key, v_scopes,
    encode(extensions.gen_random_bytes(16), 'hex'), p_expires_at, v_uid, v_now
  );
  perform public.wb_agent_audit('capability.issue', 'allow', 'issued', v_task.site_ref, v_task.task_key, v_id, 'runtime');
  return jsonb_build_object(
    'id', v_id,
    'site_ref', v_task.site_ref,
    'task_key', v_task.task_key,
    'scopes', to_jsonb(v_scopes),
    'expires_at', p_expires_at
  );
end; $$;
revoke all on function public.wb_agent_issue_capability(text, uuid, uuid, text[], timestamptz, uuid) from public, anon;
grant execute on function public.wb_agent_issue_capability(text, uuid, uuid, text[], timestamptz, uuid) to authenticated, service_role;

-- GET /agent/sites/{site_ref}/tasks/{task_key}/request (scope site:read).
create or replace function public.wb_agent_task_read(
  p_token_hash text,
  p_site_ref text,
  p_task_key text,
  p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_cap public.agent_capabilities%rowtype;
  v_task public.agent_tasks%rowtype;
begin
  v_cap := public.wb_agent_authorize(p_token_hash, p_site_ref, p_task_key, 'site:read');
  v_task := public.wb_agent_task_row(p_site_ref, p_task_key);
  return jsonb_build_object(
    'ok', true,
    'task', jsonb_build_object(
      'site_ref', v_task.site_ref,
      'task_key', v_task.task_key,
      'task_type', v_task.task_type,
      'role', v_task.role,
      'status', v_task.status,
      'request_text', v_task.request_text,
      'created_at', v_task.created_at,
      'updated_at', v_task.updated_at
    )
  );
end; $$;
revoke all on function public.wb_agent_task_read(text, text, text, text) from public;
grant execute on function public.wb_agent_task_read(text, text, text, text) to anon, authenticated, service_role;

-- POST /agent/sites/{site_ref}/tasks/{task_key}/progress (scope task:progress).
-- `published` and any status outside the agent set are rejected.
create or replace function public.wb_agent_task_progress(
  p_token_hash text,
  p_site_ref text,
  p_task_key text,
  p_idempotency_key text,
  p_status text,
  p_summary text default ''
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_cap public.agent_capabilities%rowtype;
  v_task public.agent_tasks%rowtype;
  v_scope text;
  v_hash text;
  v_cached jsonb;
  v_response jsonb;
  v_now timestamptz := now();
  v_summary text := coalesce(btrim(coalesce(p_summary, '')), '');
begin
  v_cap := public.wb_agent_authorize(p_token_hash, p_site_ref, p_task_key, 'task:progress');
  if p_status is null or p_status not in ('in_progress', 'ready-for-preview', 'needs-customer', 'partial', 'blocked') then
    raise exception 'validation_failed: status' using errcode = '22023';
  end if;
  if char_length(v_summary) > 240 then
    raise exception 'validation_failed: summary' using errcode = '22023';
  end if;
  perform public.wb_agent_idem_key_ok(p_idempotency_key);
  v_scope := 'agent:progress:' || p_site_ref || ':' || p_task_key;
  v_hash := encode(extensions.digest(p_status || '|' || v_summary, 'sha256'), 'hex');
  v_cached := public.wb_agent_idem_check(v_scope, p_idempotency_key, v_cap.site_id, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  v_task := public.wb_agent_task_row(p_site_ref, p_task_key);
  update public.agent_tasks
  set status = p_status, updated_at = v_now
  where id = v_task.id and site_id = v_task.site_id;
  if v_task.status <> p_status then
    insert into public.task_events (site_id, task_id, event_type, actor_type, payload_redacted, created_at)
    values (
      v_task.site_id, v_task.id, 'task.status_changed', 'agent',
      jsonb_build_object('from_status', v_task.status, 'to_status', p_status, 'source', 'agent_api'),
      v_now
    );
  end if;
  v_response := jsonb_build_object(
    'ok', true,
    'task', jsonb_build_object(
      'site_ref', p_site_ref,
      'task_key', p_task_key,
      'status', p_status,
      'updated_at', v_now
    )
  );
  return public.wb_agent_idem_store(v_scope, p_idempotency_key, v_cap.site_id, v_hash, v_response);
end; $$;
revoke all on function public.wb_agent_task_progress(text, text, text, text, text, text) from public;
grant execute on function public.wb_agent_task_progress(text, text, text, text, text, text) to anon, authenticated, service_role;

-- POST /agent/sites/{site_ref}/tasks/{task_key}/content (scope content:write).
-- Writes draft pages only. Existing published pages are overwritten as draft;
-- this RPC cannot set status = 'published' and never creates a release pointer.
create or replace function public.wb_agent_task_write_content(
  p_token_hash text,
  p_site_ref text,
  p_task_key text,
  p_idempotency_key text,
  p_pages jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_cap public.agent_capabilities%rowtype;
  v_task public.agent_tasks%rowtype;
  v_scope text;
  v_hash text;
  v_cached jsonb;
  v_response jsonb;
  v_now timestamptz := now();
  v_item jsonb;
  v_slug text;
  v_title text;
  v_content jsonb;
  v_page public.site_pages%rowtype;
  v_pages_out jsonb := '[]'::jsonb;
begin
  v_cap := public.wb_agent_authorize(p_token_hash, p_site_ref, p_task_key, 'content:write');
  perform public.wb_agent_idem_key_ok(p_idempotency_key);
  if p_pages is null or jsonb_typeof(p_pages) <> 'array'
     or jsonb_array_length(p_pages) < 1 or jsonb_array_length(p_pages) > 20 then
    raise exception 'validation_failed: pages' using errcode = '22023';
  end if;
  v_scope := 'agent:content:' || p_site_ref || ':' || p_task_key;
  v_hash := encode(extensions.digest(p_pages::text, 'sha256'), 'hex');
  v_cached := public.wb_agent_idem_check(v_scope, p_idempotency_key, v_cap.site_id, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  v_task := public.wb_agent_task_row(p_site_ref, p_task_key);

  for v_item in select value from jsonb_array_elements(p_pages) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'validation_failed: page' using errcode = '22023';
    end if;
    v_slug := btrim(coalesce(v_item->>'slug', ''));
    if v_slug !~ '^[a-z0-9][a-z0-9-]{0,62}$' then
      raise exception 'validation_failed: page.slug' using errcode = '22023';
    end if;
    v_title := btrim(coalesce(v_item->>'title', ''));
    if char_length(v_title) < 1 or char_length(v_title) > 200 then
      raise exception 'validation_failed: page.title' using errcode = '22023';
    end if;
    v_content := v_item->'content_json';
    if v_content is null or jsonb_typeof(v_content) <> 'object' then
      raise exception 'validation_failed: page.content_json' using errcode = '22023';
    end if;
    if octet_length(v_content::text) > 65536 then
      raise exception 'validation_failed: page.content_json' using errcode = '22023';
    end if;

    select * into v_page from public.site_pages p
    where p.site_id = v_task.site_id and p.slug = v_slug
    for update;
    if found then
      update public.site_pages
      set title = v_title, content_json = v_content, status = 'draft',
          version = v_page.version + 1, updated_at = v_now, deleted_at = null
      where id = v_page.id
      returning * into v_page;
    else
      insert into public.site_pages (site_id, slug, title, content_json, status, version, created_at, updated_at)
      values (v_task.site_id, v_slug, v_title, v_content, 'draft', 1, v_now, v_now)
      returning * into v_page;
    end if;
    v_pages_out := v_pages_out || jsonb_build_array(jsonb_build_object(
      'slug', v_page.slug, 'title', v_page.title, 'version', v_page.version, 'status', v_page.status
    ));
  end loop;

  if v_task.status not in ('published', 'done') then
    update public.agent_tasks
    set status = 'in_progress', updated_at = v_now
    where id = v_task.id and site_id = v_task.site_id;
    if v_task.status <> 'in_progress' then
      insert into public.task_events (site_id, task_id, event_type, actor_type, payload_redacted, created_at)
      values (
        v_task.site_id, v_task.id, 'task.status_changed', 'agent',
        jsonb_build_object('from_status', v_task.status, 'to_status', 'in_progress', 'source', 'agent_api'),
        v_now
      );
    end if;
  end if;

  v_response := jsonb_build_object('ok', true, 'pages', v_pages_out, 'published', false);
  return public.wb_agent_idem_store(v_scope, p_idempotency_key, v_cap.site_id, v_hash, v_response);
end; $$;
revoke all on function public.wb_agent_task_write_content(text, text, text, text, jsonb) from public;
grant execute on function public.wb_agent_task_write_content(text, text, text, text, jsonb) to anon, authenticated, service_role;

-- POST /agent/sites/{site_ref}/tasks/{task_key}/preview (scope preview:create).
-- Creates a private, expiring preview release and token. No deployment row,
-- no published status and no change to sites.status.
create or replace function public.wb_agent_task_create_preview(
  p_token_hash text,
  p_site_ref text,
  p_task_key text,
  p_idempotency_key text,
  p_ttl_seconds integer default 172800
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_cap public.agent_capabilities%rowtype;
  v_task public.agent_tasks%rowtype;
  v_scope text;
  v_hash text;
  v_cached jsonb;
  v_response jsonb;
  v_now timestamptz := now();
  v_ttl integer := coalesce(p_ttl_seconds, 172800);
  v_pages jsonb;
  v_snapshot jsonb;
  v_content_hash text;
  v_version integer;
  v_release_id uuid := extensions.gen_random_uuid();
  v_raw text;
  v_expires timestamptz;
begin
  v_cap := public.wb_agent_authorize(p_token_hash, p_site_ref, p_task_key, 'preview:create');
  perform public.wb_agent_idem_key_ok(p_idempotency_key);
  if v_ttl < 1 or v_ttl > 604800 then
    raise exception 'validation_failed: ttl_seconds' using errcode = '22023';
  end if;
  v_scope := 'agent:preview:' || p_site_ref || ':' || p_task_key;
  v_hash := encode(extensions.digest('preview|' || v_ttl::text, 'sha256'), 'hex');
  v_cached := public.wb_agent_idem_check(v_scope, p_idempotency_key, v_cap.site_id, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  v_task := public.wb_agent_task_row(p_site_ref, p_task_key);
  perform 1 from public.sites s where s.id = v_task.site_id for update;

  select coalesce(jsonb_agg(jsonb_build_object(
    'slug', p.slug, 'title', p.title, 'content_json', p.content_json, 'status', p.status, 'version', p.version
  ) order by p.slug), '[]'::jsonb)
  into v_pages
  from public.site_pages p
  where p.site_id = v_task.site_id and p.deleted_at is null;
  v_snapshot := jsonb_build_object('site_ref', p_site_ref, 'task_key', p_task_key, 'pages', v_pages);
  v_content_hash := encode(extensions.digest(v_snapshot::text, 'sha256'), 'hex');

  select coalesce(max(version_no), 0) + 1 into v_version
  from public.site_releases where site_id = v_task.site_id;
  insert into public.site_releases (id, site_id, version_no, task_id, status, content_hash, snapshot_json, created_at, built_at)
  values (v_release_id, v_task.site_id, v_version, v_task.id, 'preview_ready', v_content_hash, v_snapshot, v_now, v_now);

  v_raw := encode(extensions.gen_random_bytes(32), 'hex');
  v_expires := v_now + make_interval(secs => v_ttl);
  insert into public.release_preview_tokens (token_hash, site_id, release_id, created_by, scopes_json, created_at, expires_at)
  values (
    encode(extensions.digest(v_raw, 'sha256'), 'hex'), v_task.site_id, v_release_id, v_task.created_by,
    '["read:release","read:assets"]', v_now, v_expires
  );

  if v_task.status not in ('published', 'done') then
    update public.agent_tasks
    set status = 'ready-for-preview', updated_at = v_now
    where id = v_task.id and site_id = v_task.site_id;
    if v_task.status <> 'ready-for-preview' then
      insert into public.task_events (site_id, task_id, event_type, actor_type, payload_redacted, created_at)
      values (
        v_task.site_id, v_task.id, 'task.status_changed', 'agent',
        jsonb_build_object('from_status', v_task.status, 'to_status', 'ready-for-preview', 'source', 'agent_api'),
        v_now
      );
    end if;
  end if;

  v_response := jsonb_build_object(
    'ok', true,
    'preview', jsonb_build_object(
      'preview_artifact_id', v_release_id,
      'version_no', v_version,
      'status', 'preview_ready',
      'preview_url', 'https://sites.chabooksaz.ir/p/' || v_raw,
      'expires_at', v_expires,
      'noindex', true,
      'published', false
    )
  );
  return public.wb_agent_idem_store(v_scope, p_idempotency_key, v_cap.site_id, v_hash, v_response);
end; $$;
revoke all on function public.wb_agent_task_create_preview(text, text, text, text, integer) from public;
grant execute on function public.wb_agent_task_create_preview(text, text, text, text, integer) to anon, authenticated, service_role;

-- Owner/editor revocation helper for active capabilities of one task.
-- Revocation is recorded in audit without storing any token or token hash.
create or replace function public.wb_agent_revoke_task_capabilities(
  p_site_id uuid,
  p_task_id uuid,
  p_reason text default 'owner_cancelled'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'owner_cancelled');
  v_task public.agent_tasks%rowtype;
  v_count integer := 0;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if v_reason !~ '^[a-z][a-z0-9_.:-]{0,63}$' then
    raise exception 'validation_failed: reason' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.site_members m
    where m.site_id = p_site_id and m.user_id = v_uid and m.status = 'active' and m.role in ('owner', 'editor')
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_task from public.agent_tasks a where a.id = p_task_id and a.site_id = p_site_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.agent_capabilities
  set revoked_at = now(), revoked_reason = v_reason, revoked_by = 'owner'
  where site_ref = v_task.site_ref and task_key = v_task.task_key and revoked_at is null;
  get diagnostics v_count = row_count;
  perform public.wb_agent_audit('capability.revoke_task', 'allow', v_reason, v_task.site_ref, v_task.task_key, null, 'owner');
  return jsonb_build_object('ok', true, 'site_ref', v_task.site_ref, 'task_key', v_task.task_key, 'revoked_count', v_count);
end; $$;
revoke all on function public.wb_agent_revoke_task_capabilities(uuid, uuid, text) from public, anon;
grant execute on function public.wb_agent_revoke_task_capabilities(uuid, uuid, text) to authenticated, service_role;

notify pgrst, 'reload schema';
