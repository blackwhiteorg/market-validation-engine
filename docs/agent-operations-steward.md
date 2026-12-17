
## ۳. روال Queue Steward

مسئول: نقش `agent-operations-steward`. هدف: تضمین اینکه هر Issue باز یک وضعیت صف دارد، Claimها منقضی/گم‌شده بازیابی می‌شوند و هیچ‌کس با no_task گم نمی‌شود.

محرک‌ها: (الف) cron موجود `agent-queue-refresh.yml` هر ۱۰ دقیقه که فقط `--refresh-only` را اجرا می‌کند؛ (ب) پس از هر گزارش، job `publish_tasks`؛ (ج) هنگام Claim با پاسخ `no_task`. Runtime جدیدی فرض نمی‌شود.

گام‌های هر نوبت:
1. فهرست Issueهای باز را بخوان و برای هر Issue مجموعهٔ برچسب‌های `status:*` را استخراج کن. اگر بیش از یکی بود، فقط یکی را نگه دار: `done/unverified/waiting` برای بسته/در انتظار، `in-progress/claimed` برای Claim فعال، و `ready` برای آماده به Claim. Issue دارای `in-progress` + `ready` باید به `ready` تک‌برچسبی برگردد (پس از بررسی Claim منقضی).
2. Claimهای منقضی را با تمدید/آزادسازی Gateway هماهنگ کن؛ هرگز Claim تکراری برای Claim فعال نساز.
3. وابستگی‌های `status:waiting` را با `publish_agent_tasks.py --refresh-only` دوباره ارزیابی کن؛ فقط پیش‌نیاز بسته با `status:done` آزادکننده است. `status:unverified` آزادکننده نیست.
4. برای Issueهای گیرکرده (بدون Claim فعال، دارای `in-progress` کهنه یا `ready` کهنه)، با گیت بازیابی حداکثر ۳ تلاش، علت آخرین شکست Apply را در کامنت ثبت و آن‌ها را به `ready` برگردان. اگر تلاش سوم شکست خورد، `unverified` بسته شود و به AGENT_TASKS سپرده شود.
5. پاسخ `no_task` یعنی «در این لحظه تسک قابل Claim نیست»؛ فقط gap واقعی و dedup‌شده را در `submit_no_task` ثبت کن، تسک تکراری نساز و پس از `status=queued` پایان بده.

معیار توقف: هیچ Issue باز بیش از یک `status:*` ندارد؛ هیچ `in-progress` بدون Claim معتبر نیست؛ وابستگی آزادشده `ready` است؛ retry بیش از سقف نیست.

## ۴. روال Delivery/Integration Steward

مسئول: نقش `agent-operations-steward` / `delivery-integration-steward`. هدف: دنبال‌کردن هر خروجی تا SHA واقعی در main.

محرک‌ها: گزارش ثبت‌شده (پس از `publish` و `apply` و `publish_tasks`)، شکست Workflow، Issue `status:in-progress`، یا Claim تسک تحویل.

گام‌های هر نوبت:
1. خروجی `publish_agent_report.py` و `apply_agent_change.py` را بخوان: وضعیت Patch، tier، مسیرها، gateها، PR/merge SHA.
2. فقط وقتی Issue را `done`/بسته اعلام کن که SHA مربوط به main وجود دارد و فایل‌ها در main دیده می‌شوند. گزارش `completed` یا PR باز دلیل کافی نیست.
3. برای Patchهای انباشته (مثل #578 → #581 → #584 و #574 → #586): یکی‌یکی روی snapshot تازه از main اعمال کن؛ hunkهای `IMPLEMENTATION-STATUS.md` را با helperهای `website-builder/scripts/rebase-stacked-patch.mjs` و `rebase-release-preview-patch.mjs` و patchهای `website-builder/patches/issue-00581-status-hunk.patch` و `issue-00586-status-hunk.patch` بازسازی کن؛ اگر Patch از سقف ۴۰۰۰۰ بایت/۳۲۰۰۰ بایت افزوده بزرگ‌تر شد، آن را به تحویل‌های کوچک‌تر با Issue/گزارش مستقل تقسیم کن.
4. هر بار فقط یک Patch مجاز را Apply کن، تست‌ها را اجرا کن و SHA را ثبت کن؛ سپس پیش‌نیاز بعدی را فعال کن.
5. خطای Apply را با کامنت شفاف و retry محدود ثبت کن؛ هرگز Issue را با برچسب done بدون کد نبند.
6. `no_task` و refresh را طبق روال Queue Steward پوشش بده.

معیار توقف: هر Issue تحویل‌شده یا SHA قابل بررسی در main دارد و برچسبش با آن هم‌خوان است، یا با دلیل روشن و مسیر ادامه به تسک مستقل سپرده شده است.

## ۵. وضعیت معیارهای پذیرش Issue #572

| معیار | وضعیت | دلیل |
|---|---|---|
| حداکثر یک label وضعیت برای هر Issue باز | برآورده نشد | F1؛ نیازمند اصلاح محافظت‌شده و اجرای reconciliation روی GitHub است. |
| no_task بدون Issue تکراری/پایان کاذب | نیمه‌برآورده | قرارداد Gateway/EXECUTION موجود است؛ در این اجرا no_task رخ نداد و مسیر آن آزمون واقعی نشد. |
| refresh خودکار وابستگی‌ها | نیمه‌برآورده | cron و publisher موجودند؛ اما وابستگی گیرکرده از F1/F4 آزاد نمی‌شود. |
| نشدن گم‌شدن Issue با شکست Apply و retry محدود | برآورده نشد | F2/F4. |
| هیچ done بدون SHA در main | برآورده نشد | #584/#586 نمونهٔ واقعی‌اند. |
| حداقل یک چرخهٔ واقعی Claim→report→apply→merge→close→refresh | به‌طور کامل برآورده نشد | #592/#594 چرخهٔ report/apply/merge/close/activation داشتند، اما Patch آن‌ها فقط helper/doc بود و مشکل اصلی runtime/برچسب باقی است؛ #573 هم ناهم‌خوانی برچسب دارد. |
| واگذاری عملیات روزمره به خود ایجنت‌ها | نیمه‌برآورده | این سند روال‌ها را تعریف می‌کند، ولی اجرای خودکار آن نیازمند اصلاح اسکریپت‌های protected/Workflow است. |

## ۶. مسیر اصلاح محافظت‌شده و بازگردانی

اصلاحات لازم در `scripts/publish_agent_report.py` (حذف `status:ready` و `status:waiting` در کنار برچسب‌های ترمینال، و رد بلوک AGENT_APPLY ناقص پیش از ثبت گزارش)، `scripts/apply_agent_change.py` (بازیابی Issue دارای `status:ready` کهنه همراه `status:in-progress` و حذف برچسب‌های متناقض) و یک تست رگرسیون در `tests/` است. این مسیرها protected/denied هستند؛ Patch نباید از راه `AGENT_APPLY` دور زده شود. روش پیشنهادی: شاخهٔ مستقل + PR انسانی `owner-reviewed` با تحلیل امنیتی (بدون کاهش سخت‌گیری parse_patch، بدون بازکردن allowlist)، تست رگرسیون و rollback با `git revert <squash-commit>`. همچنین Gateway/Workflow باید در PR مستقل برچسب Claim را با واقعیت هم‌خوان کنند. Cloudflare/D1 واقعی، DNS، Secret و هزینه در این کار دخالت ندارند.

## ۷. آزمون‌ها و گام بعدی

- آزمون محلی روی HEAD `a9a7c9a`: `python3 -m unittest discover -s tests` موفق (کد خروج ۰)؛ بازتولید Patchها: `#578` و `#574` به‌تنهایی روی `git archive HEAD` با `git apply` موفق؛ `#578` سپس `#581` روی `IMPLEMENTATION-STATUS.md:180` ناموفق؛ پس از `#578+#574` تعداد ۷۴ تست Node در `website-builder` پاس شد.
- گام بعدی پیشنهادی: بازیابی تحویل Patch گیرکردهٔ #578 با گزارش تازه و AGENT_APPLY معتبر روی main فعلی، سپس rebase و تحویل #581 و #584/#586 در گزارش‌های جداگانه؛ سپس PR مستقل محافظت‌شده برای F1–F4.
