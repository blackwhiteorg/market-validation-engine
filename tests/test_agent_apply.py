import json
import sys
import unittest
from unittest.mock import patch
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import apply_agent_change as apply  # noqa: E402


RULES = json.loads((ROOT / ".github" / "agent-apply-allowlist.json").read_text(encoding="utf-8"))


def diff_for(path, added="+line"):
    return (
        "diff --git a/" + path + " b/" + path + "\n"
        "--- a/" + path + "\n"
        "+++ b/" + path + "\n"
        "@@ -1,1 +1,2 @@\n unchanged\n" + added + "\n"
    )


class ApplyPathTests(unittest.TestCase):
    def limits(self):
        return {
            "max_patch_bytes": RULES["max_patch_bytes"],
            "max_files": RULES["max_files"],
            "max_added_bytes": RULES["max_added_bytes"],
        }

    def test_allowlist_keeps_the_gate_out_of_reach(self):
        for path in (
            ".github/workflows/agent-report.yml",
            "scripts/publish_agent_report.py",
            "scripts/publish_agent_tasks.py",
            "scripts/apply_agent_change.py",
            "skills/agent-entrypoint/SKILL.md",
            "supabase/functions/agent-gateway/index.ts",
            "supabase/migrations/20261209_x.sql",
        ):
            self.assertEqual(apply.classify([path], RULES), "denied", path)

    def test_content_paths_are_automatic(self):
        self.assertEqual(
            apply.classify(["docs/revenue-path.md", "docs/agent-apply-path.md"], RULES),
            "auto",
        )

    def test_product_code_paths_are_automatically_merged_after_tests(self):
        self.assertEqual(
            apply.classify(["supabase/functions/lead-capture/index.ts"], RULES), "auto"
        )
        self.assertEqual(apply.classify(["templates/experiment/index.html"], RULES), "auto")
        self.assertEqual(apply.classify(["experiments/demand-check-pilot-v1/index.html"], RULES), "auto")

    def test_tests_are_auto_merged_only_after_the_apply_test_gate(self):
        self.assertEqual(apply.classify(["tests/test_agent_apply.py"], RULES), "auto")

    def test_mixed_change_takes_the_strictest_tier(self):
        self.assertEqual(
            apply.classify(
                ["docs/a.md", "supabase/functions/lead-capture/index.ts"], RULES
            ),
            "auto",
        )
        self.assertEqual(
            apply.classify(["docs/a.md", "scripts/publish_agent_tasks.py"], RULES), "denied"
        )

    def test_parse_accepts_a_small_allowlisted_patch(self):
        paths = apply.parse_patch(diff_for("docs/a.md"), self.limits())
        self.assertEqual(paths, ["docs/a.md"])

    def test_oversize_patch_is_rejected(self):
        big = diff_for("docs/a.md", "+" + "x" * 50000)
        with self.assertRaises(SystemExit):
            apply.parse_patch(big, self.limits())

    def test_rename_and_traversal_are_rejected(self):
        with self.assertRaises(SystemExit):
            apply.parse_patch(
                "diff --git a/docs/a.md b/docs/b.md\n--- a/docs/a.md\n+++ b/docs/b.md\n",
                self.limits(),
            )
        with self.assertRaises(SystemExit):
            apply.parse_patch(diff_for("../outside.md"), self.limits())

    def test_parent_issue_status_preserves_partial_and_blocked_reports(self):
        self.assertEqual(apply.applied_parent_status("completed"), ("status:done", "closed"))
        self.assertEqual(apply.applied_parent_status("partial"), ("status:unverified", "closed"))
        self.assertEqual(apply.applied_parent_status("blocked"), ("status:unverified", "closed"))

    def test_parent_issue_is_finalized_after_apply_review_decision(self):
        source = (ROOT / "scripts" / "apply_agent_change.py").read_text(encoding="utf-8")
        self.assertIn("applied_parent_status(report_status)", source)
        self.assertNotIn("apply:needs-owner", source)
        self.assertIn("recover_apply_failure", source)
        self.assertIn('set_parent_issue_status(issue_number, "status:ready", "open")', source)

    def test_new_patch_files_are_cleaned_before_the_second_apply(self):
        with patch.object(apply, "run") as mocked_run:
            apply.clean_untracked_patch_paths(["tests/new_test.py"])
        mocked_run.assert_called_once_with(
            "git", "clean", "-fd", "--", ":(literal)tests/new_test.py"
        )

    def test_report_without_block_means_no_change(self):
        self.assertEqual(apply.extract_change("STATUS: completed\n"), ("", ""))

    def test_two_blocks_are_rejected(self):
        report = (
            apply.START + "\n" + diff_for("docs/a.md") + "\n" + apply.END + "\n"
            + apply.START + "\n" + diff_for("docs/b.md") + "\n" + apply.END + "\n"
        )
        with self.assertRaises(SystemExit):
            apply.extract_change(report)


if __name__ == "__main__":
    unittest.main()
