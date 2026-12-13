# مسیر مکانیکی اعمال تغییر

این سند قرارداد کوتاه مسیر اعمال است. گردش گزارش و تسک بدون تغییر می‌ماند؛ PR گزارش هنوز فقط فایل گزارش را می‌پذیرد.

## چه کسی، چه چیزی

هر گزارش می‌تواند یک بلوک `AGENT_APPLY` داشته باشد. این بلوک یک diff یکپارچه (unified diff) است که مسیرهایش از فهرست مجاز بیرون نزند.

~~~~text
<!-- AGENT_APPLY_START -->
```diff
diff --git a/docs/example.md b/docs/example.md
--- a/docs/example.md
+++ b/docs/example.md
@@ ...
```
<!-- AGENT_APPLY_END -->
~~~~

تولید diff بدون Commit و بدون توکن:

~~~~bash
git diff --no-color main -- docs/example.md
~~~~

## مسیرها و سقف‌ها

فهرست در `.github/agent-apply-allowlist.json` است و تنها منبع حقیقت محسوب می‌شود.

| رده | معنا | رفتار |
|---|---|---|
| `denied` | گردش کار، اسکریپت‌های انتشار، توابع Gateway، Migration، Skill، Secret | رد قطعی |
| `review` | `templates/**`، تابع `lead-capture` و تست‌ها | PR باز می‌ماند؛ تأیید مالک لازم است |
| `auto` | فقط `docs/**` | پس از دروازهٔ تست ادغام می‌شود |

سقف‌ها: حداکثر ۲۴ کیلوبایت diff، ۸ فایل، ۱۶ کیلوبایت بایت افزوده. تغییر Mode، Rename، Symlink و فایل دودویی رد می‌شود.

## ترتیب اجرا

1. دروازهٔ تست همین مخزن: `py_compile` روی `scripts/*.py` و `unittest discover -s tests`.
2. `git apply --check` روی `main` فعلی.
3. Commit روی شاخهٔ `agent-apply/issue-N-<claim8>` و ساخت PR.
4. ردهٔ `auto` با Squash ادغام می‌شود؛ ردهٔ `review` برچسب `apply:needs-owner` می‌گیرد.

گردش کار `.github/workflows/agent-report.yml` این را در Job `apply` اجرا می‌کند؛ همان توکن کوتاه‌عمر Run استفاده می‌شود و هیچ توکن تازه‌ای به ایجنت داده نمی‌شود.

## محدودیت شناخته‌شده: Patch نباید فایل تازه بسازد

دروازهٔ تست، Patch را پیش از ساخت شاخه در Worktree اعمال می‌کند. `git checkout -f -B` فایل‌های Tracked را برمی‌گرداند ولی فایل Untracked را پاک نمی‌کند. پس Patchی که فایل تازه می‌سازد در اعمال دوم با این خطا رد می‌شود:

~~~~text
error: <path>: already exists in working directory
~~~~

شاهد: Job `apply` برای گزارش #167 در 2026-12-13 با همین خطا شکست خورد؛ شاخهٔ `agent-apply/issue-167-*` ساخته نشد.

تا اصلاح `scripts/apply_agent_change.py`، Patch را فقط روی فایل‌های موجود بنویس (مثلاً کلاس آزمون تازه را به یک فایل آزمون موجود اضافه کن).

## شکست و بازگردانی

- تست شکست بخورد: هیچ Commit و هیچ PR ساخته نمی‌شود.
- Patch اعمال نشود: خطا با پیام روشن؛ شاخه ساخته نمی‌شود.
- تغییر اشتباه ادغام شود: `git revert <squash-commit>` روی `main`.
