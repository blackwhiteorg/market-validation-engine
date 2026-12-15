# طرح آزمون قرارداد BUILDER و رگرسیون MARKET

**نوع سند:** مکمل آزمون‌های فاز ۰ (BUILDER) — Issue #262  
**تاریخ:** 2026-12-15  
**مبنا:** `docs/builder-agent-pipeline-audit.md` و `tests/test_builder_contract.py`  
**مرز:** آزمون‌ها آفلاین و با داده ساختگی‌اند؛ هیچ Gateway، Skill، Workflow، Allowlist یا داده واقعی تغییر/استفاده نشد.

## ۱. نگاشت آزمون‌ها به قرارداد و گلوگاه‌ها

| موضوع | آزمون | نتیجه مورد انتظار |
|---|---|---|
| عنوان BUILDER | `test_valid_builder_issue_passes_contract` و `test_missing_builder_prefix_or_project_type_is_rejected` | فقط `[AGENT-TASK] [BUILDER] ...` با `Project type: BUILDER` معتبر است |
| نقش و task key | `test_missing_role_or_task_key_is_rejected` | نبود بخش `Agent role` معتبر یا `MVE_TASK_KEY` رد می‌شود |
| برچسب وضعیت | `test_inactive_status_label_is_rejected` | برچسب‌های `status:waiting/review/...` برای تسک فعال رد می‌شوند |
| تسک فرعی BUILDER | `test_builder_child_task_is_valid` | `title` با `[BUILDER] ` و `objective` شامل `Project type: BUILDER` پذیرفته می‌شود |
| سقف دو تسک | `test_more_than_two_builder_tasks_are_rejected` | سه تسک BUILDER با `ValidationError` رد می‌شود |
| رگرسیون MARKET | `test_market_task_regression_has_no_builder_requirement` | تسک `market-researcher` با `outcome_stage: evidence` بدون نیاز به نشانگر BUILDER پذیرفته می‌شود |
| بلوک تکراری AGENT_TASKS | `test_two_agent_tasks_blocks_are_rejected` | دو بلوک در یک گزارش رد می‌شود |
| وابستگی waiting | `test_builder_dependency_only_satisfied_by_closed_done_issue` | فقط Issue بسته با `status:done` وابستگی را آزاد می‌کند |
| وضعیت گزارش | `test_report_status_forms` | `completed`/`blocked` پذیرفته و فرم نامعتبر مثل `completed!` به `partial` برمی‌گردد |
| سطح دسترسی BUILDER | `test_builder_product_code_is_review_gated_not_auto` | `website-builder/**` در سطح review است، نه auto؛ ترکیب آن با `docs/**` نیز review می‌ماند |
| مسیرهای محافظت‌شده | `test_protected_agent_paths_are_denied` | Skill، Workflow، Gateway و Migration رد می‌شوند |
| سطح بازبینی | `test_tests_are_review_not_auto_merge` | `tests/**` هرگز `auto` نیست و نیازمند تأیید مالک است |
| مسیر خودکار مستندات | `test_docs_only_builder_change_is_auto` | تغییر فقط `docs/**` در رده `auto` است |
| تجزیه و سطح بازبینی Patch | `test_patch_for_website_builder_is_parsed_then_review_gated` | Patch مسیر Builder تجزیه و در سطح review طبقه‌بندی می‌شود |
| اندازه و Rename | `test_oversize_and_rename_patches_are_rejected` | Patch بزرگ و Rename رد می‌شوند |

## ۲. اجرای آزمون‌ها

از ریشه مخزن:

```bash
python3 -m py_compile scripts/*.py tests/test_builder_contract.py
python3 -m unittest discover -s tests -v
```

آزمون‌ها هیچ اتصال شبکه‌ای، سرویس واقعی یا داده مشتری ندارند. فایل `tests/test_builder_contract.py` در رده `review` Allowlist قرار دارد؛ بنابراین اعمال آن فقط از طریق PR با برچسب `apply:needs-owner` و تأیید مالک انجام می‌شود و در این سند ادعای ادغام یا اجرای زنده وجود ندارد.

## ۳. محدودیت‌ها

- Gateway فعلی اعتبارسنج داخلی برای `Project type: BUILDER` ندارد؛ `builder_issue_errors` در فایل آزمون، قرارداد مستند را به‌صورت اجرایی تعریف می‌کند تا در آینده به ابزار اعتبارسنج یا Gateway متصل شود. تغییر Gateway خارج از مجوز این تسک است.
- آزمون منفی روی Patch واقعی خارج از Allowlist با اجرای Workflow انجام نشد؛ منطق `classify` و `parse_patch` به‌صورت آفلاین آزموده شد.
- رگرسیون MARKET در سطح قرارداد و توابع publisher آزموده شد، نه با Claim واقعی یک تسک MARKET؛ مسیر موجود دست‌نخورده باقی مانده است.
