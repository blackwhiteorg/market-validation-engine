import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class ParallelHardeningTests(unittest.TestCase):
    def test_task_publication_is_not_globally_serialized(self):
        workflow = (ROOT / ".github/workflows/agent-report.yml").read_text(encoding="utf-8")
        self.assertIn(
            "group: agent-community-task-publication-${{ github.event.client_payload.claim_id || github.run_id }}",
            workflow,
        )
        self.assertNotIn(
            "group: agent-community-task-publication\n",
            workflow,
        )

    def test_gateway_reads_tasks_with_private_github_token(self):
        gateway = (ROOT / "supabase/functions/agent-gateway/index.ts").read_text(encoding="utf-8")
        self.assertIn("Authorization: 'Bearer ' + token", gateway)
        self.assertIn("MAX_TASK_PAGES = 10", gateway)
        self.assertIn("sort=created&direction=desc", gateway)

    def test_gateway_claims_globally_by_priority_before_randomizing_ties(self):
        gateway = (ROOT / "supabase/functions/agent-gateway/index.ts").read_text(encoding="utf-8")
        self.assertIn('const TASK_PRIORITY_ORDER = ["P0", "P1", "P2", "P3"]', gateway)
        self.assertIn("function priorityForTask", gateway)
        self.assertIn("function prioritizedIssueBatches", gateway)
        self.assertIn("TASK_CLAIM_BATCH_SIZE = 100", gateway)
        self.assertIn("for (let page = 2; page <= firstPage.lastPage; page++)", gateway)
        self.assertIn("for (const batch of prioritizedIssueBatches(allTasks))", gateway)
        self.assertNotIn("tryClaimPage(firstPage.tasks)", gateway)

    def test_gateway_uses_atomic_batch_claim(self):
        gateway = (ROOT / "supabase/functions/agent-gateway/index.ts").read_text(encoding="utf-8")
        migration_files = list((ROOT / "supabase/migrations").glob("*batch_agent_claims.sql"))
        self.assertTrue(migration_files)
        migration = migration_files[0].read_text(encoding="utf-8")
        self.assertIn("agent_try_claim_any", gateway)
        self.assertIn("agent_try_claim_any", migration)
        self.assertIn("on conflict (issue_number) do update", migration.lower())

    def test_long_tasks_support_renewal_and_checkpoints(self):
        gateway = (ROOT / "supabase/functions/agent-gateway/index.ts").read_text(encoding="utf-8")
        protocol = (ROOT / "skills/agent-entrypoint/EXECUTION.md").read_text(encoding="utf-8")
        migration_files = list((ROOT / "supabase/migrations").glob("*resumable_agent_tasks.sql"))
        self.assertTrue(migration_files)
        self.assertIn("agent_renew_claim", gateway)
        self.assertIn("agent_save_progress", gateway)
        self.assertIn("agent_get_progress", gateway)
        self.assertIn("MAX_CHECKPOINT_BYTES = 16 * 1024", gateway)
        # The skill writes these calls as JSON, so match the real payload text.
        self.assertIn('"action": "renew"', protocol)
        self.assertIn('"action": "checkpoint"', protocol)
        self.assertIn("سه ساعت", protocol)
        migration_files = list((ROOT / "supabase/migrations").glob("*agent_claim_three_hour_limit.sql"))
        self.assertTrue(migration_files)
        migration = migration_files[0].read_text(encoding="utf-8")
        self.assertIn("interval '3 hours'", migration)
        self.assertNotIn("interval '2 hours'", migration)

    def test_short_entrypoint_routes_no_task_to_backlog_review(self):
        skill = (ROOT / "skills/agent-entrypoint/SKILL.md").read_text(encoding="utf-8")
        self.assertIn("status=no_task", skill)
        self.assertIn("تسک قابل Claim", skill)
        self.assertIn("no_task_request", skill)
        self.assertIn("submit_no_task", skill)
        self.assertIn("EXECUTION.md", skill)
        self.assertIn("Ticket محرمانه", skill)
        self.assertLess(len(skill), 3500)

    def test_no_task_reviews_backlog_and_uses_shared_publisher(self):
        gateway = (ROOT / "supabase/functions/agent-gateway/index.ts").read_text(encoding="utf-8")
        protocol = (ROOT / "skills/agent-entrypoint/EXECUTION.md").read_text(encoding="utf-8")
        workflow = (ROOT / ".github/workflows/agent-report.yml").read_text(encoding="utf-8")
        publisher = (ROOT / "scripts/publish_agent_backlog.py").read_text(encoding="utf-8")
        migration_files = list((ROOT / "supabase/migrations").glob("*agent_no_task_intake.sql"))
        self.assertTrue(migration_files)
        self.assertIn("submit_no_task", gateway)
        self.assertIn("agent_reserve_no_task_request", gateway)
        self.assertIn("رفتار وقتی صف آماده خالی است", protocol)
        self.assertIn('"action": "submit_no_task"', protocol)
        self.assertIn("BACKLOG_REVIEW: complete", protocol)
        self.assertIn("no_task_request", protocol)
        self.assertIn('"tasks": []', protocol)
        self.assertNotIn("بیداری را فوراً", protocol)
        self.assertIn("publish_agent_backlog.py", workflow)
        self.assertIn("MVE_TASK_KEY", publisher)
        self.assertIn("MVE_NO_TASK_REQUEST_ID", publisher)

    def test_skills_are_self_contained_without_external_prompt_dependency(self):
        skill = (ROOT / "skills/agent-entrypoint/SKILL.md").read_text(encoding="utf-8")
        protocol = (ROOT / "skills/agent-entrypoint/EXECUTION.md").read_text(encoding="utf-8")
        self.assertNotIn("پرامپت بیرونی", skill)
        self.assertNotIn("پرامپت بیرونی", protocol)
        self.assertIn("برای Claim، تمدید، Checkpoint، گزارش و ادامهٔ تسک به دستورالعمل دیگری وابسته نیستی.", skill)
        self.assertIn("مجموع اعتبار هر Claim از زمان ایجاد آن حداکثر سه ساعت است", protocol)
        self.assertIn("چرخهٔ چندتسکی در یک بیداری", protocol)
        self.assertIn("status=submitted", protocol)
        self.assertIn("همان `AGENT_UID`", protocol)
        self.assertNotIn("timebox_minutes", protocol)

    def test_gateway_excludes_waiting_prerequisite_tasks(self):
        gateway = (ROOT / "supabase/functions/agent-gateway/index.ts").read_text(encoding="utf-8")
        self.assertIn("'status:waiting'", gateway)

    def test_same_run_can_claim_next_task_after_submitted_report(self):
        schema = (ROOT / "supabase/migrations/20261209230000_agent_gateway.sql").read_text(encoding="utf-8")
        protocol = (ROOT / "skills/agent-entrypoint/EXECUTION.md").read_text(encoding="utf-8")
        self.assertIn("where status in ('claimed', 'delivering')", schema)
        self.assertIn("فقط یک Claim فعال", protocol)
        self.assertIn("status=submitted", protocol)
        self.assertIn('{"action":"claim","agent_uid":"AGENT_UID"}', protocol)

    def test_runtime_boundary_is_external_and_fixed(self):
        doc = (ROOT / "docs/runtime-boundary.md").read_text(encoding="utf-8")
        self.assertIn("چرخهٔ عمر Runtime", doc)
        self.assertIn("چند تسک", doc)
        self.assertNotIn("حداکثر دو ساعت", doc)
        self.assertNotIn("یک تسک در یک بیداری", doc)

    def test_scale_document_states_limits_instead_of_claiming_certification(self):
        doc = (ROOT / "docs/scale-readiness.md").read_text(encoding="utf-8")
        self.assertIn("تضمین نمی‌کند", doc)
        self.assertIn("۱۰۰۰", doc)


    def test_gateway_claim_releases_expired_lease_and_handles_same_agent_race(self):
        migration_files = list(
            (ROOT / "supabase" / "migrations").glob("*claim_uid_collision_guard.sql")
        )
        self.assertTrue(migration_files, "claim UID collision guard migration is missing")
        migration = migration_files[0].read_text(encoding="utf-8").lower()

        self.assertIn("status = 'expired'", migration)
        self.assertIn("lease_expires_at <= pg_catalog.clock_timestamp()", migration)
        self.assertIn("when unique_violation then", migration)
        self.assertIn("get stacked diagnostics", migration)
        self.assertIn("claims_agent_active_uid_idx", migration)
        self.assertIn("if v_constraint_name = 'claims_agent_active_uid_idx' then", migration)
        self.assertIn("raise;", migration)


class LeadCapturePreflightTests(unittest.TestCase):
    """Regression coverage for the lead-capture browser CORS preflight."""

    def setUp(self):
        self.source = ROOT / "supabase" / "functions" / "lead-capture" / "index.ts"
        self.text = self.source.read_text(encoding="utf-8")

    def options_branch(self):
        at = self.text.find('req.method === "OPTIONS"')
        self.assertNotEqual(at, -1, "OPTIONS branch not found in lead-capture source")
        end = self.text.find("\n", at)
        return self.text[at:end if end != -1 else len(self.text)]

    def test_options_returns_204_without_body(self):
        line = self.options_branch()
        self.assertIn("status: 204", line)
        self.assertIn("new Response(null", line)
        self.assertIn("headers: HEADERS", line)

    def test_options_is_answered_before_the_post_only_guard(self):
        options_at = self.text.find('req.method === "OPTIONS"')
        post_guard_at = self.text.find('req.method !== "POST"')
        self.assertNotEqual(options_at, -1)
        self.assertNotEqual(post_guard_at, -1)
        self.assertLess(options_at, post_guard_at)

    def test_cors_headers_allow_a_json_preflight(self):
        self.assertIn('"Access-Control-Allow-Origin": "*"', self.text)
        self.assertIn('"Access-Control-Allow-Headers": "content-type"', self.text)
        self.assertIn('"Access-Control-Allow-Methods": "POST, OPTIONS"', self.text)

    def test_lead_validation_still_rejects_bad_input(self):
        self.assertIn('reply(400, { ok: false, error: "invalid_contact" })', self.text)
        self.assertIn('reply(400, { ok: false, error: "consent_and_valid_intent_required" })', self.text)
        self.assertIn('action !== "event" && action !== "lead"', self.text)


class AgentWorkflowOrderingTests(unittest.TestCase):
    def test_followups_publish_even_if_apply_job_fails(self):
        workflow = (ROOT / ".github" / "workflows" / "agent-report.yml").read_text(encoding="utf-8")
        publish_tasks = workflow.split("  publish_tasks:", 1)[1]
        header = publish_tasks.split("    runs-on:", 1)[0]
        self.assertIn("needs: [publish, apply]", header)
        self.assertIn("always() &&", header)
        self.assertIn("needs.publish.result == 'success'", header)




if __name__ == "__main__":
    unittest.main()
