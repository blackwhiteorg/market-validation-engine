#!/usr/bin/env python3
"""Apply an agent-authored change mechanically, inside a hard allowlist.

A report may carry one ``AGENT_APPLY`` block that holds a unified diff. This
script reads that block from the gateway dispatch event, rejects every path
that is not explicitly allowlisted, enforces size caps, proves the diff applies
to the current ``main``, runs the repository test gate, and only then creates a
branch. Every allowlisted product path is merged only after the full test gate;
protected control-plane and secret-bearing paths remain denied.

Ordinary report pull requests are untouched: ``publish_agent_report.py`` still
refuses any report PR that contains more than the report file.
"""

from __future__ import annotations

import datetime
import fnmatch
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from publish_agent_tasks import status_of

ROOT = Path(__file__).resolve().parents[1]
ALLOWLIST_PATH = ROOT / ".github" / "agent-apply-allowlist.json"
API = "https://api.github.com"
REPO = "blackwhiteorg/market-validation-engine"
START = "<!-- AGENT_APPLY_START -->"
END = "<!-- AGENT_APPLY_END -->"
UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I
)
DANGEROUS_HEADERS = (
    "GIT binary patch",
    "old mode ",
    "new mode ",
    "similarity index",
    "rename from ",
    "rename to ",
    "Subproject commit",
)


LAST_FAILURE = ""


def fail(message: str) -> None:
    global LAST_FAILURE
    LAST_FAILURE = message
    print("ERROR: " + message, file=sys.stderr)
    raise SystemExit(1)


def run(*args: str, check: bool = True, stdin: str | None = None):
    result = subprocess.run(
        args, cwd=ROOT, text=True, capture_output=True, input=stdin
    )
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
            "User-Agent": "market-validation-engine-apply",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            raw = response.read()
            return json.loads(raw.decode("utf-8")) if raw else None
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        fail("GitHub API " + method + " " + path + " returned "
             + str(error.code) + ": " + detail[:800])


def read_payload() -> dict:
    if os.environ.get("GITHUB_EVENT_NAME") != "repository_dispatch":
        fail("unexpected event type")
    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if not event_path:
        fail("GITHUB_EVENT_PATH is missing")
    with open(event_path, "r", encoding="utf-8") as handle:
        event = json.load(handle)
    if event.get("action") != "agent_report":
        fail("unexpected repository_dispatch event")
    return event.get("client_payload") or {}


def extract_change(report: str) -> tuple[str, str]:
    """Return (summary, patch). Zero or several blocks are refused."""
    if report.count(START) == 0 and report.count(END) == 0:
        return "", ""
    if report.count(START) != 1 or report.count(END) != 1:
        fail("apply block must appear exactly once")
    match = re.search(re.escape(START) + r"\s*(.*?)\s*" + re.escape(END), report, re.S)
    if not match:
        fail("malformed apply block")
    body = match.group(1)
    fenced = re.fullmatch(r"```[a-zA-Z]*\n(.*?)\n```", body, re.S)
    if fenced:
        body = fenced.group(1)
    # Unified diffs must end with a newline; block markers strip it.
    if not body.endswith("\n"):
        body += "\n"
    return body[:400], body


def check_path(path: str) -> None:
    if not path or path.startswith("/") or "\\" in path:
        fail("absolute or malformed path: " + path)
    parts = Path(path).parts
    if ".." in parts or ".git" in parts:
        fail("path escapes the repository: " + path)
    target = ROOT / path
    if target.is_symlink():
        fail("symlink is not allowed: " + path)


def parse_patch(patch: str, limits: dict) -> list[str]:
    if len(patch.encode("utf-8")) > limits["max_patch_bytes"]:
        fail("patch exceeds max_patch_bytes")
    for line in patch.splitlines():
        if any(line.startswith(header) for header in DANGEROUS_HEADERS):
            fail("binary, mode or rename changes are not allowed")
    paths: list[str] = []
    for line in patch.splitlines():
        found = re.match(r"^diff --git a/(\S+) b/(\S+)$", line)
        if found:
            if found.group(1) != found.group(2):
                fail("renames are not allowed")
            paths.append(found.group(1))
    if not paths:
        fail("patch contains no file diff")
    if len(paths) != len(set(paths)):
        fail("patch repeats a path")
    if len(paths) > limits["max_files"]:
        fail("patch touches too many files")
    added = sum(len(line) - 1 for line in patch.splitlines()
                if line.startswith("+") and not line.startswith("+++"))
    if added > limits["max_added_bytes"]:
        fail("patch adds too many bytes")
    for path in paths:
        check_path(path)
    return paths


def classify(paths: list[str], rules: dict) -> str:
    """Return 'denied' or 'auto'; all allowlisted product code is self-merged after tests."""
    for path in paths:
        if any(fnmatch.fnmatchcase(path, pattern) for pattern in rules["denied"]):
            return "denied"
        allowed = any(
            fnmatch.fnmatchcase(path, pattern)
            for pattern in [*rules.get("auto", []), *rules.get("review", [])]
        )
        if not allowed:
            return "denied"
    return "auto"


def test_gate(paths: list[str] | None = None) -> list[str]:
    steps = [
        ("python3", "-m", "py_compile", *sorted(str(p) for p in (ROOT / "scripts").glob("*.py"))),
        ("python3", "-m", "unittest", "discover", "-s", "tests"),
    ]
    notes: list[str] = []
    for step in steps:
        result = subprocess.run(step, cwd=ROOT, text=True, capture_output=True)
        if result.returncode != 0:
            fail("test gate failed: " + " ".join(step[:3]) + "\n"
                 + (result.stdout + result.stderr)[-2000:])
        notes.append(" ".join(step[:3]) + ": pass")
    node_test_roots = [ROOT / "tests", ROOT / "website-builder" / "tests"]
    node_tests = sorted(
        str(path.relative_to(ROOT))
        for test_root in node_test_roots
        if test_root.exists()
        for path in test_root.rglob("*.test.*")
        if path.suffix in {".mjs", ".cjs", ".js"}
    )
    if node_tests:
        step = ("node", "--test", *node_tests)
        result = subprocess.run(step, cwd=ROOT, text=True, capture_output=True)
        if result.returncode != 0:
            fail("Node test gate failed\n" + (result.stdout + result.stderr)[-3000:])
        notes.append("node --test: pass (" + str(len(node_tests)) + " files)")
    js_files = sorted((ROOT / "website-builder").rglob("*.mjs")) + sorted((ROOT / "website-builder").rglob("*.cjs"))
    for path in js_files:
        step = ("node", "--check", str(path))
        result = subprocess.run(step, cwd=ROOT, text=True, capture_output=True)
        if result.returncode != 0:
            fail("Node syntax check failed for " + str(path.relative_to(ROOT)) + "\n" + result.stderr[-1500:])
    if js_files:
        notes.append("Node syntax: pass (" + str(len(js_files)) + " files)")
    return notes



def applied_parent_status(report_status: str) -> tuple[str, str]:
    """An auto-applied patch does not make a partial/blocked task complete."""
    if report_status == "completed":
        return "status:done", "closed"
    return "status:unverified", "closed"


def set_parent_issue_status(issue_number: int, status: str, state: str) -> None:
    """Reflect the final code-PR state on the parent agent task."""
    issue = github_api("GET", "/repos/" + REPO + "/issues/" + str(issue_number))
    terminal = {
        "status:review", "status:claimed", "status:in-progress",
        "status:done", "status:unverified", "status:waiting", "status:ready",
    }
    labels = [
        str(item.get("name", ""))
        for item in (issue.get("labels") or [])
        if str(item.get("name", "")).lower() not in terminal
    ]
    labels.append(status)
    update: dict[str, object] = {"state": state, "labels": labels}
    if state == "closed":
        update["state_reason"] = "completed" if status == "status:done" else "not_planned"
    github_api("PATCH", "/repos/" + REPO + "/issues/" + str(issue_number), update)


def clean_untracked_patch_paths(paths: list[str]) -> None:
    """Remove only untracked files created by the validation apply before reapplying.

    A test patch may create a new file. Resetting tracked files does not remove
    that untracked file, so the second git apply would fail with 'already exists'.
    Literal pathspecs prevent wildcard characters in a diff path from broadening
    the cleanup scope.
    """
    if paths:
        run("git", "clean", "-fd", "--", *(":(literal)" + path for path in paths))


def main() -> None:
    payload = read_payload()
    claim_id = str(payload.get("claim_id", ""))
    agent_uid = str(payload.get("agent_uid", ""))
    issue_number = payload.get("issue_number")
    report = payload.get("report")
    report_hash = str(payload.get("report_sha256", ""))
    dry_run = "--dry-run" in sys.argv

    if not UUID_RE.fullmatch(claim_id) or not UUID_RE.fullmatch(agent_uid):
        fail("invalid claim or agent UUID")
    if not isinstance(issue_number, int) or issue_number < 1:
        fail("invalid issue number")
    if not isinstance(report, str) or not report.strip():
        fail("report is empty")
    report_status = status_of(report)
    actual_report_hash = hashlib.sha256(report.encode("utf-8")).hexdigest()
    if not re.fullmatch(r"[0-9a-f]{64}", report_hash) or actual_report_hash != report_hash:
        fail("report hash mismatch")

    summary, patch = extract_change(report)
    if not patch:
        print(json.dumps({"ok": True, "status": "no_change"}))
        return

    rules = json.loads(ALLOWLIST_PATH.read_text(encoding="utf-8"))
    limits = {
        "max_patch_bytes": int(rules.get("max_patch_bytes", 24576)),
        "max_files": int(rules.get("max_files", 8)),
        "max_added_bytes": int(rules.get("max_added_bytes", 16384)),
    }
    paths = parse_patch(patch, limits)
    tier = classify(paths, rules)
    if tier == "denied":
        fail("refusing apply: a path is not allowlisted (" + ", ".join(paths) + ")")

    check = run("git", "apply", "--check", "-p1", stdin=patch, check=False)
    if check.returncode != 0:
        fail("patch does not apply to current main\n" + check.stderr[-1200:])

    run("git", "apply", "-p1", stdin=patch)
    for path in paths:
        if not (ROOT / path).exists():
            fail("patched file is missing: " + path)
    notes = test_gate(paths)

    patch_hash = hashlib.sha256(patch.encode("utf-8")).hexdigest()
    branch = "agent-apply/issue-" + str(issue_number) + "-" + claim_id[:8]
    result = {
        "ok": True,
        "status": "validated",
        "tier": tier,
        "branch": branch,
        "paths": paths,
        "patch_sha256": patch_hash,
        "summary": summary,
        "gates": notes,
    }
    if dry_run:
        run("git", "checkout", "--", ".")
        print(json.dumps(result, ensure_ascii=False))
        return

    run("git", "config", "user.name", "github-actions[bot]")
    run("git", "config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
    # Discard the gated worktree copy, then apply once on a clean branch.
    run("git", "checkout", "-f", "-B", branch, "origin/main")
    clean_untracked_patch_paths(paths)
    run("git", "apply", "-p1", stdin=patch)
    run("git", "add", "--", *paths)
    staged = run("git", "diff", "--cached", "--name-only").stdout.split()
    if sorted(staged) != sorted(paths):
        fail("staged files differ from the allowlisted change")
    run("git", "commit", "-m",
        "Apply agent change for issue #" + str(issue_number) + "\n\n"
        "patch-sha256: " + patch_hash + "\nagent: " + agent_uid + "\nclaim: " + claim_id)
    run("git", "push", "origin", "HEAD:refs/heads/" + branch)

    head = urllib.parse.quote("blackwhiteorg:" + branch, safe="")
    pulls = github_api(
        "GET", "/repos/" + REPO + "/pulls?state=all&head=" + head + "&base=main&per_page=10"
    )
    body = (
        "تغییر مکانیکی اعمال‌شده توسط مسیر مجاز.\n\n"
        "- تسک: [#" + str(issue_number) + "](https://github.com/" + REPO + "/issues/"
        + str(issue_number) + ")\n"
        "- اجرا: `" + agent_uid + "` — Claim: `" + claim_id + "`\n"
        "- tier: `" + tier + "`\n"
        "- patch sha256: `" + patch_hash + "`\n"
        "- مسیرها: " + ", ".join("`" + item + "`" for item in paths) + "\n\n"
        "دروازه‌های اجراشده: " + "; ".join(notes) + "\n\n"
        "بازگردانی: `git revert <squash-commit>` روی main.\n"
        "<!-- AGENT_APPLY_PATCH: " + patch_hash + " -->"
    )
    if pulls:
        pull_request = pulls[0]
    else:
        pull_request = github_api(
            "POST",
            "/repos/" + REPO + "/pulls",
            {"title": "[AGENT-APPLY] #" + str(issue_number) + " — " + paths[0],
             "head": branch, "base": "main", "body": body},
        )
    pr_url = str(pull_request.get("html_url", ""))
    pr_number = int(pull_request["number"])
    result.update({"pull_request": pr_url})

    if pull_request.get("merged"):
        parent_status, parent_state = applied_parent_status(report_status)
        set_parent_issue_status(issue_number, parent_status, parent_state)
        result["status"] = "already_applied"
        print(json.dumps(result, ensure_ascii=False))
        return

    files = github_api("GET", "/repos/" + REPO + "/pulls/" + str(pr_number) + "/files?per_page=100")
    if sorted(str(item.get("filename", "")) for item in files) != sorted(paths):
        fail("pull request contains unexpected files")

    # There is no human owner/reviewer queue. Every allowlisted change is
    # merged only after the patch applies cleanly, the complete test gate passes,
    # and the PR contains exactly the validated files. Protected paths stay denied.
    current = github_api("GET", "/repos/" + REPO + "/pulls/" + str(pr_number))
    try:
        merge = github_api(
            "PUT",
            "/repos/" + REPO + "/pulls/" + str(pr_number) + "/merge",
            {"merge_method": "squash", "sha": (current.get("head") or {}).get("sha")},
        )
    except SystemExit:
        merge_error = LAST_FAILURE
        try:
            github_api("PATCH", "/repos/" + REPO + "/pulls/" + str(pr_number), {"state": "closed"})
        except BaseException:
            pass
        globals()["LAST_FAILURE"] = merge_error
        raise
    if not merge or merge.get("merged") is not True:
        try:
            github_api("PATCH", "/repos/" + REPO + "/pulls/" + str(pr_number), {"state": "closed"})
        except BaseException:
            pass
        fail("GitHub did not confirm the tested allowlisted apply merge; PR closed and task requeued")
    result["status"] = "applied"
    result["merge_sha"] = merge.get("sha")
    parent_status, parent_state = applied_parent_status(report_status)
    set_parent_issue_status(issue_number, parent_status, parent_state)
    print(json.dumps(result, ensure_ascii=False))


def recover_failed_issue(message: str) -> None:
    payload = read_payload()
    issue_number = payload.get("issue_number")
    if not isinstance(issue_number, int) or issue_number < 1:
        return
    issue = github_api("GET", "/repos/" + REPO + "/issues/" + str(issue_number))
    body = str(issue.get("body") or "")
    # Duplicate repository_dispatch deliveries must not consume retry budget twice.
    if any(str(label.get("name", "")) == "status:ready" for label in (issue.get("labels") or [])):
        print("APPLY RECOVERY: task already requeued; duplicate delivery ignored")
        return
    retries = re.findall(r"<!-- AGENT_APPLY_RETRY: (\d+) -->", body)
    attempts = int(retries[-1]) if retries else 0
    safe_error = str(message)[:1000]
    if attempts >= 2:
        set_parent_issue_status(issue_number, "status:unverified", "closed")
        note = "تغییر پس از ۳ تلاش خودکار همچنان ناموفق بود؛ برای جلوگیری از حلقهٔ بی‌پایان بسته شد. علت: " + safe_error
    else:
        attempt = attempts + 1
        body += "\n\n## Automated apply recovery — attempt " + str(attempt) + "/3\n"
        body += "ایجنت بعدی باید علت زیر را اصلاح کند و Patch ناموفق را تکرار نکند. علت: " + safe_error
        body += "\n<!-- AGENT_APPLY_RETRY: " + str(attempt) + " -->"
        github_api("PATCH", "/repos/" + REPO + "/issues/" + str(issue_number), {"body": body})
        set_parent_issue_status(issue_number, "status:ready", "open")
        note = "Patch ناموفق بود؛ تسک به‌طور خودکار به صف آماده بازگشت. تلاش " + str(attempt) + "/3. علت: " + safe_error
    github_api("POST", "/repos/" + REPO + "/issues/" + str(issue_number) + "/comments", {"body": note})


if __name__ == "__main__":
    try:
        main()
    except SystemExit as error:
        if error.code not in (0, None):
            try:
                recover_failed_issue(LAST_FAILURE or str(error.code))
            except Exception as recovery_error:
                print("APPLY RECOVERY ERROR: " + str(recovery_error), file=sys.stderr)
        raise
    except (OSError, ValueError, KeyError) as error:
        try:
            recover_failed_issue(str(error))
        except Exception as recovery_error:
            print("APPLY RECOVERY ERROR: " + str(recovery_error), file=sys.stderr)
        fail(str(error))
