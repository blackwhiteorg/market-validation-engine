-- Align the claim lease ceiling with the externally managed Runtime lifetime.
-- A Gateway lease reserves a task; it does not extend or manage the external Runtime.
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
     or v_created + interval '2 hours' <= pg_catalog.clock_timestamp() then
    return null;
  end if;
  update agent_gateway.claims
  set lease_expires_at=least(pg_catalog.clock_timestamp()+interval '20 minutes',
                             v_created+interval '2 hours'),
      updated_at=pg_catalog.clock_timestamp()
  where claim_id=p_claim_id
  returning lease_expires_at into v_expiry;
  return v_expiry;
end;
$$;

revoke all on function public.agent_renew_claim(uuid,integer,uuid,text) from public,anon,authenticated;
grant execute on function public.agent_renew_claim(uuid,integer,uuid,text) to service_role;
