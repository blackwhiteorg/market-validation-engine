"""Contract and MARKET-regression tests for BUILDER agent tasks (#262).

These tests are offline. They encode the minimal BUILDER issue contract from
docs/builder-agent-pipeline-audit.md and check existing publisher/apply logic
without modifying Gateway, Skill, Workflow or Allowlist files.
"""

import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import apply_agent_change as apply
import publish_agent_report as report_publisher
import publish_agent_tasks as publisher

RULES = json.loads((ROOT / ".github" / "agent-apply-allowlist.json").read_text(encoding="utf-8"))
LIMITS = {
    "max_patch_bytes": int(RULES.get("max_patch_bytes", 24576)),
    "max_files": int(RULES.get("max_files", 8)),
    "max_added_bytes": int(RULES.get("max_added_bytes", 16384)),
}
BUILDER_PREFIX = "[AGENT-TASK] [BUILDER] "
INACTIVE_LABELS = {
    "status:claimed", "status:in-progress", "status:done", "status:blocked",
    "status:cancelled", "status:review", "status:waiting",
}


def builder_issue_errors(title, body, labels=()):
    """Executable checks for the BUILDER issue contract (no runtime change)."""
    errors = []
    if not title.startswith(BUILDER_PREFIX):
        errors.append("title_prefix")
    if not re.search(r"(?m)^## Agent role\s*$", body):
        errors.append("agent_role")
    if not re.search(r"(?m)^builder-[a-z0-9-]+\s*$", body):
        errors.append("builder_role_value")
    if "Project type: BUILDER" not in body:
        errors.append("project_type")
    if not re.search(r"(?m)^Priority: P[0-3]\s*$", body):
        errors.append("priority")
    if not re.search(r"<!-- MVE_TASK_KEY: [a-z0-9-]{3,63} -->", body):
        errors.append("task_key")
    if any(str(label).lower() in INACTIVE_LABELS for label in labels):
        errors.append("inactive_status_label")
    return errors


def valid_builder_body():
    return (
        "## Agent role\nbuilder-security-test-engineer\n\n"
        "## Outcome stage\ninfrastructure\n\n"
        "Priority: P1\n\n"
        "## Objective\nProject type: BUILDER. Write negative tests for site isolation.\n\n"
        "## Scope\n- Cross-site access checks\n\n"
        "<!-- MVE_TASK_KEY: builder-security-negative-tests -->\n"
    )


def child_task(key="builder-security-negative-tests", **overrides):
    task = {
        "task_key": key,
        "depends_on": ["builder-security-threat-model"],
        "role": "builder-security-test-engineer",
        "title": "[BUILDER] Phase 1: negative cross-tenant and preview tests",
        "objective": "Project type: BUILDER. Build runnable negative tests using synthetic data.",
        "outcome_stage": "infrastructure",
        "priority": "P1",
        "priority_evidence": "Cross-tenant isolation is an MVP acceptance gate for the first customer.",
        "revenue_link": "Proof of tenant isolation removes the trust blocker for the first paid pilot.",
        "scope": ["Design cross-site negative tests with synthetic fixtures."],
        "deliverables": ["Offline test file covering tenant isolation and preview tokens."],
        "acceptance_criteria": ["A user of site A receives 403/404 for site B resources."],
        "constraints": ["Never run tests against live data without owner approval."],
        "depends_on": [],
    }
    task.update(overrides)
    return task


def market_task(**overrides):
    task = {
        "task_key": "market-evidence-check",
        "role": "market-researcher",
        "title": "Collect direct customer evidence for the selected offer",
        "objective": "Document first-hand customer problem evidence with direct source links.",
        "outcome_stage": "evidence",
        "priority": "P2",
        "revenue_link": "Direct evidence identifies a buyer and validates demand before building.",
        "scope": ["Collect public first-hand customer discussions."],
        "deliverables": ["Evidence report with direct links."],
        "acceptance_criteria": ["At least three independent sources are documented."],
        "constraints": ["Do not invent demand or willingness to pay."],
        "depends_on": [],
    }
    task.update(overrides)
    return task


def tasks_report(tasks):
    return (
        "TASK: #228\nSTATUS: completed\n"
        "<!-- AGENT_TASKS_START -->\n"
        + json.dumps({"schema_version": 3, "tasks": tasks})
        + "\n<!-- AGENT_TASKS_END -->\n"
    )


def diff_for(path):
    return (
        f"diff --git a/{path} b/{path}\n"
        "new file mode 100644\n"
        "--- /dev/null\n"
        f"+++ b/{path}\n"
        "@@ -0,0 +1,2 @@\n"
        "+line one\n"
        "+line two\n"
    )


class BuilderIssueContractTests(unittest.TestCase):
    def test_valid_builder_issue_passes_contract(self):
        self.assertEqual(
            builder_issue_errors(BUILDER_PREFIX + "Phase 1: negative tests", valid_builder_body()),
            [],
        )

    def test_missing_builder_prefix_or_project_type_is_rejected(self):
        self.assertIn(
            "title_prefix",
            builder_issue_errors("[AGENT-TASK] Phase 1: negative tests", valid_builder_body()),
        )
        body = valid_builder_body().replace("Project type: BUILDER", "Project type: MARKET")
        self.assertIn("project_type", builder_issue_errors(BUILDER_PREFIX + "Phase 1", body))

    def test_missing_role_or_task_key_is_rejected(self):
        body = valid_builder_body().replace("## Agent role", "## Role")
        self.assertIn("agent_role", builder_issue_errors(BUILDER_PREFIX + "Phase 1", body))
        body = valid_builder_body().replace("<!-- MVE_TASK_KEY: builder-security-negative-tests -->", "")
        self.assertIn("task_key", builder_issue_errors(BUILDER_PREFIX + "Phase 1", body))

    def test_inactive_status_label_is_rejected(self):
        self.assertIn(
            "inactive_status_label",
            builder_issue_errors(
                BUILDER_PREFIX + "Phase 1", valid_builder_body(), labels=["status:waiting"]
            ),
        )


class AgentTasksContractTests(unittest.TestCase):
    def test_builder_child_task_is_valid(self):
        parsed = publisher.parse_agent_tasks(tasks_report([child_task()]))
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0]["role"], "builder-security-test-engineer")
        self.assertTrue(parsed[0]["title"].startswith("[BUILDER] "))
        self.assertIn("Project type: BUILDER", parsed[0]["objective"])

    def test_more_than_two_builder_tasks_are_rejected(self):
        tasks = [child_task(key=f"builder-negative-task-{i}") for i in range(3)]
        with self.assertRaises(publisher.ValidationError):
            publisher.parse_agent_tasks(tasks_report(tasks))

    def test_market_task_regression_has_no_builder_requirement(self):
        parsed = publisher.parse_agent_tasks(tasks_report([market_task()]))
        self.assertEqual(parsed[0]["role"], "market-researcher")
        self.assertEqual(parsed[0]["outcome_stage"], "evidence")
        self.assertNotIn("[BUILDER]", parsed[0]["title"])

    def test_two_agent_tasks_blocks_are_rejected(self):
        report = tasks_report([child_task()]) + tasks_report([market_task()])
        with self.assertRaises(publisher.ValidationError):
            publisher.parse_agent_tasks(report)

    def test_builder_dependency_only_satisfied_by_closed_done_issue(self):
        waiting = {"state": "open", "labels": [{"name": "status:in-progress"}]}
        done = {"state": "closed", "labels": [{"name": "status:done"}]}
        self.assertFalse(
            publisher.dependencies_satisfied(["builder-platform-cost-evaluation"], {"builder-platform-cost-evaluation": waiting})
        )
        self.assertTrue(
            publisher.dependencies_satisfied(["builder-platform-cost-evaluation"], {"builder-platform-cost-evaluation": done})
        )

    def test_report_status_forms(self):
        self.assertEqual(report_publisher.status_of("STATUS: completed\n"), "completed")
        self.assertEqual(report_publisher.status_of("STATUS: blocked\n"), "blocked")
        self.assertEqual(report_publisher.status_of("STATUS: completed!\n"), "partial")


class AllowlistAndPatchRegressionTests(unittest.TestCase):
    def test_builder_product_code_is_denied_until_allowlist_changes(self):
        self.assertEqual(apply.classify(["website-builder/api.ts"], RULES), "denied")
        self.assertEqual(
            apply.classify(["docs/security-threat-model.md", "website-builder/api.ts"], RULES),
            "denied",
        )

    def test_protected_agent_paths_are_denied(self):
        for path in (
            "skills/agent-entrypoint/EXECUTION.md",
            ".github/workflows/agent-report.yml",
            "supabase/functions/agent-gateway/index.ts",
            "supabase/migrations/20261215000000_x.sql",
        ):
            self.assertEqual(apply.classify([path], RULES), "denied", path)

    def test_tests_are_review_not_auto_merge(self):
        self.assertEqual(apply.classify(["tests/test_builder_contract.py"], RULES), "review")
        self.assertEqual(
            apply.classify(["docs/builder-contract-test-plan.md", "tests/test_builder_contract.py"], RULES),
            "review",
        )

    def test_docs_only_builder_change_is_auto(self):
        self.assertEqual(apply.classify(["docs/security-threat-model.md"], RULES), "auto")

    def test_patch_for_website_builder_is_parsed_then_denied(self):
        paths = apply.parse_patch(diff_for("website-builder/api.ts"), LIMITS)
        self.assertEqual(paths, ["website-builder/api.ts"])
        self.assertEqual(apply.classify(paths, RULES), "denied")

    def test_oversize_and_rename_patches_are_rejected(self):
        big = diff_for("docs/safe.md").replace("+line one", "+" + "x" * 40000)
        with self.assertRaises(SystemExit):
            apply.parse_patch(big, LIMITS)
        with self.assertRaises(SystemExit):
            apply.parse_patch(
                "diff --git a/docs/a.md b/docs/b.md\n--- a/docs/a.md\n+++ b/docs/b.md\n",
                LIMITS,
            )


if __name__ == "__main__":
    unittest.main()
