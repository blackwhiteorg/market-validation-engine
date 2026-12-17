import json
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import publish_agent_tasks as publisher
from publish_agent_tasks import (
    ValidationError, dependencies_satisfied, issue_dependencies, issue_is_done, task_issues_by_key,
    classify_dependencies, heal_stale_status_labels, make_issue_body, parse_agent_tasks,
    resolve_dependencies, should_publish_followups, status_of, validate_report_handoff,
)


def report_for(tasks, status="completed", schema_version=3):
    return (
        "TASK: #19\n"
        f"STATUS: {status}\n"
        "<!-- AGENT_TASKS_START -->\n"
        + json.dumps({"schema_version": schema_version, "tasks": tasks})
        + "\n<!-- AGENT_TASKS_END -->\n"
    )


def one_task(key="research-customer-problem", **overrides):
    task = {
        "task_key": key,
        "role": "market-researcher",
        "title": "Validate the selected customer problem",
        "objective": "Collect direct evidence that this customer group has this recurring problem.",
        "outcome_stage": "evidence",
        "priority": "P2",
        "revenue_link": "This proves a costly customer problem and identifies a buyer for a testable offer.",
        "scope": ["Find public first-hand discussions from the target customer group."],
        "deliverables": ["A concise evidence report with source links."],
        "acceptance_criteria": ["At least three independent first-hand sources are documented."],
        "constraints": ["Do not invent demand or willingness to pay."],
        "depends_on": [],
    }
    task.update(overrides)
    return task


class AgentTaskTests(unittest.TestCase):
    def test_one_agent_authored_task(self):
        tasks = parse_agent_tasks(report_for([one_task()]))
        self.assertEqual(len(tasks), 1)
        self.assertEqual(tasks[0]["task_key"], "research-customer-problem")
        self.assertEqual(tasks[0]["outcome_stage"], "evidence")
        self.assertEqual(tasks[0]["priority"], "P2")
        self.assertEqual(tasks[0]["depends_on"], [])

    def test_agent_can_create_at_most_two_followup_tasks(self):
        tasks = [one_task(key=f"valid-followup-task-{i}") for i in range(2)]
        parsed = parse_agent_tasks(report_for(tasks))
        self.assertEqual(len(parsed), 2)

    def test_more_than_two_followup_tasks_are_rejected(self):
        tasks = [one_task(key=f"valid-followup-task-{i}") for i in range(3)]
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for(tasks))

    def test_empty_list_is_valid_when_no_followup_is_needed(self):
        self.assertEqual(parse_agent_tasks(report_for([])), [])

    def test_completed_report_may_have_no_followup(self):
        self.assertEqual(validate_report_handoff(report_for([], status="completed")), [])

    def test_partial_report_requires_followup_task(self):
        with self.assertRaisesRegex(ValidationError, "must publish at least one"):
            validate_report_handoff(report_for([], status="partial"))

    def test_blocked_report_requires_followup_task(self):
        with self.assertRaisesRegex(ValidationError, "must publish at least one"):
            validate_report_handoff(report_for([], status="blocked"))

    def test_partial_report_with_followup_is_valid(self):
        tasks = validate_report_handoff(report_for([one_task()], status="partial"))
        self.assertEqual(len(tasks), 1)

    def test_missing_status_is_rejected(self):
        report = report_for([], status="completed").replace("STATUS: completed\n", "")
        with self.assertRaisesRegex(ValidationError, "explicit STATUS"):
            validate_report_handoff(report)

    def test_missing_block_is_rejected(self):
        with self.assertRaises(ValidationError):
            parse_agent_tasks("STATUS: completed\nNo task list.")

    def test_duplicate_task_keys_are_rejected(self):
        task = one_task()
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([task, dict(task)]))

    def test_role_must_be_machine_readable(self):
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task(role="Researcher / analyst")]))

    def test_invalid_outcome_stage_is_rejected(self):
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task(outcome_stage="busywork")]))

    def test_revenue_link_is_required(self):
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task(revenue_link="too short")]))

    def test_invalid_priority_is_rejected(self):
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task(priority="P4")]))

    def test_p0_requires_direct_evidence_and_transaction_stage(self):
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task(priority="P0")]))
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task(
                priority="P0",
                priority_evidence="https://buyer.example/job/123",
            )]))
        parsed = parse_agent_tasks(report_for([one_task(
            outcome_stage="pilot",
            priority="P0",
            priority_evidence="https://buyer.example/job/123",
        )]))
        self.assertEqual(parsed[0]["priority"], "P0")
        self.assertEqual(parsed[0]["priority_evidence"], "https://buyer.example/job/123")

    def test_task_can_depend_on_a_previously_created_task_key(self):
        tasks = parse_agent_tasks(report_for([one_task(depends_on=["prior-task-key"])]))
        self.assertEqual(tasks[0]["depends_on"], ["prior-task-key"])

    def test_duplicate_or_invalid_prerequisites_are_rejected(self):
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task(depends_on=["prior-task-key", "prior-task-key"])]))
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task(depends_on=["NOT VALID"])]))

    def test_task_cannot_depend_on_itself(self):
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task(depends_on=["research-customer-problem"])]))

    def test_prerequisite_is_only_satisfied_by_closed_status_done_issue(self):
        completed = {"state": "closed", "labels": [{"name": "status:done"}]}
        open_done_label = {"state": "open", "labels": [{"name": "status:done"}]}
        unverified = {"state": "closed", "labels": [{"name": "status:unverified"}]}
        self.assertTrue(issue_is_done(completed))
        self.assertFalse(issue_is_done(open_done_label))
        self.assertFalse(issue_is_done(unverified))
        self.assertTrue(dependencies_satisfied(["prior-task"], {"prior-task": completed}))
        self.assertFalse(dependencies_satisfied(["prior-task"], {"prior-task": open_done_label}))
        self.assertFalse(dependencies_satisfied(["missing-task"], {}))

    def test_completed_retry_wins_over_unverified_original_for_same_task_key(self):
        original = {"number": 143, "state": "closed", "body": "<!-- MVE_TASK_KEY: browser-test-demand-check-page -->", "labels": [{"name": "status:unverified"}]}
        retry = {"number": 156, "state": "closed", "body": "## Original task\\n<!-- MVE_TASK_KEY: browser-test-demand-check-page -->", "labels": [{"name": "status:done"}]}
        mapped = task_issues_by_key([retry, original])
        self.assertEqual(mapped["browser-test-demand-check-page"]["number"], 156)
        self.assertTrue(dependencies_satisfied(["browser-test-demand-check-page"], mapped))

    def test_dependency_marker_is_readable_for_unblocking(self):
        issue = {"body": "<!-- MVE_DEPENDS_ON: first-step,second-step -->"}
        self.assertEqual(issue_dependencies(issue), ["first-step", "second-step"])
        self.assertEqual(issue_dependencies({"body": "<!-- MVE_DEPENDS_ON: -->"}), [])

    def test_legacy_timebox_is_ignored_and_not_published(self):
        legacy_task = one_task(timebox_minutes=9999)
        parsed = parse_agent_tasks(report_for([legacy_task]))
        self.assertNotIn("timebox_minutes", parsed[0])
        body = make_issue_body(parsed[0], parent=18, agent_uid="00000000-0000-4000-8000-000000000001")
        self.assertNotIn("Timebox:", body)
        self.assertNotIn("timebox_minutes", body)
        self.assertIn("Priority: P2", body)

    def test_old_schema_is_rejected(self):
        with self.assertRaises(ValidationError):
            parse_agent_tasks(report_for([one_task()], schema_version=2))

    def test_status_accepts_bold_value_with_parenthetical_explanation(self):
        report = "STATUS: **completed** (patch prepared; PR application handled by workflow)"
        self.assertEqual(status_of(report), "completed")
        self.assertTrue(should_publish_followups(report))

    def test_status_accepts_em_dash_explanation(self):
        self.assertEqual(status_of("STATUS: partial — browser unavailable"), "partial")

    def test_invalid_status_falls_back_to_partial(self):
        self.assertEqual(status_of("STATUS: completed!"), "partial")

    def test_apply_bearing_completed_report_waits_for_patch_job_before_done(self):
        source = (Path(__file__).resolve().parents[1] / "scripts" / "publish_agent_report.py").read_text(
            encoding="utf-8"
        )
        self.assertIn("awaiting_apply = has_apply_patch", source)
        self.assertIn('"status:in-progress" if awaiting_apply', source)

    def test_report_publisher_does_not_create_automatic_retries(self):
        source = (Path(__file__).resolve().parents[1] / "scripts" / "publish_agent_report.py").read_text(
            encoding="utf-8"
        )
        self.assertIn("awaiting_apply = has_apply_patch", source)
        self.assertNotIn("retry_issue = github_api", source)
        self.assertNotIn("retry_issue_url", source)
        self.assertNotIn("Retry attempt", source)

    def test_waiting_tasks_refresh_even_when_report_has_no_valid_handoff(self):
        with patch.object(publisher, "all_issues", return_value=[]) as all_issues_mock, patch.object(publisher, "activate_ready_waiting_tasks", return_value=[158]) as activate_mock:
            self.assertEqual(publisher.refresh_waiting_tasks(), [158])
        all_issues_mock.assert_called_once_with()
        activate_mock.assert_called_once_with([])

    def test_missing_and_closed_unfinished_dependencies_are_dropped_not_fatal(self):
        tasks = [{
            "task_key": "new-task",
            "depends_on": ["missing-key", "old-unverified", "open-task"],
        }]
        by_key = {
            "old-unverified": {"state": "closed", "labels": [{"name": "status:unverified"}]},
            "open-task": {"state": "open", "labels": [{"name": "status:ready"}]},
        }
        resolved, ignored = resolve_dependencies(tasks, by_key)
        self.assertEqual(resolved[0]["depends_on"], ["open-task"])
        self.assertEqual(ignored, {"new-task": ["missing-key", "old-unverified"]})

    def test_classify_dependencies_ignores_unusable_and_keeps_pending(self):
        by_key = {
            "done-task": {"state": "closed", "labels": [{"name": "status:done"}]},
            "unverified-task": {"state": "closed", "labels": [{"name": "status:unverified"}]},
            "open-task": {"state": "open", "labels": [{"name": "status:ready"}]},
        }
        satisfied, pending, ignored = classify_dependencies(
            ["done-task", "unverified-task", "open-task", "missing-task"], by_key
        )
        self.assertEqual(satisfied, ["done-task"])
        self.assertEqual(pending, ["open-task"])
        self.assertEqual(ignored, ["unverified-task", "missing-task"])

    def test_waiting_issue_with_missing_or_closed_unfinished_dependency_is_released(self):
        waiting = {
            "number": 341,
            "state": "open",
            "body": "<!-- MVE_DEPENDS_ON: missing-task,unverified-task -->",
            "labels": [{"name": "status:waiting"}],
        }
        unverified = {
            "number": 339,
            "state": "closed",
            "body": "<!-- MVE_TASK_KEY: unverified-task -->",
            "labels": [{"name": "status:unverified"}],
        }
        with patch.object(publisher, "ensure_ready_label") as ensure_ready, \
             patch.object(publisher, "github_api") as api:
            activated = publisher.activate_ready_waiting_tasks([waiting, unverified])
        self.assertEqual(activated, [341])
        ensure_ready.assert_called_once_with()
        api.assert_called_once_with(
            "PATCH",
            "/repos/" + publisher.REPO + "/issues/341",
            {"labels": ["status:ready"]},
        )

    def test_stale_status_labels_are_requeued_but_fresh_ones_are_kept(self):
        now = datetime(2026, 12, 17, 12, 0, tzinfo=timezone.utc)
        stale_in_progress = {
            "number": 501,
            "state": "open",
            "title": "[AGENT-TASK] Stuck apply",
            "updated_at": (now - timedelta(minutes=45)).isoformat().replace("+00:00", "Z"),
            "labels": [{"name": "status:in-progress"}],
        }
        stale_claimed = {
            "number": 502,
            "state": "open",
            "title": "[AGENT-TASK] Stuck claim",
            "updated_at": (now - timedelta(hours=4)).isoformat().replace("+00:00", "Z"),
            "labels": [{"name": "status:claimed"}],
        }
        fresh_in_progress = {
            "number": 503,
            "state": "open",
            "title": "[AGENT-TASK] Active apply",
            "updated_at": (now - timedelta(minutes=5)).isoformat().replace("+00:00", "Z"),
            "labels": [{"name": "status:in-progress"}],
        }
        with patch.object(publisher, "ensure_ready_label") as ensure_ready, \
             patch.object(publisher, "github_api") as api:
            healed = heal_stale_status_labels(
                [stale_in_progress, stale_claimed, fresh_in_progress], now=now
            )
        self.assertEqual(healed, [501, 502])
        self.assertEqual(ensure_ready.call_count, 2)
        self.assertEqual(api.call_count, 2)

    def test_completed_prerequisite_releases_waiting_issue_with_ready_label(self):
        waiting = {
            "number": 340,
            "state": "open",
            "body": "<!-- MVE_DEPENDS_ON: prerequisite-step -->",
            "labels": [{"name": "status:waiting"}],
        }
        completed = {
            "number": 339,
            "state": "closed",
            "body": "<!-- MVE_TASK_KEY: prerequisite-step -->",
            "labels": [{"name": "status:done"}],
        }
        with patch.object(publisher, "ensure_ready_label") as ensure_ready, \
             patch.object(publisher, "github_api") as api:
            activated = publisher.activate_ready_waiting_tasks([waiting, completed])
        self.assertEqual(activated, [340])
        ensure_ready.assert_called_once_with()
        api.assert_called_once_with(
            "PATCH",
            "/repos/" + publisher.REPO + "/issues/340",
            {"labels": ["status:ready"]},
        )

    def test_refresh_only_mode_does_not_require_repository_dispatch_event(self):
        with patch.object(publisher, "refresh_waiting_tasks", return_value=[340]) as refresh, \
             patch.object(sys, "argv", ["publish_agent_tasks.py", "--refresh-only"]):
            self.assertEqual(publisher.main(), 0)
        refresh.assert_called_once_with()

    def test_followups_are_published_for_completed_reports(self):
        self.assertTrue(should_publish_followups("STATUS: completed"))

    def test_followups_are_published_for_partial_reports(self):
        self.assertTrue(should_publish_followups("STATUS: partial"))

    def test_followups_are_published_for_blocked_reports(self):
        self.assertTrue(should_publish_followups("STATUS: blocked"))

    def test_followups_are_not_published_without_an_explicit_valid_status(self):
        self.assertFalse(should_publish_followups("STATUS: completed!"))


if __name__ == "__main__":
    unittest.main()
