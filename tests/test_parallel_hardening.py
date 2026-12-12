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
        self.assertIn("دو ساعت", protocol)
        migration_files = list((ROOT / "supabase/migrations").glob("*agent_claim_two_hour_limit.sql"))
        self.assertTrue(migration_files)
        migration = migration_files[0].read_text(encoding="utf-8")
        self.assertIn("interval '2 hours'", migration)

    def test_short_entrypoint_exits_no_task_without_loading_protocol(self):
        skill = (ROOT / "skills/agent-entrypoint/SKILL.md").read_text(encoding="utf-8")
        self.assertIn("پاسخ نهایی دقیقاً `no_task` باشد", skill)
        self.assertIn("EXECUTION.md", skill)
        self.assertLess(len(skill), 3000)
        self.assertNotIn("اگر Gateway پاسخ no_task داد نیز فقط done اعلام کن", skill)
        self.assertIn("حداکثر دو ساعت", skill)

    def test_skill_is_authoritative_and_outer_prompt_does_not_need_changes(self):
        skill = (ROOT / "skills/agent-entrypoint/SKILL.md").read_text(encoding="utf-8")
        protocol = (ROOT / "skills/agent-entrypoint/EXECUTION.md").read_text(encoding="utf-8")
        self.assertIn("پرامپت بیرونی", skill)
        self.assertIn("نباید ویرایش یا جایگزین شود", skill)
        self.assertIn("سقف قدیمی سه ساعت", protocol)
        self.assertIn("دو ساعت", protocol)

    def test_gateway_excludes_waiting_prerequisite_tasks(self):
        gateway = (ROOT / "supabase/functions/agent-gateway/index.ts").read_text(encoding="utf-8")
        self.assertIn("'status:waiting'", gateway)

    def test_runtime_boundary_is_external_and_fixed(self):
        doc = (ROOT / "docs/runtime-boundary.md").read_text(encoding="utf-8")
        self.assertIn("خارج از این اکوسیستم", doc)
        self.assertIn("حداکثر دو ساعت", doc)
        self.assertIn("یک بیداری", doc)

    def test_scale_document_states_limits_instead_of_claiming_certification(self):
        doc = (ROOT / "docs/scale-readiness.md").read_text(encoding="utf-8")
        self.assertIn("تضمین نمی‌کند", doc)
        self.assertIn("۱۰۰۰", doc)


if __name__ == "__main__":
    unittest.main()
