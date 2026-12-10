import json
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from advance_pipeline import ValidationError, parse_handoff, status_of


def report_for(payload, status="completed"):
    return (
        "TASK: #19\n"
        f"STATUS: {status}\n"
        "<!-- MVE_AUTOMATION_START -->\n"
        + json.dumps(payload)
        + "\n<!-- MVE_AUTOMATION_END -->\n"
    )


def one_task(**overrides):
    task = {
        "task_key": "experiment-alpha-page",
        "role": "landing-page-factory-builder",
        "stage": "landing_page",
        "title": "Build the first experiment landing page",
        "objective": "Create a usable, truthful landing page for the selected experiment.",
        "scope": ["Use the approved experiment brief from the parent report."],
        "deliverables": ["A working mobile-first static page."],
        "acceptance_criteria": ["The page renders and the CTA produces a tracked action."],
        "constraints": ["Do not claim the product is already available."],
    }
    task.update(overrides)
    return task


class HandoffValidationTests(unittest.TestCase):
    def test_completed_continue_with_one_task(self):
        payload = {
            "schema_version": 1,
            "decision": "continue",
            "reason": "The evidence supports building a low-cost experiment next.",
            "next_tasks": [one_task()],
        }
        parsed = parse_handoff(report_for(payload))
        self.assertEqual(parsed["decision"], "continue")
        self.assertEqual(parsed["tasks"][0]["task_key"], "experiment-alpha-page")

    def test_stop_requires_empty_tasks(self):
        payload = {
            "schema_version": 1,
            "decision": "stop",
            "reason": "The evidence does not justify spending more effort on this path.",
            "next_tasks": [],
        }
        self.assertEqual(parse_handoff(report_for(payload))["tasks"], [])

    def test_wait_for_data_requires_future_utc_date(self):
        due = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
        payload = {
            "schema_version": 1,
            "decision": "wait_for_data",
            "reason": "Traffic needs time to accumulate before the next decision.",
            "next_tasks": [one_task(available_after=due)],
        }
        self.assertIsNotNone(parse_handoff(report_for(payload))["tasks"][0]["available_after"])

    def test_invalid_missing_block_rejected(self):
        with self.assertRaises(ValidationError):
            parse_handoff("STATUS: completed\nNo handoff block")

    def test_duplicate_keys_rejected(self):
        task = one_task()
        payload = {
            "schema_version": 1,
            "decision": "continue",
            "reason": "The same work must not be queued twice.",
            "next_tasks": [task, dict(task)],
        }
        with self.assertRaises(ValidationError):
            parse_handoff(report_for(payload))

    def test_too_many_tasks_rejected(self):
        payload = {
            "schema_version": 1,
            "decision": "continue",
            "reason": "This exceeds the bounded task fan-out.",
            "next_tasks": [one_task(task_key=f"experiment-alpha-{i}") for i in range(4)],
        }
        with self.assertRaises(ValidationError):
            parse_handoff(report_for(payload))

    def test_unrecognized_status_falls_back_to_partial(self):
        self.assertEqual(status_of("STATUS: completed!"), "partial")


if __name__ == "__main__":
    unittest.main()
