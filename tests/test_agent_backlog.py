import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import publish_agent_backlog as backlog
from publish_agent_backlog import ValidationError, backlog_tasks, make_backlog_issue_body


def report_for(tasks):
    return (
        "EMPTY_QUEUE_REVIEW: complete\n"
        "<!-- AGENT_TASKS_START -->\n"
        + json.dumps({"schema_version": 3, "tasks": tasks})
        + "\n<!-- AGENT_TASKS_END -->\n"
    )


def one_task(key="fresh-backlog-task"):
    return {
        "task_key": key,
        "role": "market-researcher",
        "title": "Validate a newly identified buyer problem",
        "objective": "Verify a specific recurring problem with direct evidence from likely buyers.",
        "outcome_stage": "evidence",
        "priority": "P2",
        "revenue_link": "Evidence will establish whether a buyer problem merits an offer and paid pilot.",
        "scope": ["Review public first-hand sources and existing repository evidence."],
        "deliverables": ["A concise evidence-backed task result."],
        "acceptance_criteria": ["Find and cite at least three independent first-hand sources."],
        "constraints": ["Do not invent demand or willingness to pay."],
        "depends_on": [],
    }


class AgentBacklogTests(unittest.TestCase):
    def test_empty_queue_is_a_valid_noop(self):
        self.assertEqual(backlog_tasks(report_for([])), [])

    def test_no_task_noop_refreshes_dependencies_without_creating_issues(self):
        report = report_for([])
        payload = {
            "request_id": "00000000-0000-4000-8000-000000000002",
            "agent_uid": "00000000-0000-4000-8000-000000000001",
            "report": report,
            "report_sha256": __import__("hashlib").sha256(report.encode("utf-8")).hexdigest(),
        }
        from unittest.mock import patch
        with patch.object(backlog, "all_issues", return_value=[]), \
             patch.object(backlog, "activate_ready_waiting_tasks", return_value=[340]) as activate, \
             patch.object(backlog, "github_api") as api:
            result = backlog.publish(payload)
        self.assertEqual(result["created"], [])
        self.assertEqual(result["waiting_activated"], [340])
        self.assertEqual(result["reason"], "no_additional_task_needed")
        activate.assert_called_once_with([])
        api.assert_not_called()

    def test_gateway_accepts_zero_task_no_task_proposal(self):
        root = Path(__file__).resolve().parents[1]
        source = (root / "supabase" / "functions" / "agent-gateway" / "index.ts").read_text(
            encoding="utf-8"
        )
        validator = source.split("function validateNoTaskProposal", 1)[1].split(
            "\n}\n", 1
        )[0]
        self.assertIn("if (tasks.length > 2)", validator)
        self.assertNotIn("tasks.length < 1", validator)

    def test_task_workflow_waits_for_apply_and_periodically_refreshes_queue(self):
        root = Path(__file__).resolve().parents[1]
        report_workflow = (root / ".github" / "workflows" / "agent-report.yml").read_text(
            encoding="utf-8"
        )
        refresh_workflow = (root / ".github" / "workflows" / "agent-queue-refresh.yml").read_text(
            encoding="utf-8"
        )
        self.assertIn("needs: [publish, apply]", report_workflow)
        self.assertIn("always() &&", report_workflow)
        self.assertIn('cron: "*/10 * * * *"', refresh_workflow)
        self.assertIn("--refresh-only", refresh_workflow)

    def test_backlog_intake_accepts_one_or_two_tasks(self):
        parsed = backlog_tasks(report_for([one_task(), one_task("second-fresh-task")]))
        self.assertEqual(len(parsed), 2)

    def test_backlog_task_body_has_request_marker_and_no_fake_parent(self):
        task = backlog_tasks(report_for([one_task()]))[0]
        body = make_backlog_issue_body(
            task,
            "00000000-0000-4000-8000-000000000001",
            "00000000-0000-4000-8000-000000000002",
        )
        self.assertIn("MVE_NO_TASK_REQUEST_ID", body)
        self.assertIn("MVE_TASK_KEY", body)
        self.assertNotIn("Parent issue:", body)
        self.assertIn("Queue replenishment context", body)


if __name__ == "__main__":
    unittest.main()
