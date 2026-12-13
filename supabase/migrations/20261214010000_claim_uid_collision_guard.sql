-- Release expired claims and make same-agent concurrent claims a clean no_task result.
-- Only stale "claimed" leases are expired here. "delivering" rows are left intact
-- because GitHub report dispatch may still be in progress.

alter table agent_gateway.claims
  drop constraint if exists claims_status_check;

alter table agent_gateway.claims
  add constraint claims_status_check
  check (status in ('claimed', 'delivering', 'submitted', 'expired'));

update agent_gateway.claims
set status = 'expired',
    updated_at = pg_catalog.clock_timestamp()
where status = 'claimed'
  and lease_expires_at <= pg_catalog.clock_timestamp();

create or replace function public.agent_try_claim_any(
  p_issue_numbers integer[],
  p_agent_uid uuid,
  p_ticket_hash text,
  p_lease_expires_at timestamptz
)
returns table (claimed_issue_number integer, claim_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_issue_number integer;
  v_claim_id uuid;
  v_constraint_name text;
begin
  if p_issue_numbers is null
     or coalesce(pg_catalog.cardinality(p_issue_numbers), 0) < 1
     or pg_catalog.cardinality(p_issue_numbers) > 100
     or p_agent_uid is null
     or p_ticket_hash is null or length(p_ticket_hash) <> 64
     or p_lease_expires_at <= pg_catalog.clock_timestamp()
     or p_lease_expires_at > pg_catalog.clock_timestamp() + interval '21 minutes' then
    raise exception 'invalid batch claim arguments';
  end if;

  -- A claimed row whose lease expired must no longer hold the agent UID lock,
  -- even when the next invocation is trying a different Issue.
  update agent_gateway.claims
  set status = 'expired',
      updated_at = pg_catalog.clock_timestamp()
  where status = 'claimed'
    and lease_expires_at <= pg_catalog.clock_timestamp();

  for v_issue_number in
    select candidate.issue_number
    from pg_catalog.unnest(p_issue_numbers) with ordinality as candidate(issue_number, ord)
    where candidate.issue_number is not null and candidate.issue_number > 0
    group by candidate.issue_number
    order by min(candidate.ord)
  loop
    v_claim_id := null;

    begin
      insert into agent_gateway.claims (
        issue_number, agent_uid, capability_hash, lease_expires_at,
        status, report_sha256, created_at, updated_at, submitted_at
      )
      values (
        v_issue_number, p_agent_uid, p_ticket_hash, p_lease_expires_at,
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
        where agent_gateway.claims.status in ('claimed', 'delivering', 'expired')
          and (
            agent_gateway.claims.status = 'expired'
            or agent_gateway.claims.lease_expires_at <= pg_catalog.clock_timestamp()
          )
      returning agent_gateway.claims.claim_id into v_claim_id;
    exception
      when unique_violation then
        get stacked diagnostics v_constraint_name = constraint_name;
        if v_constraint_name = 'claims_agent_active_uid_idx' then
          -- Another concurrent request for this same agent already won a claim.
          -- Returning no row makes the Gateway respond with its normal no_task.
          return;
        end if;
        raise;
    end;

    if v_claim_id is not null then
      return query select v_issue_number, v_claim_id;
      return;
    end if;
  end loop;

  return;
end;
$$;

revoke all on function public.agent_try_claim_any(integer[], uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.agent_try_claim_any(integer[], uuid, text, timestamptz)
  to service_role;
