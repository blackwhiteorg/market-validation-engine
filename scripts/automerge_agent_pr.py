#!/usr/bin/env python3
"""Auto-merge eligible agent apply PRs after the read-only CI validation job.

This script is checked out from main and never executes code from the PR branch.
"""
from __future__ import annotations

import fnmatch
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

API = "https://api.github.com"
REPO = "blackwhiteorg/market-validation-engine"
ROOT = Path(__file__).resolve().parents[1]
STATUS_LABELS = {
    "status:ready", "status:waiting", "status:claimed", "status:in-progress",
    "status:review", "status:done", "status:unverified",
}


def api(method: str, path: str, payload=None):
    token = os.environ.get("GITHUB_TOKEN", "")
    if not token:
        raise RuntimeError("GITHUB_TOKEN missing")
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        API + path, data=body, method=method,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": "Bearer " + token,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "market-validation-engine-automerge",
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


def update_parent(issue_number: int, state: str, status: str, note: str = "") -> None:
    issue = api("GET", f"/repos/{REPO}/issues/{issue_number}")
    body = str(issue.get("body") or "")
    labels = [
        str(item.get("name", ""))
        for item in (issue.get("labels") or [])
        if str(item.get("name", "")).lower() not in STATUS_LABELS
    ]
    labels.append(status)
    update = {"state": state, "labels": labels}
    if note:
        retries = re.findall(r"<!-- AGENT_APPLY_RETRY: (\d+) -->", body)
        attempts = int(retries[-1]) if retries else 0
        if attempts >= 2:
            update["state"] = "closed"
            update["labels"] = [x for x in labels if x != status] + ["status:unverified"]
            update["state_reason"] = "not_planned"
            note = "پس از ۳ تلاش خودکار، PR از دروازهٔ تست عبور نکرد و تسک برای جلوگیری از حلقه بسته شد. علت: " + note
        else:
            attempt = attempts + 1
            body += "\n\n## Automated PR recovery — attempt " + str(attempt) + "/3\n"
            body += "PR قبلی بسته شد؛ ایجنت بعدی باید علت تست/ادغام را رفع کند و تغییر را دوباره ارائه دهد. علت: " + note
            body += "\n<!-- AGENT_APPLY_RETRY: " + str(attempt) + " -->"
            update["body"] = body
            update["state"] = "open"
            update["labels"] = [x for x in labels if x != status] + ["status:ready"]
    elif state == "closed":
        update["state_reason"] = "completed" if status == "status:done" else "not_planned"
    api("PATCH", f"/repos/{REPO}/issues/{issue_number}", update)
    if note:
        api("POST", f"/repos/{REPO}/issues/{issue_number}/comments", {"body": note})


def close_and_requeue(pr_number: int, issue_number: int, reason: str) -> None:
    api("PATCH", f"/repos/{REPO}/pulls/{pr_number}", {"state": "closed"})
    update_parent(issue_number, "open", "status:ready", reason)


def main() -> int:
    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if not event_path:
        raise RuntimeError("GITHUB_EVENT_PATH missing")
    with open(event_path, "r", encoding="utf-8") as handle:
        event = json.load(handle)
    pr_event = event.get("pull_request") or {}
    pr_number = pr_event.get("number")
    if not isinstance(pr_number, int):
        raise RuntimeError("pull_request number missing")

    pr = api("GET", f"/repos/{REPO}/pulls/{pr_number}")
    # Duplicate synchronize/reopen events can arrive for the same legacy PR.
    # Once another run has merged or closed it, later runs must be no-ops.
    if pr.get("state") != "open" or pr.get("merged") is True:
        print("skip: PR is already closed or merged")
        return 0
    title = str(pr.get("title") or "")
    match = re.match(r"^\[AGENT-APPLY\] #([0-9]+)", title)
    if not match:
        print("skip: not an agent apply PR")
        return 0
    issue_number = int(match.group(1))
    head = pr.get("head") or {}
    base = pr.get("base") or {}
    if (
        pr.get("state") != "open"
        or pr.get("draft")
        or base.get("ref") != "main"
        or not str(head.get("ref", "")).startswith("agent-apply/")
        or not (head.get("repo") or {}).get("full_name") == REPO
        or "<!-- AGENT_APPLY_PATCH: " not in str(pr.get("body") or "")
    ):
        close_and_requeue(pr_number, issue_number, "مشخصات PR با قرارداد امن agent-apply مطابقت نداشت.")
        print("closed and requeued: invalid PR envelope")
        return 0

    rules = json.loads((ROOT / ".github" / "agent-apply-allowlist.json").read_text(encoding="utf-8"))
    files = api("GET", f"/repos/{REPO}/pulls/{pr_number}/files?per_page=100")
    paths = [str(item.get("filename", "")) for item in files]
    if not paths or len(paths) > int(rules.get("max_files", 12)):
        close_and_requeue(pr_number, issue_number, "تعداد فایل‌های PR خارج از سقف مجاز بود.")
        print("closed and requeued: file count")
        return 0
    for path in paths:
        if any(fnmatch.fnmatchcase(path, pattern) for pattern in rules.get("denied", [])):
            close_and_requeue(pr_number, issue_number, "PR به مسیر محافظت‌شده دست زده بود: " + path)
            print("closed and requeued: denied path")
            return 0
        allowed = any(
            fnmatch.fnmatchcase(path, pattern)
            for pattern in [*rules.get("auto", []), *rules.get("review", [])]
        )
        if not allowed:
            close_and_requeue(pr_number, issue_number, "مسیر خارج از allowlist بود: " + path)
            print("closed and requeued: unlisted path")
            return 0

    validation = os.environ.get("VALIDATE_RESULT", "")
    if validation != "success":
        close_and_requeue(pr_number, issue_number, "دروازهٔ CI ناموفق شد؛ گزارش تست در اجرای GitHub Actions موجود است.")
        print("closed and requeued: CI failed")
        return 0

    head_sha = (pr.get("head") or {}).get("sha")
    try:
        merged = api(
            "PUT", f"/repos/{REPO}/pulls/{pr_number}/merge",
            {"merge_method": "squash", "sha": head_sha},
        )
    except RuntimeError as exc:
        close_and_requeue(pr_number, issue_number, "GitHub ادغام خودکار را نپذیرفت؛ PR بسته و تسک برای اصلاح دوباره آماده شد. " + str(exc)[:500])
        print("closed and requeued: merge rejected")
        return 0
    if not merged or merged.get("merged") is not True:
        close_and_requeue(pr_number, issue_number, "GitHub ادغام خودکار را نپذیرفت؛ احتمال تعارض یا تغییر هم‌زمان main وجود دارد.")
        print("closed and requeued: merge rejected")
        return 0

    # Remove the obsolete owner-gate label if it exists.
    try:
        api("DELETE", f"/repos/{REPO}/issues/{pr_number}/labels/apply%3Aneeds-owner")
    except RuntimeError:
        pass
    update_parent(issue_number, "closed", "status:done")
    print(json.dumps({"merged": True, "pr": pr_number, "issue": issue_number, "sha": merged.get("sha")}))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print("AGENT PR AUTOMERGE ERROR: " + str(exc), file=sys.stderr)
        raise SystemExit(1)
