-- A failed report delivery can leave a claim row in status='delivering'.
-- The previous cleanup only expired status='claimed' rows, so an expired
-- delivering row kept claims_agent_active_uid_idx locked forever and blocked
-- every future claim by the same agent. Expire both active states whenever
-- their lease has expired before trying to insert/reclaim in the batch.
CREATE OR REPLACE FUNCTION public.agent_try_claim_any(
  p_issue_numbers integer[],
  p_agent_uid uuid,
  p_ticket_hash text,
  p_lease_expires_at timestamp with time zone
)
RETURNS TABLE(claimed_issue_number integer, claim_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_issue_number integer;
  v_claim_id uuid;
  v_constraint_name text;
BEGIN
  IF p_issue_numbers IS NULL
     OR coalesce(pg_catalog.cardinality(p_issue_numbers), 0) < 1
     OR pg_catalog.cardinality(p_issue_numbers) > 100
     OR p_agent_uid IS NULL
     OR p_ticket_hash IS NULL OR length(p_ticket_hash) <> 64
     OR p_lease_expires_at <= pg_catalog.clock_timestamp()
     OR p_lease_expires_at > pg_catalog.clock_timestamp() + interval '21 minutes' THEN
    RAISE EXCEPTION 'invalid batch claim arguments';
  END IF;

  UPDATE agent_gateway.claims
  SET status = 'expired',
      updated_at = pg_catalog.clock_timestamp()
  WHERE status IN ('claimed', 'delivering')
    AND lease_expires_at <= pg_catalog.clock_timestamp();

  FOR v_issue_number IN
    SELECT candidate.issue_number
    FROM pg_catalog.unnest(p_issue_numbers) WITH ORDINALITY AS candidate(issue_number, ord)
    WHERE candidate.issue_number IS NOT NULL AND candidate.issue_number > 0
    GROUP BY candidate.issue_number
    ORDER BY min(candidate.ord)
  LOOP
    v_claim_id := NULL;

    BEGIN
      INSERT INTO agent_gateway.claims (
        issue_number, agent_uid, capability_hash, lease_expires_at,
        status, report_sha256, created_at, updated_at, submitted_at
      )
      VALUES (
        v_issue_number, p_agent_uid, p_ticket_hash, p_lease_expires_at,
        'claimed', NULL, pg_catalog.now(), pg_catalog.now(), NULL
      )
      ON CONFLICT (issue_number) DO UPDATE
        SET claim_id = pg_catalog.gen_random_uuid(),
            agent_uid = excluded.agent_uid,
            capability_hash = excluded.capability_hash,
            lease_expires_at = excluded.lease_expires_at,
            status = 'claimed',
            report_sha256 = NULL,
            created_at = pg_catalog.now(),
            updated_at = pg_catalog.now(),
            submitted_at = NULL
      WHERE agent_gateway.claims.status IN ('claimed', 'delivering', 'expired', 'submitted')
        AND (
          agent_gateway.claims.status IN ('expired', 'submitted')
          OR agent_gateway.claims.lease_expires_at <= pg_catalog.clock_timestamp()
        )
      RETURNING agent_gateway.claims.claim_id INTO v_claim_id;
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint_name = constraint_name;
        IF v_constraint_name = 'claims_agent_active_uid_idx' THEN
          RETURN;
        END IF;
        RAISE;
    END;

    IF v_claim_id IS NOT NULL THEN
      RETURN QUERY SELECT v_issue_number, v_claim_id;
      RETURN;
    END IF;
  END LOOP;

  RETURN;
END;
$function$;
