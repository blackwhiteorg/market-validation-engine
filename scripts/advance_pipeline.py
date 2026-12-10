#!/usr/bin/env python3
"""Turn a completed agent report into validated, deduplicated follow-up Issues."""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any

API = "https://api.github.com"
REPO = "blackwhiteorg/market-validation-engine"
START = "<!-- MVE_AUTOMATION_START -->"
END = "<!-- MVE_AUTOMATION_END -->"
KEY_RE = re.compile(r"^[a-z0-9][a-z0-9-]{2,62}$")
ROLE_RE = re.compile(r"^[a-z][a-z0-9._-]{1,79}$")
STAGES = {
    "discovery", "experiment_design", "landing_page", "instrumentation",
    "distribution", "analysis", "monetization", "delivery", "iteration", "other",
}


class ValidationError(ValueError):
    pass


def status_of(report: str) -> str:
    match = re.search(r"(?im)^\s*STATUS\s*:\s*(completed|partial|blocked)\s*$", report)
    return match.group(1).lower() if match else "partial"


def text_value(value: Any, name: str, low: int, high: int) -> str:
    if not isinstance(value, str):
        raise ValidationError(f"{name} must be a string")
    value = value.strip()
    if not low <= len(value) <= high or "\x00" in value:
        raise ValidationError(f"{name} must contain {low}..{high} safe characters")
    return value.replace("@", "＠").replace("\r", " ").replace("\n", " ")


def string_list(value: Any, name: str, low: int, high: int) -> list[str]:
    if not isinstance(value, list) or not low <= len(value) <= high:
        raise ValidationError(f"{name} must contain {low}..{high} items")
    return [text_value(v, name, 5, 600) for v in value]


def available_after(value: Any) -> str | None:
    if value in (None, ""):
        return None
    if not isinstance(value, str):
        raise ValidationError("available_after must be ISO-8601")
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValidationError("invalid available_after timestamp") from exc
    if dt.tzinfo is None:
        raise ValidationError("available_after must include a timezone")
    dt = dt.astimezone(timezone.utc)
    now = datetime.now(timezone.utc)
    if dt <= now or (dt - now).total_seconds() > 30 * 86400:
        raise ValidationError("available_after must be within the next 30 days")
    return dt.isoformat().replace("+00:00", "Z")


def parse_handoff(report: str) -> dict[str, Any]:
    if report.count(START) != 1 or report.count(END) != 1:
        raise ValidationError("report requires exactly one MVE_AUTOMATION block")
    match = re.search(re.escape(START) + r"\s*(.*?)\s*" + re.escape(END), report, re.S)
    if not match:
        raise ValidationError("malformed MVE_AUTOMATION block")
    try:
        data = json.loads(match.group(1))
    except json.JSONDecodeError as exc:
        raise ValidationError("MVE_AUTOMATION block is invalid JSON") from exc
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise ValidationError("unsupported handoff schema")
    decision = data.get("decision")
    if decision not in {"continue", "wait_for_data", "stop"}:
        raise ValidationError("decision must be continue, wait_for_data, or stop")
    reason = text_value(data.get("reason"), "reason", 20, 1200)
    raw_tasks = data.get("next_tasks")
    if not isinstance(raw_tasks, list) or len(raw_tasks) > 3:
        raise ValidationError("next_tasks must be an array of at most 3 tasks")
    if decision == "stop" and raw_tasks:
        raise ValidationError("stop must have no next_tasks")
    if decision == "continue" and not raw_tasks:
        raise ValidationError("continue requires at least one next_task")
    if decision == "wait_for_data" and len(raw_tasks) != 1:
        raise ValidationError("wait_for_data requires exactly one delayed task")

    tasks = []
    keys = set()
    for raw in raw_tasks:
        if not isinstance(raw, dict):
            raise ValidationError("each next_task must be an object")
        key, role, stage = raw.get("task_key"), raw.get("role"), raw.get("stage")
        if not isinstance(key, str) or not KEY_RE.fullmatch(key) or key in keys:
            raise ValidationError("task_key must be unique lowercase kebab-case")
        if not isinstance(role, str) or not ROLE_RE.fullmatch(role):
            raise ValidationError("role must be a lowercase role identifier")
        if stage not in STAGES:
            raise ValidationError("unsupported pipeline stage")
        keys.add(key)
        due = available_after(raw.get("available_after"))
        if decision == "wait_for_data" and due is None:
            raise ValidationError("wait_for_data task requires available_after")
        if decision != "wait_for_data" and due is not None:
            raise ValidationError("available_after is only valid for wait_for_data")
        exp_id = raw.get("experiment_id", "")
        if exp_id and (not isinstance(exp_id, str) or not KEY_RE.fullmatch(exp_id)):
            raise ValidationError("experiment_id must be lowercase kebab-case")
        tasks.append({
            "task_key": key,
            "role": role,
            "stage": stage,
            "title": text_value(raw.get("title"), "title", 8, 160),
            "objective": text_value(raw.get("objective"), "objective", 30, 4000),
            "scope": string_list(raw.get("scope"), "scope", 1, 8),
            "deliverables": string_list(raw.get("deliverables"), "deliverables", 1, 8),
            "acceptance": string_list(raw.get("acceptance_criteria"), "acceptance_criteria", 1, 10),
            "constraints": string_list(raw.get("constraints", []), "constraints", 0, 10),
            "experiment_id": exp_id,
            "market": text_value(raw["market"], "market", 1, 120) if raw.get("market") else "",
            "language": text_value(raw["language"], "language", 1, 40) if raw.get("language") else "",
            "available_after": due,
        })
    return {"decision": decision, "reason": reason, "tasks": tasks}


def api(method: str, path: str, data: Any = None) -> Any:
    token = os.environ.get("GITHUB_TOKEN", "")
    if not token:
        raise RuntimeError("GITHUB_TOKEN missing")
    body = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(
        API + path, data=body, method=method,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": "Bearer " + token,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "mve-pipeline-orchestrator",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as response:
            raw = response.read()
            return json.loads(raw.decode()) if raw else None
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")
        raise RuntimeError(f"GitHub API {method} {path}: {exc.code} {detail[:600]}") from exc


def all_issues() -> list[dict[str, Any]]:
    result = []
    for page in range(1, 11):
        batch = api("GET", f"/repos/{REPO}/issues?state=all&per_page=100&page={page}")
        if not isinstance(batch, list):
            raise RuntimeError("invalid GitHub Issues response")
        result.extend(x for x in batch if isinstance(x, dict) and "pull_request" not in x)
        if len(batch) < 100:
            break
    return result


def make_body(task: dict[str, Any], parent: int, reason: str) -> str:
    tick = chr(96)
    lines = [
        "## Agent role", task["role"], "",
        "## Pipeline metadata",
        "Task key: " + tick + task["task_key"] + tick,
        "Pipeline stage: " + task["stage"],
        f"Parent issue: #{parent}",
    ]
    if task["experiment_id"]:
        lines.append("Experiment ID: " + tick + task["experiment_id"] + tick)
    if task["market"]:
        lines.append("Market: " + task["market"])
    if task["language"]:
        lines.append("Language: " + task["language"])
    if task["available_after"]:
        lines.append("Available after (UTC): " + task["available_after"])
    lines += ["", "## Objective", task["objective"], "", "## Scope"]
    lines += ["- " + x for x in task["scope"]]
    lines += ["", "## Deliverables"] + ["- " + x for x in task["deliverables"]]
    lines += ["", "## Acceptance criteria"] + ["- " + x for x in task["acceptance"]]
    lines += ["", "## Constraints"] + ["- " + x for x in task["constraints"]]
    lines += [
        "- بودجه پیش‌فرض صفر است؛ سرویس پولی یا هزینه جدید ایجاد نکن.",
        "- پیام خصوصی ناخواسته، تماس تلفنی و ادعای انتشار/فروش غیرواقعی ممنوع است.",
        "- هیچ انسان یا اپراتوری را مسئول ادامه کار نکن.",
        "- گزارش فارسی و مستند را از Gateway ارسال کن؛ پاسخ نهایی فقط done باشد.",
        "", "## Why this task was created", reason, "",
        f"<!-- MVE_TASK_KEY: {task['task_key']} -->",
    ]
    return "\n".join(lines)


def main() -> int:
    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if not event_path:
        raise RuntimeError("GITHUB_EVENT_PATH missing")
    with open(event_path, encoding="utf-8") as handle:
        event = json.load(handle)
    if event.get("action") != "agent_report":
        raise RuntimeError("unexpected event")
    payload = event.get("client_payload") or {}
    number, report = payload.get("issue_number"), payload.get("report")
    claim_id = payload.get("claim_id")
    if not isinstance(number, int) or number < 1 or not isinstance(report, str):
        raise RuntimeError("invalid report event")
    if status_of(report) != "completed":
        print('{"ok":true,"created":0,"reason":"non_completed_report"}')
        return 0
    try:
        handoff = parse_handoff(report)
    except ValidationError as exc:
        # The publisher turns this into a retryable partial result. Do not fail
        # this downstream job or create any unvalidated task.
        print(json.dumps({"ok": True, "created": 0, "reason": "invalid_handoff", "detail": str(exc)}))
        return 0

    issues = all_issues()
    source = next((x for x in issues if x.get("number") == number), None)
    if source is None:
        raise RuntimeError(f"source issue #{number} not found")
    marker = f"<!-- MVE_AUTOMATION_APPLIED: {claim_id} -->"
    comments = api("GET", f"/repos/{REPO}/issues/{number}/comments?per_page=100")
    if any(marker in str(x.get("body", "")) for x in comments):
        print('{"ok":true,"created":0,"reason":"already_applied"}')
        return 0

    existing_keys = set()
    for issue in issues:
        found = re.search(r"<!-- MVE_TASK_KEY: ([a-z0-9-]+) -->", str(issue.get("body", "")))
        if found:
            existing_keys.add(found.group(1))

    created, duplicates = [], []
    for task in handoff["tasks"]:
        if task["task_key"] in existing_keys:
            duplicates.append(task["task_key"])
            continue
        result = api("POST", f"/repos/{REPO}/issues", {
            "title": ("[AGENT-TASK] " + task["title"])[:240],
            "body": make_body(task, number, handoff["reason"]),
        })
        created.append({
            "task_key": task["task_key"],
            "number": result.get("number"),
            "url": result.get("html_url"),
        })
        existing_keys.add(task["task_key"])

    lines = [
        marker,
        f"تصمیم خودکار مسیر بعدی: **{handoff['decision']}**",
        "دلیل: " + handoff["reason"],
    ]
    if created:
        lines.append("تسک‌های بعدی ساخته‌شده:")
        lines += [f"- [{x['task_key']} — #{x['number']}]({x['url']})" for x in created]
    if duplicates:
        lines.append("تسک‌های تکراری که دوباره ساخته نشدند: " + ", ".join(duplicates))
    if handoff["decision"] == "wait_for_data":
        lines.append("تسک پیگیری زمان‌دار ساخته شد؛ Gateway تا زمان تعیین‌شده آن را واگذار نمی‌کند.")
    if handoff["decision"] == "stop":
        lines.append("ایجنت ادامه این مسیر را متوقف کرده است؛ تسک جدیدی ساخته نشد.")
    api("POST", f"/repos/{REPO}/issues/{number}/comments", {"body": "\n".join(lines)})
    print(json.dumps({"ok": True, "parent_issue": number, "decision": handoff["decision"],
                      "created": created, "duplicates_skipped": duplicates}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValidationError, RuntimeError, OSError, json.JSONDecodeError) as exc:
        print("PIPELINE ERROR: " + str(exc), file=sys.stderr)
        raise SystemExit(1)
