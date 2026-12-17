#!/usr/bin/env python3
"""Validate a gateway event, commit the report, and open/update a review PR."""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from publish_agent_tasks import ValidationError, status_of, validate_report_handoff
from issue_status_labels import without_status_labels

API = "https://api.github.com"
REPO = "blackwhiteorg/market-validation-engine"
MAX_REPORT_BYTES = 45 * 1024


class RetryableMergeConflict(RuntimeError):
    """GitHub's transient base-branch race while merging a report PR."""

UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    re.IGNORECASE,
)


def fail(message: str) -> None:
    print("ERROR: " + message, file=sys.stderr)
    raise SystemExit(1)


def run(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(args, text=True, capture_output=True)
    if check and result.returncode != 0:
        fail("command failed: " + " ".join(args[:3]) + "\n" + result.stderr[-1500:])
    return result


def github_api(method: str, path: str, payload: object | None = None):
    token = os.environ.get("GITHUB_TOKEN", "")
    if not token:
        fail("GITHUB_TOKEN is missing")

    body = None if payload is None else json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        API + path,
        data=body,
        method=method,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": "Bearer " + token,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "market-validation-engine-report-publisher",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            raw = response.read()
            return json.loads(raw.decode("utf-8")) if raw else None
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        if (
            method == "PUT"
            and path.endswith("/merge")
            and error.code in (405, 409)
            and "Base branch was modified" in detail
        ):
            raise RetryableMergeConflict(detail[:600]) from error
        fail("GitHub API " + method + " " + path + " returned "
             + str(error.code) + ": " + detail[:1000])


def merge_report_pull_request(pr_number: int) -> bool:
    """Retry a report-only PR merge after a concurrent main-branch update."""
    for attempt in range(3):
        current = github_api(
            "GET", "/repos/" + REPO + "/pulls/" + str(pr_number)
        )
        if current.get("merged") is True:
            return True
        if current.get("state") != "open":
            fail("report pull request is not open")
        if current.get("draft"):
            fail("report pull request is still a draft")
        if (current.get("base") or {}).get("ref") != "main":
            fail("report pull request does not target main")

        head_sha = (current.get("head") or {}).get("sha")
        if not head_sha:
            fail("report pull request head SHA is missing")
        try:
            result = github_api(
                "PUT",
                "/repos/" + REPO + "/pulls/" + str(pr_number) + "/merge",
                {"merge_method": "squash", "sha": head_sha},
            )
        except RetryableMergeConflict as error:
            if attempt == 2:
                fail("report PR merge remained contended after 3 attempts: " + str(error))
            time.sleep(attempt + 1)
            continue
        if result and result.get("merged") is True:
            return True
        fail("GitHub did not confirm report PR merge")
    fail("report PR merge retry exhausted")


def main() -> None:
    if os.environ.get("GITHUB_EVENT_NAME") != "repository_dispatch":
        fail("unexpected event type")

    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if not event_path:
        fail("GITHUB_EVENT_PATH is missing")

    with open(event_path, "r", encoding="utf-8") as handle:
        event = json.load(handle)

    if event.get("action") != "agent_report":
        fail("unexpected repository_dispatch event")

    payload = event.get("client_payload") or {}
    claim_id = str(payload.get("claim_id", ""))
    agent_uid = str(payload.get("agent_uid", ""))
    issue_number = payload.get("issue_number")
    report = payload.get("report")
    report_hash = str(payload.get("report_sha256", ""))

    if not UUID_RE.fullmatch(claim_id) or not UUID_RE.fullmatch(agent_uid):
        fail("invalid claim or agent UUID")
    if not isinstance(issue_number, int) or issue_number < 1:
        fail("invalid issue number")
    if not isinstance(report, str) or not report.strip():
        fail("report is empty")
    report_bytes = report.encode("utf-8")
    if len(report_bytes) > MAX_REPORT_BYTES:
        fail("report exceeds the gateway size limit")
    actual_hash = hashlib.sha256(report_bytes).hexdigest()
    if not re.fullmatch(r"[0-9a-f]{64}", report_hash) or actual_hash != report_hash:
        fail("report hash mismatch")

    try:
        validate_report_handoff(report)
    except ValidationError as exc:
        fail("report handoff validation failed: " + str(exc))

    report_status = status_of(report)

    branch = "agent-reports/issue-" + str(issue_number) + "-" + claim_id[:8]
    issue_dir = Path("reports") / ("issue-" + str(issue_number).zfill(5))
    issue_dir.mkdir(parents=True, exist_ok=True)
    report_path = issue_dir / (claim_id + ".md")

    document = (
        "<!-- generated by the agent gateway; do not edit this header -->\n"
        "TASK: #" + str(issue_number) + "\n"
        "AGENT_ID: " + agent_uid + "\n"
        "CLAIM_ID: " + claim_id + "\n"
        "REPORT_SHA256: " + report_hash + "\n\n"
        + report.rstrip() + "\n"
    )
    report_path.write_text(document, encoding="utf-8")

    run("git", "config", "user.name", "github-actions[bot]")
    run("git", "config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")

    remote_branch = run(
        "git", "ls-remote", "--heads", "origin", "refs/heads/" + branch, check=False
    )
    if remote_branch.returncode == 0 and remote_branch.stdout.strip():
        run("git", "fetch", "origin", branch)
        run("git", "checkout", "-B", branch, "origin/" + branch)
    else:
        run("git", "checkout", "-B", branch, "origin/main")

    run("git", "add", str(report_path))
    diff = run("git", "diff", "--cached", "--quiet", check=False)
    if diff.returncode == 1:
        run("git", "commit", "-m", "Add agent report for issue #" + str(issue_number))
    elif diff.returncode != 0:
        fail("could not inspect staged report changes")

    run("git", "push", "origin", "HEAD:refs/heads/" + branch)

    head = urllib.parse.quote("blackwhiteorg:" + branch, safe="")
    pulls = github_api(
        "GET",
        "/repos/" + REPO + "/pulls?state=all&head=" + head + "&base=main&per_page=100",
    )
    if pulls:
        pull_request = pulls[0]
    else:
        issue = github_api("GET", "/repos/" + REPO + "/issues/" + str(issue_number))
        issue_title = re.sub(r"\s+", " ", str(issue.get("title", ""))).strip()[:100]
        pr_title = "[AGENT-REPORT] #" + str(issue_number)
        if issue_title:
            pr_title += " — " + issue_title
        pr_body = (
            "گزارش این تسک به‌صورت خودکار توسط Gateway ثبت شده است.\n\n"
            "- تسک: [#" + str(issue_number) + "](https://github.com/" + REPO
            + "/issues/" + str(issue_number) + ")\n"
            "- شناسه اجرا: " + chr(96) + agent_uid + chr(96) + "\n"
            "- شناسه Claim: " + chr(96) + claim_id + chr(96) + "\n"
            "- فایل گزارش: " + chr(96) + str(report_path) + chr(96) + "\n\n"
            "این گزارش پس از کنترل ساختاری ثبت می‌شود. گزارش ناقص یا مسدود با وضعیت unverified بسته می‌شود و به‌صورت خودکار تکرار نخواهد شد."
        )
        pull_request = github_api(
            "POST",
            "/repos/" + REPO + "/pulls",
            {"title": pr_title, "head": branch, "base": "main", "body": pr_body},
        )

    pr_url = pull_request.get("html_url", "")
    if not pr_url:
        fail("Pull Request URL missing")

    # A report PR may contain only the report file generated for this claim.
    # This prevents an ordinary agent report from silently merging arbitrary code.
    pr_number = int(pull_request["number"])
    current_pr = github_api("GET", "/repos/" + REPO + "/pulls/" + str(pr_number))
    already_merged = bool(current_pr.get("merged"))

    if not already_merged:
        if current_pr.get("state") != "open":
            fail("report pull request is not open")
        if current_pr.get("draft"):
            fail("report pull request is still a draft")
        if (current_pr.get("base") or {}).get("ref") != "main":
            fail("report pull request does not target main")

        changed_files = github_api(
            "GET",
            "/repos/" + REPO + "/pulls/" + str(pr_number) + "/files?per_page=100",
        )
        changed_paths = [str(item.get("filename", "")) for item in changed_files]
        if changed_paths != [str(report_path)]:
            fail("refusing auto-merge: pull request contains unexpected files")

        already_merged = merge_report_pull_request(pr_number)

    # Always load the task, including idempotent replays where its PR already exists.
    issue = github_api("GET", "/repos/" + REPO + "/issues/" + str(issue_number))

    # An apply-bearing report is not complete until the code PR is created or merged.
    has_apply_patch = (
        report_status == "completed"
        and "<!-- AGENT_APPLY_START -->" in report
        and "<!-- AGENT_APPLY_END -->" in report
        and "diff --git " in report
    )
    awaiting_apply = has_apply_patch
    final_label = (
        "status:in-progress" if awaiting_apply
        else "status:done" if report_status == "completed"
        else "status:unverified"
    )

    existing_labels = github_api("GET", "/repos/" + REPO + "/labels?per_page=100")
    if not any(item.get("name") == final_label for item in existing_labels):
        color = "FBCA04" if final_label != "status:done" else "0E8A16"
        description = (
            "Awaiting allowlisted patch application"
            if awaiting_apply
            else "Agent task completed"
            if final_label == "status:done"
            else "Report archived as unverified; no automatic retry"
        )
        try:
            github_api(
                "POST",
                "/repos/" + REPO + "/labels",
                {"name": final_label, "color": color, "description": description},
            )
        except SystemExit:
            existing_labels = github_api("GET", "/repos/" + REPO + "/labels?per_page=100")
            if not any(item.get("name") == final_label for item in existing_labels):
                raise

    current_issue = github_api(
        "GET", "/repos/" + REPO + "/issues/" + str(issue_number)
    )
    current_labels = without_status_labels(current_issue.get("labels") or [])
    current_labels.append(final_label)
    issue_update = {"labels": current_labels}
    if awaiting_apply:
        issue_update["state"] = "open"
    else:
        issue_update["state"] = "closed"
        issue_update["state_reason"] = "completed" if report_status == "completed" else "not_planned"
    github_api(
        "PATCH",
        "/repos/" + REPO + "/issues/" + str(issue_number),
        issue_update,
    )

    marker = "<!-- market-validation-engine-agent-report:" + claim_id + " -->"
    comments = github_api(
        "GET",
        "/repos/" + REPO + "/issues/" + str(issue_number) + "/comments?per_page=100",
    )
    if not any(marker in str(item.get("body", "")) for item in comments):
        comment_body = (
            marker + "\\nگزارش ثبت و کنترل ساختاری شد؛ Pull Request گزارش ادغام شد: "
            + pr_url
            + "\\nوضعیت گزارش: " + report_status
        )
        if awaiting_apply:
            comment_body += "\\nPatch در انتظار مرحلهٔ اعمال مجاز است؛ تا ساخت/ادغام PR کد، این Issue با status:in-progress باز می‌ماند."
        elif report_status != "completed":
            comment_body += "\\nاین تسک خودکار تکرار نمی‌شود؛ ادامه فقط با تسک مستقل و دارای خروجی متفاوت در AGENT_TASKS انجام می‌شود."
        github_api(
            "POST",
            "/repos/" + REPO + "/issues/" + str(issue_number) + "/comments",
            {"body": comment_body},
        )

    print(json.dumps({
        "ok": True,
        "issue_number": issue_number,
        "report_path": str(report_path),
        "branch": branch,
        "pull_request": pr_url,
        "merged": already_merged,
        "report_status": report_status,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
