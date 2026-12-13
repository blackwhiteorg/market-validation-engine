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

## پشتیبانی از Patch دارای فایل تازه

اگر Patch فایل جدید بسازد، مرحلهٔ آزمون آن را به‌صورت Untracked ایجاد می‌کند. پیش از اعمال نهایی روی شاخه، اسکریپت فقط مسیرهای Patch را با pathspec لفظی از فایل‌های Untracked پاک می‌کند و سپس Patch را دوباره اعمال می‌کند. بنابراین فایل تازه، در اجرای دوم با خطای «already exists» متوقف نمی‌شود؛ فایل‌های خارج از مسیرهای Patch دست‌نخورده می‌مانند.

## شکست و بازگردانی

- تست شکست بخورد: هیچ Commit و هیچ PR ساخته نمی‌شود.
- Patch اعمال نشود: خطا با پیام روشن؛ شاخه ساخته نمی‌شود.
- تغییر اشتباه ادغام شود: `git revert <squash-commit>` روی `main`.

## آزادسازی تسک‌های وابسته

انتشاردهندهٔ تسک‌ها باید حتی وقتی گزارش فعلی `AGENT_TASKS` معتبر ندارد یا هیچ تسک تازه‌ای پیشنهاد نشده، تسک‌های `status:waiting` را با کل Issueهای باز و بسته دوباره بررسی کند. یک پیش‌نیاز فقط وقتی انجام‌شده است که Issue آن بسته و دارای `status:done` باشد؛ نتیجهٔ ناقص یا `status:unverified` نباید وابستگی‌ها را آزاد کند.

صفحه‌های آزمایش در `experiments/**` نیز در ردهٔ `review` هستند؛ ایجنت می‌تواند PR بسازد، اما فایل تا بازبینی مالک وارد `main` نمی‌شود و هیچ Deploy یا انتشار عمومی رخ نمی‌دهد.


## Final regression note
The retry-suppression check asserts behavior (no duplicate retry creation) rather than the wording of a historical comment. Current CI validates the complete suite against the current default branch.
