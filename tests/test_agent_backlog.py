import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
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
    def test_empty_queue_requires_at_least_one_useful_task(self):
        with self.assertRaisesRegex(ValidationError, "at least one useful task"):
            backlog_tasks(report_for([]))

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
