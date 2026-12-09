-- Market Validation Engine: isolated agent gateway state.
-- Apply only to a dedicated Supabase project, never the existing product-data project.

create schema if not exists agent_gateway;
revoke all on schema agent_gateway from public, anon, authenticated;
grant usage on schema agent_gateway to service_role;

create table if not exists agent_gateway.claims (
  issue_number integer primary key check (issue_number > 0),
  claim_id uuid not null unique default gen_random_uuid(),
  agent_uid uuid not null,
  capability_hash text not null check (length(capability_hash) = 64),
  lease_expires_at timestamptz not null,
  status text not null default 'claimed'
    check (status in ('claimed', 'delivering', 'submitted')),
  report_sha256 text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz
);

create unique index if not exists claims_agent_active_uid_idx
  on agent_gateway.claims (agent_uid)
  where status in ('claimed', 'delivering');

create index if not exists claims_lease_idx
  on agent_gateway.claims (lease_expires_at)
  where status in ('claimed', 'delivering');

alter table agent_gateway.claims enable row level security;
revoke all on table agent_gateway.claims from public, anon, authenticated;
grant select, insert, update, delete on table agent_gateway.claims to service_role;

create table if not exists agent_gateway.rate_limits (
  bucket_key text not null,
  window_start timestamptz not null,
  request_count integer not null default 0,
  primary key (bucket_key, window_start)
);

alter table agent_gateway.rate_limits enable row level security;
revoke all on table agent_gateway.rate_limits from public, anon, authenticated;
grant select, insert, update, delete on table agent_gateway.rate_limits to service_role;

create or replace function public.agent_check_rate_limit(
  p_bucket_key text,
  p_limit integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window_start timestamptz;
  v_count integer;
begin
  if p_bucket_key is null or length(p_bucket_key) < 8
     or p_limit < 1 or p_limit > 1000 then
    raise exception 'invalid rate-limit arguments';
  end if;

  v_window_start := pg_catalog.to_timestamp(
    pg_catalog.floor(pg_catalog.date_part('epoch', pg_catalog.clock_timestamp()) / 600) * 600
  );

  insert into agent_gateway.rate_limits (bucket_key, window_start, request_count)
  values (p_bucket_key, v_window_start, 1)
  on conflict (bucket_key, window_start)
  do update set request_count = agent_gateway.rate_limits.request_count + 1
  returning request_count into v_count;

  delete from agent_gateway.rate_limits
  where window_start < pg_catalog.now() - interval '2 days';

  return v_count <= p_limit;
end;
$$;

create or replace function public.agent_try_claim(
  p_issue_number integer,
  p_agent_uid uuid,
  p_ticket_hash text,
  p_lease_expires_at timestamptz
)
returns table (claimed boolean, claim_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim_id uuid;
begin
  if p_issue_number is null or p_issue_number < 1
     or p_agent_uid is null
     or p_ticket_hash is null or length(p_ticket_hash) <> 64
     or p_lease_expires_at <= pg_catalog.clock_timestamp()
     or p_lease_expires_at > pg_catalog.clock_timestamp() + interval '21 minutes' then
    raise exception 'invalid claim arguments';
  end if;

  insert into agent_gateway.claims (
    issue_number, agent_uid, capability_hash, lease_expires_at,
    status, report_sha256, created_at, updated_at, submitted_at
  )
  values (
    p_issue_number, p_agent_uid, p_ticket_hash, p_lease_expires_at,
    'claimed', null, pg_catalog.now(), pg_catalog.now(), null
  )
  on conflict (issue_number) do update
    set claim_id = pg_catalog.gen_random_uuid(),
        agent_uid = excluded.agent_uid,
        capability_hash = excluded.capability_hash,
        lease_expires_at = excluded.lease_expires_at,
        status = 'claimed',
        report_sha256 = null,
        created_at = pg_catalog.now(),
        updated_at = pg_catalog.now(),
        submitted_at = null
    where agent_gateway.claims.status in ('claimed', 'delivering')
      and agent_gateway.claims.lease_expires_at <= pg_catalog.clock_timestamp()
  returning agent_gateway.claims.claim_id into v_claim_id;

  return query select (v_claim_id is not null), v_claim_id;
end;
$$;

create or replace function public.agent_reserve_report(
  p_claim_id uuid,
  p_issue_number integer,
  p_agent_uid uuid,
  p_ticket_hash text,
  p_report_hash text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_report_hash text;
  v_expires_at timestamptz;
begin
  select c.status, c.report_sha256, c.lease_expires_at
    into v_status, v_report_hash, v_expires_at
  from agent_gateway.claims as c
  where c.claim_id = p_claim_id
    and c.issue_number = p_issue_number
    and c.agent_uid = p_agent_uid
    and c.capability_hash = p_ticket_hash
  for update;

  if not found then
    return 'invalid';
  end if;

  if v_status = 'submitted' and v_report_hash = p_report_hash then
    return 'submitted';
  end if;

  if v_expires_at <= pg_catalog.clock_timestamp() then
    return 'expired';
  end if;

  if v_status = 'delivering' then
    if v_report_hash = p_report_hash then
      return 'delivering';
    end if;
    return 'busy';
  end if;

  if v_status <> 'claimed' or v_expires_at <= pg_catalog.clock_timestamp() then
    return 'expired';
  end if;

  update agent_gateway.claims
     set status = 'delivering',
         report_sha256 = p_report_hash,
         updated_at = pg_catalog.now()
   where claim_id = p_claim_id;

  return 'reserved';
end;
$$;

create or replace function public.agent_finish_report(
  p_claim_id uuid,
  p_report_hash text,
  p_success boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update agent_gateway.claims
     set status = case when p_success then 'submitted' else 'claimed' end,
         submitted_at = case when p_success then pg_catalog.now() else null end,
         report_sha256 = case when p_success then p_report_hash else null end,
         updated_at = pg_catalog.now()
   where claim_id = p_claim_id
     and report_sha256 = p_report_hash
     and status = 'delivering';

  return found;
end;
$$;

revoke all on function public.agent_check_rate_limit(text, integer) from public, anon, authenticated;
revoke all on function public.agent_try_claim(integer, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.agent_reserve_report(uuid, integer, uuid, text, text) from public, anon, authenticated;
revoke all on function public.agent_finish_report(uuid, text, boolean) from public, anon, authenticated;

grant execute on function public.agent_check_rate_limit(text, integer) to service_role;
grant execute on function public.agent_try_claim(integer, uuid, text, timestamptz) to service_role;
grant execute on function public.agent_reserve_report(uuid, integer, uuid, text, text) to service_role;
grant execute on function public.agent_finish_report(uuid, text, boolean) to service_role;
