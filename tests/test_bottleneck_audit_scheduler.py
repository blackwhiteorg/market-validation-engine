import unittest
from datetime import datetime, timezone

from scripts.schedule_bottleneck_audit import (
    AUDIT_MARKER,
    audit_bucket,
    build_issue_body,
    is_audit_issue,
    should_enqueue,
)


class BottleneckAuditSchedulerTests(unittest.TestCase):
    def test_audit_bucket_rounds_down_to_half_hour(self):
        value = datetime(2026, 12, 16, 14, 29, 59, tzinfo=timezone.utc)
        self.assertEqual(audit_bucket(value), "20261216-1400")

        value = datetime(2026, 12, 16, 14, 58, 12, tzinfo=timezone.utc)
        self.assertEqual(audit_bucket(value), "20261216-1430")

    def test_audit_bucket_requires_timezone(self):
        with self.assertRaises(ValueError):
            audit_bucket(datetime(2026, 12, 16, 14, 30))

    def test_detects_only_agent_audit_issues(self):
        self.assertTrue(is_audit_issue({
            "state": "open",
            "body": f"{AUDIT_MARKER}\nbody",
        }))
        self.assertFalse(is_audit_issue({
            "state": "open",
            "pull_request": {},
            "body": f"{AUDIT_MARKER}\nbody",
        }))
        self.assertFalse(is_audit_issue({
            "state": "open",
            "body": "ordinary issue",
        }))

    def test_open_audit_prevents_duplicate_creation(self):
        issues = [{
            "number": 123,
            "state": "open",
            "body": f"{AUDIT_MARKER}\n<!-- MVE_BOTTLENECK_AUDIT_BUCKET: 20261216-1400 -->",
        }]
        self.assertFalse(should_enqueue(issues, "20261216-1430"))

    def test_same_bucket_is_not_created_twice_after_close(self):
        issues = [{
            "number": 123,
            "state": "closed",
            "body": f"{AUDIT_MARKER}\n<!-- MVE_BOTTLENECK_AUDIT_BUCKET: 20261216-1400 -->",
        }]
        self.assertFalse(should_enqueue(issues, "20261216-1400"))
        self.assertTrue(should_enqueue(issues, "20261216-1430"))

    def test_build_issue_body_contains_gateway_contract(self):
        body = build_issue_body("20261216-1430")
        self.assertIn("## Agent role\nautonomous-bottleneck-auditor", body)
        self.assertIn("## Outcome stage\ninfrastructure", body)
        self.assertIn("Priority: P1", body)
        self.assertIn("<!-- MVE_TASK_KEY: bottleneck-audit-20261216-1430 -->", body)


if __name__ == "__main__":
    unittest.main()
