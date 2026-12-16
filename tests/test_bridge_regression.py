import json
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import publish_agent_backlog as backlog  # noqa: E402
import publish_agent_tasks as tasks  # noqa: E402

OPEN = "<!-- AGENT_" + "TASKS_START -->"
CLOSE = "<!-- AGENT_" + "TASKS_END -->"


def task_item(key="builder-regression-followup", **overrides):
    item = {
        "task_key": key,
        "depends_on": [],
        "role": "builder-fixer",
        "title": "پیگیری اصلاح ناقص گزارش",
        "objective": "رفع بخش باقی‌مانده گزارش ناقص با آزمون و شواهد قابل بررسی.",
        "outcome_stage": "infrastructure",
        "priority": "P2",
        "priority_evidence": "",
        "revenue_link": "رفع نقص باقی‌مانده مسیر تحویل سایت به مشتری را باز می‌کند.",
        "scope": ["بررسی خروجی و اصلاح بخش ناقص"],
        "deliverables": ["گزارش اصلاح با شاهد آزمون"],
        "acceptance_criteria": ["آزمون مربوطه در main پاس شود"],
        "constraints": ["تغییر Secret و DNS ممنوع است"],
    }
    item.update(overrides)
    return item


def report(status="completed", items=None, extra="TASK: #1\nAGENT_UID: 00000000-0000-4000-8000-000000000000\n"):
    return extra + f"STATUS: {status}\n" + OPEN + "\n" + json.dumps({"schema_version": 3, "tasks": items or []}) + f"\n" + CLOSE + "\n"


class BridgeHandoffRegressionTests(unittest.TestCase):
    def test_status_parsing_and_partial_blocked_without_followup_are_rejected(self):
        for status in ("completed", "partial", "blocked"):
            self.assertEqual(tasks.status_of(report(status)), status)
        self.assertEqual(tasks.status_of(report("completed").replace("STATUS: completed", "STATUS: unknown")), "partial")
        for bad in ("partial", "blocked"):
            with self.assertRaisesRegex(tasks.ValidationError, "must publish at least one"):
                tasks.validate_report_handoff(report(bad, []))
            self.assertEqual(len(tasks.validate_report_handoff(report(bad, [task_item()]))), 1)

    def test_completed_report_accepts_empty_and_partial_does_not_trigger_implicit_tasks(self):
        self.assertEqual(tasks.validate_report_handoff(report("completed", [])), [])
        # Only explicit tasks inside AGENT_TASKS are returned; no synthetic follow-up is created.
        self.assertEqual(tasks.parse_agent_tasks(report("partial", [])), [])
        self.assertEqual(tasks.validate_report_handoff(report("completed", [task_item()]))[0]["task_key"], "builder-regression-followup")

    def test_followup_limits_duplicates_and_depends_on_are_validated(self):
        self.assertEqual(len(tasks.validate_report_handoff(report("partial", [task_item("key-one"), task_item("key-two")]))), 2)
        with self.assertRaises(tasks.ValidationError):
            tasks.parse_agent_tasks(report("partial", [task_item("key-one"), task_item("key-two"), task_item("key-three")]))
        with self.assertRaises(tasks.ValidationError):
            tasks.parse_agent_tasks(report("partial", [task_item("dup-key"), task_item("dup-key")]))
        with self.assertRaises(tasks.ValidationError):
            tasks.parse_agent_tasks(report("partial", [task_item("self-key", depends_on=["self-key"])]))

    def test_builder_and_market_tasks_both_use_the_shared_block(self):
        market = task_item("market-followup-1", role="market-researcher", outcome_stage="evidence", title="تکمیل شواهد مشتری هدف", objective="جمع‌آوری شواهد مستقیم برای مسئله تکرارشونده مشتری هدف.", revenue_link="این کار شواهد مستقیم مسئله و خریدار را برای پیشنهاد آزمایشی فراهم می‌کند.")
        builder = task_item("builder-followup-1", outcome_stage="infrastructure")
        parsed = tasks.parse_agent_tasks(report("completed", [market, builder]))
        self.assertEqual([p["task_key"] for p in parsed], ["market-followup-1", "builder-followup-1"])
        self.assertEqual([p["role"] for p in parsed], ["market-researcher", "builder-fixer"])
        self.assertEqual(parsed[0]["outcome_stage"], "evidence")

    def test_p0_requires_pilot_or_paid_and_revenue_link_stays(self):
        with self.assertRaises(tasks.ValidationError):
            tasks.parse_agent_tasks(report("completed", [task_item("p0-infra", priority="P0", priority_evidence="شاهد آماده پرداخت واقعی و مستند")]))
        with self.assertRaises(tasks.ValidationError):
            tasks.parse_agent_tasks(report("completed", [task_item("p0-paid", priority="P0", outcome_stage="paid", priority_evidence="")]))
        ok = tasks.parse_agent_tasks(report("completed", [task_item("p0-paid", priority="P0", outcome_stage="paid", priority_evidence="مشتری آماده سفارش پایلوت با شاهد پرداخت است")]))
        self.assertEqual(ok[0]["priority"], "P0")

    def test_no_task_backlog_uses_only_explicit_tasks_and_empty_is_valid(self):
        # no_task review report: empty task list means refresh-only dependencies, no automatic Issue creation.
        no_task_empty = "BACKLOG_REVIEW: complete\n" + OPEN + "\n" + json.dumps({"schema_version": 3, "tasks": []}) + "\n" + CLOSE + "\n"
        self.assertEqual(backlog.backlog_tasks(no_task_empty), [])
        no_task_one = "BACKLOG_REVIEW: complete\n" + OPEN + "\n" + json.dumps({"schema_version": 3, "tasks": [task_item("backlog-real-gap")]}) + "\n" + CLOSE + "\n"
        self.assertEqual([t["task_key"] for t in backlog.backlog_tasks(no_task_one)], ["backlog-real-gap"])
        with self.assertRaises(tasks.ValidationError):
            backlog.backlog_tasks("BACKLOG_REVIEW: no block")
        # Report handoff without STATUS is rejected; no implicit completed assumption.
        with self.assertRaises(tasks.ValidationError):
            tasks.validate_report_handoff("TASK: #1\n" + OPEN + "\n" + json.dumps({"schema_version": 3, "tasks": []}) + "\n" + CLOSE + "\n")


if __name__ == "__main__":
    unittest.main()
