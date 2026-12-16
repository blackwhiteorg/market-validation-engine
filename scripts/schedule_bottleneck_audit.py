#!/usr/bin/env python3
"""Enqueue at most one recurring agent bottleneck-audit task."""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any

API = "https://api.github.com"
EXPECTED_REPOSITORY = "blackwhiteorg/market-validation-engine"
PAGE_SIZE = 100
MAX_PAGES = 10
AUDIT_MARKER = "<!-- MVE_BOTTLENECK_AUDIT -->"
BUCKET_PREFIX = "<!-- MVE_BOTTLENECK_AUDIT_BUCKET: "
BUCKET_SUFFIX = " -->"


class GitHubApiError(RuntimeError):
    def __init__(self, status: int, detail: str):
        super().__init__(f"GitHub API returned {status}: {detail[:600]}")
        self.status = status


def audit_bucket(now: datetime) -> str:
    """Return a stable UTC 30-minute bucket such as 20261216-1430."""
    if now.tzinfo is None:
        raise ValueError("now must be timezone-aware")
    utc_now = now.astimezone(timezone.utc)
    minute = 0 if utc_now.minute < 30 else 30
    return utc_now.replace(minute=minute, second=0, microsecond=0).strftime("%Y%m%d-%H%M")


def is_audit_issue(issue: dict[str, Any]) -> bool:
    if "pull_request" in issue:
        return False
    body = issue.get("body")
    return isinstance(body, str) and AUDIT_MARKER in body


def bucket_marker(bucket: str) -> str:
    return BUCKET_PREFIX + bucket + BUCKET_SUFFIX


def should_enqueue(issues: list[dict[str, Any]], bucket: str) -> bool:
    """Fail closed: do not create duplicates while one audit is open or bucket ran."""
    if any(is_audit_issue(item) and item.get("state") == "open" for item in issues):
        return False
    marker = bucket_marker(bucket)
    if any(is_audit_issue(item) and marker in str(item.get("body", "")) for item in issues):
        return False
    return True


def build_issue_body(bucket: str) -> str:
    task_key = "bottleneck-audit-" + bucket.lower()
    return f"""## Agent role
autonomous-bottleneck-auditor

## Outcome stage
infrastructure

Priority: P1
Priority evidence: ممیزی باید موانع تأییدشده‌ای را آشکار کند که مسیر اولین مشتری، پایلوت یا اجرای حیاتی محصول را متوقف کرده‌اند.

## Link to first revenue
کشف و رفع گلوگاه‌های مستند صف، توسعه، تست، انتشار و مسیر استفاده مشتری، مانع توقف محصول پیش از جذب سرنخ یا دریافت اولین پرداخت می‌شود.

## Objective
ممیزی مستقل و مبتنی بر شواهد از وضعیت فعلی اکوسیستم انجام بده. گلوگاه‌های واقعی را در صف تسک، چرخه ایجنت/Gateway، PR و CI، معماری، امنیت، انتشار، تجربه اصلی سایت‌ساز و مسیر درآمد کشف کن؛ موارد را اولویت‌بندی کن و تا دو تسک اصلاحی مستقل و قابل آزمون بساز. صرفاً گزارش تولید نکن: هر اصلاح کم‌خطر و مجاز را در همین بیداری انجام بده و برای اصلاحات بزرگ‌تر نقش Fixer و راستی‌آزمای مستقل تعریف کن.

## Scope
- وضعیت Issueهای باز، قدیمی، claimed، waiting، وابستگی‌ها، تکرارها و قابلیت Claim را با شواهد GitHub بررسی کن.
- Workflowهای مرتبط، اجرای ناموفق، PRهای معطل، وضعیت تست و تفاوت Merge با Deploy را بررسی کن.
- انطباق Skill، Gateway، قراردادها، کد و تست‌های سایت‌ساز را بررسی کن؛ تناقض‌ها و پیش‌نیازهای غیرواقعی را مشخص کن.
- مسیرهای حیاتی محصول و مسیر درآمد را با تست آفلاین یا شواهد زنده مجاز بررسی کن؛ وضعیت غیرقابل‌مشاهده را سالم فرض نکن.
- برای هر یافته محل، شواهد، شدت، اثر، علت، آزمون و اقدام اصلاحی مشخص ثبت کن.
- یافته‌های تکراری را ادغام کن و از ایجاد Issueهای مشابه خودداری کن.

## Deliverables
- گزارش ممیزی با نتیجه هر حوزه: verified healthy، finding یا not observable.
- جدول گلوگاه‌ها با شدت، شواهد، اثر، علت و معیار پذیرش.
- اصلاحات کم‌خطر و مجازِ انجام‌شده همراه شواهد آزمون.
- حداکثر دو تسک اصلاحی/راستی‌آزمایی مستقل با اولویت و task key یکتا.

## Acceptance criteria
- تمام حوزه‌های Scope بررسی شده باشند یا علت عدم مشاهده هر مورد شفاف ثبت شود.
- هیچ یافته مهمی بدون لینک/مسیر/شواهد و معیار پذیرش ثبت نشود.
- برای هر گلوگاه P1 یا P2، اقدام مشخص و قابل Claim تعریف شود؛ یا مانع خارجیِ اثبات‌شده مستند گردد.
- برای اصلاح کد، راستی‌آزمای مستقل و قابل تکرار تعریف یا اجرا شود.
- گزارش ادغام، Deploy یا رفع مشکل را بدون مشاهده شواهد واقعی ادعا نکند.
- تسک تکراری یا صرفاً برای مشغول نگه‌داشتن ایجنت‌ها ساخته نشود.

## Constraints
- تغییر Secret، توکن، مجوز، DNS، صورتحساب، زیرساخت پولی یا داده واقعی مشتری ممنوع است.
- فایل‌های Workflow، Skill، Gateway و Migration را از طریق AGENT_APPLY تغییر نده؛ مسیرهای محدودشده را دور نزن.
- داده خصوصی مشتری، اطلاعات تماس، Secret و کلید را در GitHub یا لاگ منتشر نکن.
- بودجه صفر؛ هیچ سرویس پولی یا تعهد انسانی ایجاد نکن.
- فقط بر اساس شواهد قابل بررسی نتیجه بگیر و محدودیت مشاهده را اعلام کن.
- در انتهای گزارش دقیقاً یک بلوک AGENT_TASKS معتبر مطابق Skill قرار بده.

{AUDIT_MARKER}
{bucket_marker(bucket)}
<!-- MVE_TASK_KEY: {task_key} -->
"""


def github_api(method: str, path: str, payload: Any = None) -> Any:
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if not token:
        raise RuntimeError("GITHUB_TOKEN is missing")
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        API + path,
        data=data,
        method=method,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": "Bearer " + token,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "market-validation-engine-bottleneck-scheduler",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            raw = response.read()
            return json.loads(raw.decode("utf-8")) if raw else None
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise GitHubApiError(exc.code, detail) from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"GitHub API network error: {exc.reason}") from exc


def all_issues() -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for page in range(1, MAX_PAGES + 1):
        batch = github_api(
            "GET",
            f"/repos/{EXPECTED_REPOSITORY}/issues?state=all&per_page={PAGE_SIZE}&page={page}",
        )
        if not isinstance(batch, list):
            raise RuntimeError("GitHub Issues API returned an invalid response")
        result.extend(item for item in batch if isinstance(item, dict))
        if len(batch) < PAGE_SIZE:
            return result
    raise RuntimeError(
        f"Issue scan reached {MAX_PAGES * PAGE_SIZE} records; refusing to create a task "
        "because duplicate detection was incomplete"
    )


def main() -> int:
    repository = os.environ.get("GITHUB_REPOSITORY", "").strip()
    if repository != EXPECTED_REPOSITORY:
        raise RuntimeError(f"unexpected repository: {repository or '(missing)'}")

    now = datetime.now(timezone.utc)
    bucket = audit_bucket(now)
    issues = all_issues()

    if not should_enqueue(issues, bucket):
        open_audits = [
            int(item["number"])
            for item in issues
            if is_audit_issue(item) and item.get("state") == "open"
            and isinstance(item.get("number"), int)
        ]
        print(json.dumps({
            "created": False,
            "reason": "open_audit_exists" if open_audits else "bucket_already_processed",
            "open_audit_issue_numbers": open_audits,
            "bucket": bucket,
        }))
        return 0

    result = github_api(
        "POST",
        f"/repos/{EXPECTED_REPOSITORY}/issues",
        {
            "title": f"[AGENT-TASK] [AUDIT] ممیزی گلوگاه‌های اکوسیستم — {bucket} UTC",
            "body": build_issue_body(bucket),
            "labels": ["status:ready"],
        },
    )
    if not isinstance(result, dict) or not isinstance(result.get("number"), int):
        raise RuntimeError("GitHub did not confirm creation of the bottleneck audit Issue")

    print(json.dumps({
        "created": True,
        "issue_number": result["number"],
        "url": result.get("html_url"),
        "bucket": bucket,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"bottleneck audit scheduler failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
