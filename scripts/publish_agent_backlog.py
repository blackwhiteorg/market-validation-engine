#!/usr/bin/env python3
"""Publish agent-authored tasks after the Gateway reports an empty queue."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys

from publish_agent_tasks import (
    ValidationError,
    activate_ready_waiting_tasks,
    all_issues,
    ensure_ready_label,
    ensure_waiting_label,
    github_api,
    issue_is_done,
    parse_agent_tasks,
    task_issues_by_key,
)

API_REPO = "blackwhiteorg/market-validation-engine"
UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    re.IGNORECASE,
)
MAX_REPORT_BYTES = 45 * 1024


def backlog_tasks(report: str) -> list[dict]:
    """Accept zero to two proposals; zero is the valid no-op when the backlog is complete."""
    return parse_agent_tasks(report)


def make_backlog_issue_body(task: dict, agent_uid: str, request_id: str) -> str:
    lines = [
        "## Agent role",
        task["role"],
        "",
        "## Outcome stage",
        task["outcome_stage"],
        "",
        "Priority: " + task["priority"],
        "",
    ]
    if task["priority_evidence"]:
        lines += ["Priority evidence: " + task["priority_evidence"], ""]
    lines += [
        "## Link to first revenue",
        task["revenue_link"],
        "",
        "## Queue replenishment context",
        "This task was proposed after the Gateway returned no_task and the agent reviewed the existing backlog and roadmap.",
        "Agent run: " + "`" + agent_uid + "`",
        "Request ID: " + "`" + request_id + "`",
    ]
    if task["depends_on"]:
        lines += ["", "## Depends on Task Keys"]
        lines += ["- `" + key + "`" for key in task["depends_on"]]
    lines += ["", "<!-- MVE_DEPENDS_ON: " + ",".join(task["depends_on"]) + " -->"]
    if task["experiment_id"]:
        lines.append("Experiment ID: `" + task["experiment_id"] + "`")
    if task["market"]:
        lines.append("Market: " + task["market"])
    if task["language"]:
        lines.append("Language: " + task["language"])

    lines += ["", "## Objective", task["objective"], "", "## Scope"]
    lines += ["- " + item for item in task["scope"]]
    lines += ["", "## Deliverables"] + ["- " + item for item in task["deliverables"]]
    lines += ["", "## Acceptance criteria"] + ["- " + item for item in task["acceptance"]]
    lines += ["", "## Constraints"] + ["- " + item for item in task["constraints"]]
    lines += [
        "- بودجه پیش‌فرض صفر است؛ بدون مجوز هزینه یا سرویس پولی ایجاد نکن.",
        "- پیام خصوصی ناخواسته، تماس تلفنی و ادعای انتشار/فروش غیرواقعی ممنوع است.",
        "- اطلاعات تماس مشتری را در GitHub ثبت نکن؛ فقط در مخزن خصوصی سرنخ‌ها ذخیره کن.",
        "- اگر محصول آماده تحویل نیست، آن را شفاف به‌عنوان آزمایش یا دسترسی اولیه معرفی کن.",
        "- گزارش نتیجه و آموخته‌ها را برای استفاده ایجنت‌های بعدی ثبت کن.",
        "- پاسخ نهایی ایجنت فقط done باشد.",
        "",
        "<!-- MVE_TASK_KEY: " + task["task_key"] + " -->",
        "<!-- MVE_NO_TASK_REQUEST_ID: " + request_id + " -->",
    ]
    return "\n".join(lines)


def request_already_commented(issue_number: int, request_id: str) -> bool:
    comments = github_api(
        "GET",
        f"/repos/{API_REPO}/issues/{issue_number}/comments?per_page=100",
    )
    marker = "<!-- MVE_NO_TASK_REQUEST_ID: " + request_id + " -->"
    return any(marker in str(item.get("body", "")) for item in comments)


def publish(payload: dict) -> dict:
    request_id = str(payload.get("request_id", ""))
    agent_uid = str(payload.get("agent_uid", ""))
    report = payload.get("report")
    report_hash = str(payload.get("report_sha256", ""))

    if not UUID_RE.fullmatch(request_id) or not UUID_RE.fullmatch(agent_uid):
        raise ValidationError("invalid request_id or agent_uid")
    if not isinstance(report, str) or not report.strip():
        raise ValidationError("report is empty")
    report_bytes = report.encode("utf-8")
    if len(report_bytes) > MAX_REPORT_BYTES:
        raise ValidationError("report exceeds the Gateway size limit")
    if not re.fullmatch(r"[0-9a-f]{64}", report_hash):
        raise ValidationError("invalid report hash")
    if hashlib.sha256(report_bytes).hexdigest() != report_hash:
        raise ValidationError("report hash mismatch")

    tasks = backlog_tasks(report)
    issues = all_issues()
    by_key = task_issues_by_key(issues)
    known_keys = set(by_key)

    # Validate the full dependency graph before writing any Issue.
    for task in tasks:
        missing = [key for key in task["depends_on"] if key not in known_keys]
        if missing:
            raise ValidationError(
                "depends_on must reference existing or earlier task keys: " + ", ".join(missing)
            )
        known_keys.add(task["task_key"])

    created, duplicates, waiting = [], [], []
    duplicate_issues = []
    existing_keys = set(by_key)

    for task in tasks:
        if task["task_key"] in existing_keys:
            duplicates.append(task["task_key"])
            duplicate_issues.append(by_key[task["task_key"]])
            continue

        waiting_for = [
            key for key in task["depends_on"]
            if key in by_key and not issue_is_done(by_key[key])
        ]
        if waiting_for:
            ensure_waiting_label()
        else:
            ensure_ready_label()

        body = make_backlog_issue_body(task, agent_uid, request_id)
        result = github_api(
            "POST",
            f"/repos/{API_REPO}/issues",
            {
                "title": ("[AGENT-TASK] " + task["title"])[:240],
                "body": body,
                "labels": ["status:waiting"] if waiting_for else ["status:ready"],
            },
        )
        if not isinstance(result, dict) or not isinstance(result.get("number"), int):
            raise RuntimeError("GitHub did not return the created Issue")
        result.setdefault("state", "open")
        result.setdefault("labels", [{"name": "status:waiting" if waiting_for else "status:ready"}])
        issues.append(result)
        by_key[task["task_key"]] = result
        existing_keys.add(task["task_key"])

        item = {
            "task_key": task["task_key"],
            "number": result["number"],
            "url": result.get("html_url"),
            "depends_on": task["depends_on"],
        }
        created.append(item)
        if waiting_for:
            waiting.append({**item, "waiting_for": waiting_for})

    # Record requests whose proposed task keys already existed, so a replay remains idempotent.
    if not created and duplicate_issues:
        target = duplicate_issues[0]
        if not request_already_commented(int(target["number"]), request_id):
            github_api(
                "POST",
                f"/repos/{API_REPO}/issues/{target['number']}/comments",
                {"body": "<!-- MVE_NO_TASK_REQUEST_ID: " + request_id + " -->\n"
                         "این درخواست صف خالی بررسی شد؛ همه task_keyهای پیشنهادی از قبل وجود داشتند."},
            )

    activated = activate_ready_waiting_tasks(issues)
    return {
        "ok": True,
        "request_id": request_id,
        "created": created,
        "duplicates_skipped": duplicates,
        "waiting": waiting,
        "waiting_activated": activated,
        "reason": (
            "no_additional_task_needed"
            if not tasks else "processed_backlog_proposals"
        ),
    }


def main() -> int:
    if os.environ.get("GITHUB_EVENT_NAME") != "repository_dispatch":
        raise RuntimeError("unexpected event type")
    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if not event_path:
        raise RuntimeError("GITHUB_EVENT_PATH missing")
    with open(event_path, "r", encoding="utf-8") as handle:
        event = json.load(handle)
    if event.get("action") != "agent_no_task":
        raise RuntimeError("unexpected repository_dispatch event")
    payload = event.get("client_payload") or {}
    result = publish(payload)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValidationError, RuntimeError, OSError, json.JSONDecodeError) as exc:
        print("AGENT BACKLOG PUBLISHER ERROR: " + str(exc), file=sys.stderr)
        raise SystemExit(1)
