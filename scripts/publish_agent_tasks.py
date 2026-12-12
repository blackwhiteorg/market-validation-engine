#!/usr/bin/env python3
"""Publish agent-authored follow-up Issues without centrally choosing work."""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.request
from typing import Any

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


class ValidationError(ValueError):
    pass


STATUS_RE = re.compile(
    r"(?im)^\s*(?:[-*]\s*)?(?:\*\*)?STATUS(?:\*\*)?\s*:\s*"
    r"(?:\*\*)?\s*(completed|partial|blocked)(?:\*\*)?\s*$"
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
    if not isinstance(data, dict) or data.get("schema_version") != 2:
        raise ValidationError("AGENT_TASKS schema_version must be 2")
    raw_tasks = data.get("tasks")
    if not isinstance(raw_tasks, list):
        raise ValidationError("tasks must be an array")
    if len(raw_tasks) > 3:
        raise ValidationError("one agent run may publish at most 3 follow-up tasks")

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
        revenue_link = text_value(raw.get("revenue_link"), "revenue_link", 20, 600)
        seen.add(key)

        experiment_id = raw.get("experiment_id", "")
        if experiment_id and (
            not isinstance(experiment_id, str) or not KEY_RE.fullmatch(experiment_id)
        ):
            raise ValidationError("experiment_id must be lowercase kebab-case")

        tasks.append({
            "task_key": key,
            "role": role,
            "outcome_stage": stage,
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


def make_issue_body(task: dict[str, Any], parent: int, agent_uid: str) -> str:
    tick = chr(96)
    lines = [
        "## Agent role",
        task["role"],
        "",
        "## Outcome stage",
        task["outcome_stage"],
        "",
        "## Link to first revenue",
        task["revenue_link"],
        "",
        "## Community context",
        f"Created by agent run: {tick}{agent_uid}{tick}",
        f"Parent issue: #{parent}",
        "Task key: " + tick + task["task_key"] + tick,
    ]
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


def main() -> int:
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
    if not should_publish_followups(report):
        print('{"ok":true,"created":0,"reason":"invalid_or_missing_status"}')
        return 0

    try:
        tasks = parse_agent_tasks(report)
    except ValidationError as exc:
        print(json.dumps({"ok": True, "created": 0, "reason": "invalid_agent_tasks", "detail": str(exc)}))
        return 0

    all_items = all_issues()
    if not any(item.get("number") == issue_number for item in all_items):
        raise RuntimeError(f"parent issue #{issue_number} not found")

    applied_marker = f"<!-- AGENT_TASKS_PUBLISHED: {claim_id} -->"
    comments = github_api(
        "GET", f"/repos/{REPO}/issues/{issue_number}/comments?per_page=100"
    )
    if any(applied_marker in str(item.get("body", "")) for item in comments):
        print('{"ok":true,"created":0,"reason":"already_published"}')
        return 0

    existing_keys = set()
    for item in all_items:
        found = re.search(r"<!-- MVE_TASK_KEY: ([a-z0-9-]+) -->", str(item.get("body", "")))
        if found:
            existing_keys.add(found.group(1))

    created, duplicates = [], []
    for task in tasks:
        if task["task_key"] in existing_keys:
            duplicates.append(task["task_key"])
            continue
        result = github_api(
            "POST",
            f"/repos/{REPO}/issues",
            {
                "title": ("[AGENT-TASK] " + task["title"])[:240],
                "body": make_issue_body(task, issue_number, agent_uid),
            },
        )
        created.append({
            "task_key": task["task_key"],
            "number": result.get("number"),
            "url": result.get("html_url"),
        })
        existing_keys.add(task["task_key"])

    lines = [
        applied_marker,
        "این تسک‌ها را خود ایجنت پیشنهاد داده است؛ این فرایند فقط آن‌ها را در تابلوی مشترک جامعه ثبت کرده است.",
    ]
    if created:
        lines.append("تسک‌های ایجادشده:")
        lines += [f"- [{item['task_key']} — #{item['number']}]({item['url']})" for item in created]
    if duplicates:
        lines.append("تسک‌های تکراری ثبت نشدند: " + ", ".join(duplicates))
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
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValidationError, RuntimeError, OSError, json.JSONDecodeError) as exc:
        print("AGENT TASK PUBLISHER ERROR: " + str(exc), file=sys.stderr)
        raise SystemExit(1)
