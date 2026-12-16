-- One-time capability for publishing work after an empty task-queue response.
-- Tokens are stored only as SHA-256 hashes and are scoped to one agent run.

create table if not exists agent_gateway.no_task_requests (
  request_id uuid primary key,
  agent_uid uuid not null,
  capability_hash text not null check (length(capability_hash) = 64),
  expires_at timestamptz not null,
  status text not null default 'issued'
    check (status in ('issued', 'delivering', 'submitted')),
  report_sha256 text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz
);

create index if not exists no_task_requests_expiry_idx
  on agent_gateway.no_task_requests (expires_at)
  where status in ('issued', 'delivering');

alter table agent_gateway.no_task_requests enable row level security;
revoke all on table agent_gateway.no_task_requests from public, anon, authenticated;
grant select, insert, update, delete on table agent_gateway.no_task_requests to service_role;

create or replace function public.agent_issue_no_task_request(
  p_request_id uuid,
  p_agent_uid uuid,
  p_capability_hash text,
  p_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_request_id is null or p_agent_uid is null
     or p_capability_hash is null or length(p_capability_hash) <> 64
     or p_expires_at <= pg_catalog.clock_timestamp()
     or p_expires_at > pg_catalog.clock_timestamp() + interval '11 minutes' then
    raise exception 'invalid no-task request arguments';
  end if;

  delete from agent_gateway.no_task_requests
  where created_at < pg_catalog.clock_timestamp() - interval '2 days'
    and status in ('submitted', 'issued');

  insert into agent_gateway.no_task_requests (
    request_id, agent_uid, capability_hash, expires_at, status
  ) values (
    p_request_id, p_agent_uid, p_capability_hash, p_expires_at, 'issued'
  )
  on conflict (request_id) do nothing;

  return found;
end;
$$;

create or replace function public.agent_reserve_no_task_request(
  p_request_id uuid,
  p_agent_uid uuid,
  p_capability_hash text,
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
  select status, report_sha256, expires_at
    into v_status, v_report_hash, v_expires_at
  from agent_gateway.no_task_requests
  where request_id = p_request_id
    and agent_uid = p_agent_uid
    and capability_hash = p_capability_hash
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

  if v_status <> 'issued' then
    return 'invalid';
  end if;

  update agent_gateway.no_task_requests
     set status = 'delivering',
         report_sha256 = p_report_hash,
         updated_at = pg_catalog.clock_timestamp()
   where request_id = p_request_id;

  return 'reserved';
end;
$$;

create or replace function public.agent_finish_no_task_request(
  p_request_id uuid,
  p_report_hash text,
  p_success boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update agent_gateway.no_task_requests
     set status = case when p_success then 'submitted' else 'issued' end,
         submitted_at = case when p_success then pg_catalog.now() else null end,
         report_sha256 = case when p_success then p_report_hash else null end,
         updated_at = pg_catalog.now()
   where request_id = p_request_id
     and report_sha256 = p_report_hash
     and status = 'delivering';

  return found;
end;
$$;

revoke all on function public.agent_issue_no_task_request(uuid, uuid, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.agent_reserve_no_task_request(uuid, uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.agent_finish_no_task_request(uuid, text, boolean)
  from public, anon, authenticated;

grant execute on function public.agent_issue_no_task_request(uuid, uuid, text, timestamptz)
  to service_role;
grant execute on function public.agent_reserve_no_task_request(uuid, uuid, text, text)
  to service_role;
grant execute on function public.agent_finish_no_task_request(uuid, text, boolean)
  to service_role;
