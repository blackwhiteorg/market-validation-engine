from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from issue_status_labels import without_status_labels


class IssueStatusLabelTests(unittest.TestCase):
    def test_removes_every_status_label_but_preserves_other_labels(self) -> None:
        labels = [
            {"name": "status:ready"},
            {"name": "BUILDER"},
            {"name": "status:in-progress"},
            {"name": "priority:P1"},
            {"name": "builder"},
        ]
        self.assertEqual(
            without_status_labels(labels),
            ["BUILDER", "priority:P1", "builder"],
        )

    def test_handles_string_labels_and_case_insensitive_status_prefix(self) -> None:
        self.assertEqual(
            without_status_labels(["Status:WAITING", "market", "status:done"]),
            ["market"],
        )


class QueueRecoveryContractTests(unittest.TestCase):
    def test_claim_migration_allows_only_submitted_or_expired_reclaim(self) -> None:
        migration = (
            ROOT / "supabase" / "migrations"
            / "20261217074849_submitted_claim_reclaim.sql"
        ).read_text(encoding="utf-8")
        self.assertIn("'claimed', 'delivering', 'expired', 'submitted'", migration)
        self.assertIn("lease_expires_at <= pg_catalog.clock_timestamp()", migration)
        self.assertIn("status IN ('expired', 'submitted')", migration)

    def test_stale_delivering_claim_migration_expires_both_active_states(self) -> None:
        migration = (
            ROOT / "supabase" / "migrations"
            / "20261217120000_stale_delivering_claim_self_heal.sql"
        ).read_text(encoding="utf-8")
        self.assertIn("status IN ('claimed', 'delivering')", migration)
        self.assertIn("lease_expires_at <= pg_catalog.clock_timestamp()", migration)
        self.assertIn("status IN ('claimed', 'delivering', 'expired', 'submitted')", migration)

    def test_no_task_dispatches_backlog_review_with_recoverable_gateway(self) -> None:
        gateway = (
            ROOT / "supabase" / "functions" / "agent-gateway" / "index.ts"
        ).read_text(encoding="utf-8")
        skill = (
            ROOT / "skills" / "agent-entrypoint" / "SKILL.md"
        ).read_text(encoding="utf-8")
        execution = (
            ROOT / "skills" / "agent-entrypoint" / "EXECUTION.md"
        ).read_text(encoding="utf-8")
        workflow = (
            ROOT / ".github" / "workflows" / "agent-report.yml"
        ).read_text(encoding="utf-8")
        self.assertNotIn("next_action: 'stop'", gateway)
        self.assertNotIn("no_task_backlog_review_disabled", gateway)
        self.assertIn("no_task_request", gateway)
        self.assertIn("async function submitNoTask", gateway)
        self.assertIn('"action": "submit_no_task"', execution)
        self.assertIn("no_task_request", skill)
        self.assertIn("agent_no_task", workflow)
        self.assertIn("publish_no_task_tasks", workflow)


if __name__ == "__main__":
    unittest.main()
