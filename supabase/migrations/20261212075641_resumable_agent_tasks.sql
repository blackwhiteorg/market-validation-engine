-- Resumable long-running agent tasks: renewable lease + durable checkpoints.
create table if not exists agent_gateway.task_progress (
  issue_number integer primary key check (issue_number > 0),
  progress jsonb not null default '{}'::jsonb,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table agent_gateway.task_progress enable row level security;
revoke all on table agent_gateway.task_progress from public, anon, authenticated;
grant select, insert, update, delete on table agent_gateway.task_progress to service_role;

create or replace function public.agent_renew_claim(
  p_claim_id uuid, p_issue_number integer, p_agent_uid uuid, p_ticket_hash text
) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare v_expiry timestamptz; v_created timestamptz;
begin
  select lease_expires_at, created_at into v_expiry, v_created
  from agent_gateway.claims
  where claim_id=p_claim_id and issue_number=p_issue_number and agent_uid=p_agent_uid
    and capability_hash=p_ticket_hash and status='claimed'
  for update;
  if not found or v_expiry <= pg_catalog.clock_timestamp()
     or v_created + interval '3 hours' <= pg_catalog.clock_timestamp() then
    return null;
  end if;
  update agent_gateway.claims
  set lease_expires_at=least(pg_catalog.clock_timestamp()+interval '20 minutes',
                             v_created+interval '3 hours'),
      updated_at=pg_catalog.clock_timestamp()
  where claim_id=p_claim_id
  returning lease_expires_at into v_expiry;
  return v_expiry;
end;
$$;

create or replace function public.agent_save_progress(
  p_claim_id uuid, p_issue_number integer, p_agent_uid uuid,
  p_ticket_hash text, p_progress jsonb
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_ok boolean;
begin
  if p_progress is null or pg_catalog.octet_length(p_progress::text) > 16000 then
    return false;
  end if;
  select true into v_ok from agent_gateway.claims
  where claim_id=p_claim_id and issue_number=p_issue_number and agent_uid=p_agent_uid
    and capability_hash=p_ticket_hash and status='claimed'
    and lease_expires_at > pg_catalog.clock_timestamp()
  for update;
  if not coalesce(v_ok,false) then return false; end if;
  insert into agent_gateway.task_progress(issue_number,progress,updated_by,updated_at)
  values(p_issue_number,p_progress,p_agent_uid,pg_catalog.clock_timestamp())
  on conflict(issue_number) do update set progress=excluded.progress,
    updated_by=excluded.updated_by, updated_at=excluded.updated_at;
  return true;
end;
$$;

create or replace function public.agent_get_progress(p_issue_number integer)
returns jsonb
language sql security definer set search_path = ''
as $$
  select progress from agent_gateway.task_progress where issue_number=p_issue_number
$$;

revoke all on function public.agent_renew_claim(uuid,integer,uuid,text) from public,anon,authenticated;
revoke all on function public.agent_save_progress(uuid,integer,uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.agent_get_progress(integer) from public,anon,authenticated;
grant execute on function public.agent_renew_claim(uuid,integer,uuid,text) to service_role;
grant execute on function public.agent_save_progress(uuid,integer,uuid,text,jsonb) to service_role;
grant execute on function public.agent_get_progress(integer) to service_role;
