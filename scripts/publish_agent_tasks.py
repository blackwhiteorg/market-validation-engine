#!/usr/bin/env python3
"""Publish agent-authored follow-up Issues without centrally choosing work."""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

from issue_status_labels import without_status_labels

API = "https://api.github.com"
REPO = "blackwhiteorg/market-validation-engine"
START = "<!-- AGENT_TASKS_START -->"
END = "<!-- AGENT_TASKS_END -->"
KEY_RE = re.compile(r"^[a-z0-9][a-z0-9-]{2,62}$")
ROLE_RE = re.compile(r"^[a-z][a-z0-9._-]{1,79}$")
OUTCOME_STAGES = {
    "evidence", "offer", "page", "traffic", "lead",
    "qualification", "pilot", "paid", "repeatability", "infrastructure",
}
TASK_PRIORITIES = {"P0", "P1", "P2", "P3"}
STALE_IN_PROGRESS_AGE = timedelta(minutes=30)
STALE_CLAIMED_AGE = timedelta(minutes=200)


class ValidationError(ValueError):
    pass


STATUS_RE = re.compile(
    r"(?im)^\s*(?:[-*]\s*)?(?:\*\*)?STATUS(?:\*\*)?\s*:\s*"
    r"(?:\*\*)?\s*(completed|partial|blocked)\s*(?:\*\*)?"
    r"(?:\s*(?:\([^()\r\n]*\)|[—–-]\s*[^\r\n]+))?\s*$"
)


def status_of(report: str) -> str:
    match = STATUS_RE.search(report)
    return match.group(1).lower() if match else "partial"


def should_publish_followups(report: str) -> bool:
    """Publish explicit handoff tasks for completed, partial, and blocked work."""
    return STATUS_RE.search(report) is not None

def text_value(value: Any, name: str, minimum: int, maximum: int) -> str:
    if not isinstance(value, str):
        raise ValidationError(f"{name} must be a string")
    value = value.strip()
    if not minimum <= len(value) <= maximum or "\x00" in value:
        raise ValidationError(f"{name} must contain {minimum}..{maximum} safe characters")
    return value.replace("@", "＠").replace("\r", " ").replace("\n", " ")


def string_list(value: Any, name: str, minimum: int, maximum: int) -> list[str]:
    if not isinstance(value, list) or not minimum <= len(value) <= maximum:
        raise ValidationError(f"{name} must contain {minimum}..{maximum} items")
    return [text_value(item, name, 5, 800) for item in value]


def parse_agent_tasks(report: str) -> list[dict[str, Any]]:
    """Read the tasks an agent authored; zero tasks is valid."""
    if report.count(START) != 1 or report.count(END) != 1:
        raise ValidationError("report requires exactly one AGENT_TASKS block")
    match = re.search(re.escape(START) + r"\s*(.*?)\s*" + re.escape(END), report, re.S)
    if not match:
        raise ValidationError("malformed AGENT_TASKS block")
    try:
        data = json.loads(match.group(1))
    except json.JSONDecodeError as exc:
        raise ValidationError("AGENT_TASKS block is invalid JSON") from exc
    if not isinstance(data, dict) or data.get("schema_version") != 3:
        raise ValidationError("AGENT_TASKS schema_version must be 3")
    raw_tasks = data.get("tasks")
    if not isinstance(raw_tasks, list):
        raise ValidationError("tasks must be an array")
    if len(raw_tasks) > 2:
        raise ValidationError("one report may publish at most 2 follow-up tasks")

    tasks: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in raw_tasks:
        if not isinstance(raw, dict):
            raise ValidationError("each task must be an object")
        key, role = raw.get("task_key"), raw.get("role")
        if not isinstance(key, str) or not KEY_RE.fullmatch(key) or key in seen:
            raise ValidationError("task_key must be unique lowercase kebab-case")
        if not isinstance(role, str) or not ROLE_RE.fullmatch(role):
            raise ValidationError("role must be a lowercase role identifier")
        stage = raw.get("outcome_stage")
        if not isinstance(stage, str) or stage not in OUTCOME_STAGES:
            raise ValidationError("outcome_stage must be a permitted revenue stage")
        priority = raw.get("priority")
        if not isinstance(priority, str) or priority not in TASK_PRIORITIES:
            raise ValidationError("priority must be P0, P1, P2, or P3")
        priority_evidence = raw.get("priority_evidence", "")
        if priority == "P0":
            if stage not in {"pilot", "paid"}:
                raise ValidationError("P0 tasks must use pilot or paid outcome_stage")
            priority_evidence = text_value(priority_evidence, "priority_evidence", 10, 500)
        elif priority_evidence:
            priority_evidence = text_value(priority_evidence, "priority_evidence", 10, 500)
        revenue_link = text_value(raw.get("revenue_link"), "revenue_link", 20, 600)
        seen.add(key)

        experiment_id = raw.get("experiment_id", "")
        if experiment_id and (
            not isinstance(experiment_id, str) or not KEY_RE.fullmatch(experiment_id)
        ):
            raise ValidationError("experiment_id must be lowercase kebab-case")

        # Legacy timebox_minutes values are ignored; task duration is not capped here.

        depends_on = raw.get("depends_on", [])
        if (
            not isinstance(depends_on, list)
            or len(depends_on) > 5
            or any(not isinstance(item, str) or not KEY_RE.fullmatch(item) for item in depends_on)
            or len(set(depends_on)) != len(depends_on)
            or key in depends_on
        ):
            raise ValidationError("depends_on must contain up to 5 unique, valid prior task keys")

        tasks.append({
            "task_key": key,
            "depends_on": depends_on,
            "role": role,
            "outcome_stage": stage,
            "priority": priority,
            "priority_evidence": priority_evidence,
            "revenue_link": revenue_link,
            "title": text_value(raw.get("title"), "title", 8, 160),
            "objective": text_value(raw.get("objective"), "objective", 30, 4000),
            "scope": string_list(raw.get("scope"), "scope", 1, 12),
            "deliverables": string_list(raw.get("deliverables"), "deliverables", 1, 12),
            "acceptance": string_list(raw.get("acceptance_criteria"), "acceptance_criteria", 1, 12),
            "constraints": string_list(raw.get("constraints", []), "constraints", 0, 12),
            "experiment_id": experiment_id,
            "market": text_value(raw["market"], "market", 1, 120) if raw.get("market") else "",
            "language": text_value(raw["language"], "language", 1, 40) if raw.get("language") else "",
        })
    return tasks


def validate_report_handoff(report: str) -> list[dict[str, Any]]:
    """Require explicit continuation work whenever a report is incomplete."""
    match = STATUS_RE.search(report)
    if not match:
        raise ValidationError("report requires an explicit STATUS: completed|partial|blocked")
    status = match.group(1).lower()
    tasks = parse_agent_tasks(report)
    if status in {"partial", "blocked"} and not tasks:
        raise ValidationError(
            "partial/blocked reports must publish at least one independent follow-up task"
        )
    return tasks


def github_api(method: str, path: str, payload: Any = None) -> Any:
    token = os.environ.get("GITHUB_TOKEN", "")
    if not token:
        raise RuntimeError("GITHUB_TOKEN missing")
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        API + path,
        data=body,
        method=method,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": "Bearer " + token,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "market-validation-engine-agent-task-publisher",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            raw = response.read()
            return json.loads(raw.decode("utf-8")) if raw else None
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"GitHub API {method} {path}: {exc.code} {detail[:600]}") from exc


def all_issues() -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for page in range(1, 11):
        batch = github_api(
            "GET", f"/repos/{REPO}/issues?state=all&per_page=100&page={page}"
        )
        if not isinstance(batch, list):
            raise RuntimeError("invalid GitHub Issues response")
        result.extend(
            item for item in batch
            if isinstance(item, dict) and "pull_request" not in item
        )
        if len(batch) < 100:
            break
    return result


def issue_task_key(issue: dict[str, Any]) -> str | None:
    match = re.search(r"<!-- MVE_TASK_KEY: ([a-z0-9-]+) -->", str(issue.get("body", "")))
    return match.group(1) if match else None


def issue_labels(issue: dict[str, Any]) -> set[str]:
    labels = issue.get("labels") or []
    return {
        str(item.get("name", "") if isinstance(item, dict) else item).lower()
        for item in labels
    }


def issue_is_done(issue: dict[str, Any]) -> bool:
    return str(issue.get("state", "")).lower() == "closed" and "status:done" in issue_labels(issue)


def issue_dependencies(issue: dict[str, Any]) -> list[str]:
    match = re.search(r"<!-- MVE_DEPENDS_ON: ([a-z0-9,-]*) -->", str(issue.get("body", "")))
    if not match or not match.group(1):
        return []
    return match.group(1).split(",")


def task_issues_by_key(items: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Prefer a completed retry over an older unverified copy of the same task."""
    by_key: dict[str, dict[str, Any]] = {}
    for item in items:
        key = issue_task_key(item)
        if key and (key not in by_key or issue_is_done(item)):
            by_key[key] = item
    return by_key


def dependencies_satisfied(keys: list[str], by_key: dict[str, dict[str, Any]]) -> bool:
    return all(key in by_key and issue_is_done(by_key[key]) for key in keys)


def classify_dependencies(
    keys: list[str], by_key: dict[str, dict[str, Any]]
) -> tuple[list[str], list[str], list[str]]:
    """Split dependencies into satisfied, still-pending, and permanently unusable."""
    satisfied: list[str] = []
    pending: list[str] = []
    ignored: list[str] = []
    for key in keys:
        dependency = by_key.get(key)
        if dependency is None:
            ignored.append(key)
        elif issue_is_done(dependency):
            satisfied.append(key)
        elif str(dependency.get("state", "")).lower() == "closed":
            ignored.append(key)
        else:
            pending.append(key)
    return satisfied, pending, ignored


def resolve_dependencies(
    tasks: list[dict[str, Any]], by_key: dict[str, dict[str, Any]]
) -> tuple[list[dict[str, Any]], dict[str, list[str]]]:
    """Drop missing/closed-unfinished prerequisites so one bad key cannot stall publication."""
    known_keys = set(by_key)
    resolved: list[dict[str, Any]] = []
    ignored: dict[str, list[str]] = {}
    for task in tasks:
        kept: list[str] = []
        dropped: list[str] = []
        for key in task["depends_on"]:
            if key not in known_keys:
                dropped.append(key)
                continue
            dependency = by_key[key]
            if (not issue_is_done(dependency)
                    and str(dependency.get("state", "")).lower() == "closed"):
                dropped.append(key)
                continue
            kept.append(key)
        if dropped:
            ignored[task["task_key"]] = dropped
        resolved.append({**task, "depends_on": kept})
        known_keys.add(task["task_key"])
    return resolved, ignored


def parse_timestamp(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None


def heal_stale_status_labels(
    items: list[dict[str, Any]], now: datetime | None = None
) -> list[int]:
    """Requeue task labels left behind by failed publish/apply or expired claims."""
    current = now or datetime.now(timezone.utc)
    healed: list[int] = []
    for item in items:
        if str(item.get("state", "")).lower() != "open":
            continue
        if not str(item.get("title", "")).startswith("[AGENT-TASK]"):
            continue
        labels = issue_labels(item)
        updated_at = parse_timestamp(item.get("updated_at"))
        if updated_at is None:
            continue
        if updated_at.tzinfo is None:
            updated_at = updated_at.replace(tzinfo=timezone.utc)
        age = current - updated_at
        stale = (
            "status:in-progress" in labels and age >= STALE_IN_PROGRESS_AGE
        ) or (
            "status:claimed" in labels and age >= STALE_CLAIMED_AGE
        )
        if not stale:
            continue
        ensure_ready_label()
        remaining_labels = sorted(
            set(without_status_labels(item.get("labels") or [])) | {"status:ready"}
        )
        github_api(
            "PATCH",
            f"/repos/{REPO}/issues/{item['number']}",
            {"labels": remaining_labels},
        )
        item["labels"] = [{"name": label} for label in remaining_labels]
        healed.append(int(item["number"]))
    return healed


def ensure_waiting_label() -> None:
    labels = github_api("GET", f"/repos/{REPO}/labels?per_page=100")
    if any(str(item.get("name", "")).lower() == "status:waiting" for item in labels):
        return
    try:
        github_api(
            "POST",
            f"/repos/{REPO}/labels",
            {
                "name": "status:waiting",
                "color": "D4C5F9",
                "description": "Waiting for prerequisite task keys to be completed",
            },
        )
    except RuntimeError:
        # Another concurrent publisher may have created the same label.
        labels = github_api("GET", f"/repos/{REPO}/labels?per_page=100")
        if not any(str(item.get("name", "")).lower() == "status:waiting" for item in labels):
            raise


def activate_ready_waiting_tasks(items: list[dict[str, Any]]) -> list[int]:
    """Release dependent Issues only after every prerequisite has status:done."""
    by_key = task_issues_by_key(items)

    activated: list[int] = []
    for item in items:
        if item.get("state") != "open" or "status:waiting" not in issue_labels(item):
            continue
        dependencies = issue_dependencies(item)
        if not dependencies:
            continue
        _satisfied, pending, _ignored = classify_dependencies(dependencies, by_key)
        if pending:
            continue

        ensure_ready_label()
        remaining_labels = sorted(set(without_status_labels(item.get("labels") or [])) | {"status:ready"})
        github_api(
            "PATCH",
            f"/repos/{REPO}/issues/{item['number']}",
            {"labels": remaining_labels},
        )
        item["labels"] = [{"name": label} for label in remaining_labels]
        activated.append(int(item["number"]))
    return activated


def ensure_ready_label() -> None:
    """Create the explicit ready label if a concurrent publisher has not done so."""
    labels = github_api("GET", f"/repos/{REPO}/labels?per_page=100")
    if any(str(item.get("name", "")).lower() == "status:ready" for item in labels):
        return
    try:
        github_api(
            "POST",
            f"/repos/{REPO}/labels",
            {
                "name": "status:ready",
                "color": "0E8A16",
                "description": "Open agent task with all prerequisites satisfied",
            },
        )
    except RuntimeError:
        labels = github_api("GET", f"/repos/{REPO}/labels?per_page=100")
        if not any(str(item.get("name", "")).lower() == "status:ready" for item in labels):
            raise


def make_issue_body(task: dict[str, Any], parent: int, agent_uid: str) -> str:
    tick = chr(96)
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
        "## Community context",
        f"Created by agent run: {tick}{agent_uid}{tick}",
        f"Parent issue: #{parent}",
        "Task key: " + tick + task["task_key"] + tick,
    ]
    if task["depends_on"]:
        lines += ["", "## Depends on Task Keys"]
        lines += ["- " + tick + key + tick for key in task["depends_on"]]
    lines += ["", "<!-- MVE_DEPENDS_ON: " + ",".join(task["depends_on"]) + " -->"]
    if task["experiment_id"]:
        lines.append("Experiment ID: " + tick + task["experiment_id"] + tick)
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
        f"<!-- MVE_TASK_KEY: {task['task_key']} -->",
    ]
    return "\n".join(lines)


def refresh_waiting_tasks() -> list[int]:
    """Release ready dependent tasks and self-heal stale status labels."""
    items = all_issues()
    heal_stale_status_labels(items)
    return activate_ready_waiting_tasks(items)


def main() -> int:
    if "--refresh-only" in sys.argv[1:]:
        activated = refresh_waiting_tasks()
        print(json.dumps({
            "ok": True,
            "mode": "refresh-only",
            "waiting_activated": activated,
        }, ensure_ascii=False))
        return 0

    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if not event_path:
        raise RuntimeError("GITHUB_EVENT_PATH missing")
    with open(event_path, "r", encoding="utf-8") as handle:
        event = json.load(handle)

    if event.get("action") != "agent_report":
        raise RuntimeError("unexpected repository_dispatch event")
    payload = event.get("client_payload") or {}
    issue_number = payload.get("issue_number")
    report = payload.get("report")
    agent_uid = str(payload.get("agent_uid", ""))
    claim_id = str(payload.get("claim_id", ""))
    if not isinstance(issue_number, int) or issue_number < 1:
        raise RuntimeError("invalid issue_number")
    if not re.fullmatch(r"[0-9a-f-]{36}", agent_uid, re.I):
        raise RuntimeError("invalid agent_uid")
    if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", claim_id, re.I):
        raise RuntimeError("invalid claim_id")
    if not isinstance(report, str) or not report.strip():
        raise RuntimeError("invalid report")
    try:
        tasks = validate_report_handoff(report)
    except ValidationError as exc:
        raise ValidationError("refusing report without a valid continuation handoff: " + str(exc)) from exc

    all_items = all_issues()
    if not any(item.get("number") == issue_number for item in all_items):
        raise RuntimeError(f"parent issue #{issue_number} not found")

    applied_marker = f"<!-- AGENT_TASKS_PUBLISHED: {claim_id} -->"
    comments = github_api(
        "GET", f"/repos/{REPO}/issues/{issue_number}/comments?per_page=100"
    )
    if any(applied_marker in str(item.get("body", "")) for item in comments):
        activated = activate_ready_waiting_tasks(all_items)
        print(json.dumps({
            "ok": True, "created": 0, "reason": "already_published",
            "waiting_activated": activated,
        }))
        return 0

    by_key = task_issues_by_key(all_items)
    existing_keys = set(by_key)

    # A missing or closed-unfinished prerequisite is dropped so one invalid
    # key cannot fail the whole report or lock the new task in waiting forever.
    tasks, ignored_dependencies = resolve_dependencies(tasks, by_key)

    created, duplicates, waiting = [], [], []
    for task in tasks:
        if task["task_key"] in existing_keys:
            duplicates.append(task["task_key"])
            continue

        waiting_for = [
            key for key in task["depends_on"]
            if not issue_is_done(by_key[key])
        ]
        if waiting_for:
            ensure_waiting_label()
        else:
            ensure_ready_label()

        result = github_api(
            "POST",
            f"/repos/{REPO}/issues",
            {
                "title": ("[AGENT-TASK] " + task["title"])[:240],
                "body": make_issue_body(task, issue_number, agent_uid),
                "labels": ["status:waiting"] if waiting_for else ["status:ready"],
            },
        )
        created_issue = result if isinstance(result, dict) else {}
        created_issue.setdefault("number", None)
        created_issue.setdefault("title", "[AGENT-TASK] " + task["title"])
        created_issue.setdefault("body", make_issue_body(task, issue_number, agent_uid))
        created_issue.setdefault("state", "open")
        created_issue.setdefault("labels", [{"name": "status:waiting" if waiting_for else "status:ready"}])
        all_items.append(created_issue)
        by_key[task["task_key"]] = created_issue
        existing_keys.add(task["task_key"])

        item_summary = {
            "task_key": task["task_key"],
            "number": created_issue.get("number"),
            "url": created_issue.get("html_url"),
            "depends_on": task["depends_on"],
        }
        created.append(item_summary)
        if waiting_for:
            waiting.append({**item_summary, "waiting_for": waiting_for})

    activated = activate_ready_waiting_tasks(all_items)
    lines = [
        applied_marker,
        "این تسک‌ها را خود ایجنت پیشنهاد داده است؛ این فرایند فقط آن‌ها را در تابلوی مشترک جامعه ثبت کرده است.",
    ]
    if created:
        lines.append("تسک‌های ایجادشده:")
        lines += [f"- [{item['task_key']} — #{item['number']}]({item['url']})" for item in created]
    if duplicates:
        lines.append("تسک‌های تکراری ثبت نشدند: " + ", ".join(duplicates))
    if waiting:
        lines.append("تسک‌های وابسته تا تکمیل پیش‌نیازها در وضعیت waiting می‌مانند:")
        lines += [f"- #{item['number']} منتظر: " + ", ".join(item["waiting_for"]) for item in waiting]
    if ignored_dependencies:
        lines.append("پیش‌نیازهای ناموجود یا بسته‌شدهٔ ناتمام نادیده گرفته شدند:")
        lines += [f"- {key}: " + ", ".join(deps) for key, deps in ignored_dependencies.items()]
    if activated:
        lines.append("تسک‌های آزادشده پس از تکمیل پیش‌نیاز: " + ", ".join("#" + str(n) for n in activated))
    if not created and not duplicates:
        lines.append("ایجنت کار ضروری دیگری برای واگذاری تشخیص نداده است.")
    github_api(
        "POST",
        f"/repos/{REPO}/issues/{issue_number}/comments",
        {"body": "\n".join(lines)},
    )
    print(json.dumps({
        "ok": True,
        "parent_issue": issue_number,
        "created": created,
        "duplicates_skipped": duplicates,
        "waiting": waiting,
        "waiting_activated": activated,
        "ignored_dependencies": ignored_dependencies,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValidationError, RuntimeError, OSError, json.JSONDecodeError) as exc:
        print("AGENT TASK PUBLISHER ERROR: " + str(exc), file=sys.stderr)
        raise SystemExit(1)
