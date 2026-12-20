-- Panel request -> GitHub Issue -> agent task bridge.
-- Contract: docs/website-builder-gateway-bridge-contract.md
-- Adds the stable public site reference, the task/Issue link columns, and the
-- uniqueness rules that make Issue creation idempotent. No customer data moves.
create extension if not exists pgcrypto;

-- Deterministic, non-reversible public reference. The Edge API derives the same
-- value from site_id, so the bridge works before and after the backfill.
create or replace function public.wb_site_ref_for(p_id uuid) returns text
language sql immutable set search_path = extensions, public as $$
  select 'site_' || substr(encode(digest('site_ref:' || p_id::text, 'sha256'), 'hex'), 1, 16);
$$;
revoke all on function public.wb_site_ref_for(uuid) from public, anon;
grant execute on function public.wb_site_ref_for(uuid) to authenticated, service_role;

alter table public.sites add column if not exists site_ref text;
update public.sites set site_ref = public.wb_site_ref_for(id) where site_ref is null;

create or replace function public.wb_sites_set_site_ref() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.id is null then new.id := gen_random_uuid(); end if;
  if new.site_ref is null then new.site_ref := public.wb_site_ref_for(new.id); end if;
  return new;
end; $$;
revoke all on function public.wb_sites_set_site_ref() from public, anon, authenticated;
drop trigger if exists sites_set_site_ref on public.sites;
create trigger sites_set_site_ref before insert on public.sites
for each row execute function public.wb_sites_set_site_ref();

alter table public.sites drop constraint if exists sites_site_ref_shape;
alter table public.sites add constraint sites_site_ref_shape check (site_ref ~ '^site_[a-z0-9]{16}$');
alter table public.sites alter column site_ref set not null;
create unique index if not exists sites_site_ref_key on public.sites (site_ref);

-- Bridge columns on agent_tasks. request_text stays private; only these public
-- identifiers may appear in an Issue.
alter table public.agent_tasks add column if not exists project_type text not null default 'BUILDER';
alter table public.agent_tasks add column if not exists site_ref text;
alter table public.agent_tasks add column if not exists task_key text;
alter table public.agent_tasks add column if not exists role text;
alter table public.agent_tasks add column if not exists issue_number bigint;
alter table public.agent_tasks add column if not exists issue_url text;
alter table public.agent_tasks add column if not exists correlation_id uuid;
alter table public.agent_tasks add column if not exists report_sha256 text;

alter table public.agent_tasks drop constraint if exists agent_tasks_task_key_shape;
alter table public.agent_tasks add constraint agent_tasks_task_key_shape
  check (task_key is null or task_key ~ '^builder-[a-z0-9-]{3,60}$');
alter table public.agent_tasks drop constraint if exists agent_tasks_site_ref_shape;
alter table public.agent_tasks add constraint agent_tasks_site_ref_shape
  check (site_ref is null or site_ref ~ '^site_[a-z0-9]{16}$');

-- One Issue per panel task, and one task per task_key: a retried request can
-- never open a second Issue for the same key.
create unique index if not exists agent_tasks_issue_number_key
  on public.agent_tasks (issue_number) where issue_number is not null;
create unique index if not exists agent_tasks_task_key_key
  on public.agent_tasks (task_key) where task_key is not null;
create index if not exists agent_tasks_site_ref_idx on public.agent_tasks (site_ref) where site_ref is not null;

-- Agents look a site up by its public reference, never by the internal id.
create or replace function public.wb_site_by_ref(p_site_ref text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'site_ref', s.site_ref,
    'status', s.status,
    'site_type', s.site_type
  )
  from public.sites s
  where s.site_ref = p_site_ref and s.deleted_at is null
  limit 1;
$$;
revoke all on function public.wb_site_by_ref(text) from public, anon, authenticated;
grant execute on function public.wb_site_by_ref(text) to service_role;
