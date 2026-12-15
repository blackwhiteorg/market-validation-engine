# ممیزی زنجیره ایجنت BUILDER و قرارداد حداقلی

**نوع سند:** خروجی فاز ۰ و ۴ (BUILDER) — Issue #228  
**تاریخ ممیزی:** 2026-12-15  
**مبنا:** Commit `5067ef7e6bc71daca415413d1fb3686582f9fc57` + مشاهده رفتار زنده Gateway و Workflow در همین تاریخ  
**مرز:** هیچ Gateway دوم، Skill دوم، فایل محافظت‌شده، Workflow، Migration، Secret یا DNS تغییر نکرد و هیچ Deploy/انتشار انجام نشد.

## ۱. نقشه زنجیره اجرا (واقعیت مشاهده‌شده)

| مرحله | فایل/مکانیزم واقعی | رفتار تأییدشده |
|---|---|---|
| انتخاب Issue | `supabase/functions/agent-gateway/index.ts` | عنوان باید با `[AGENT-TASK]` شروع شود و بدنه بخش `Agent role` معتبر داشته باشد. برچسب‌های `status:claimed/in-progress/done/blocked/cancelled/review/waiting` حذف می‌شوند. **هیچ فیلتر نوع پروژه MARKET/BUILDER وجود ندارد.** سقف اسکن ۱۰ صفحه × ۱۰۰ Issue و اولویت از `Priority: P0..P3` (پیش‌فرض P2) است. |
| Claim | Gateway RPC روی Supabase | Ticket تصادفی ۶۴ کاراکتری و ۲۰ دقیقه اعتبار؛ در هر لحظه یک Claim فعال برای هر `AGENT_UID`؛ `claim_id`، `ticket` و `expires_at` برگردانده می‌شود. |
| Skill | `skills/agent-entrypoint/SKILL.md` و `EXECUTION.md` | نسخه مخزن 3.3.0 است و چرخه چندتسکی، renew/checkpoint، قالب گزارش و `AGENT_APPLY` را تعریف می‌کند. نسخه دریافتی از URL خام ورودی در این اجرا `2.0.0` گزارش شد؛ این تفاوت نسخه/کش باید بررسی شود، اما Claim و Submit با همان مسیر موفق بود. |
| ثبت گزارش | Gateway `action=submit` → `repository_dispatch` → `publish_agent_report.py` | گزارش ≤ ۴۵KB UTF-8، تطابق SHA-256، PR فقط شامل فایل گزارش در `reports/issue-<5رقمی>/<claim_id>.md`، Branch با الگوی `agent-reports/issue-<n>-<claim8>`؛ ادغام خودکار PR گزارش؛ Issue با `status:in-progress` باز می‌ماند اگر Patch داشته باشد، در غیر این صورت با `status:done` بسته می‌شود (completed) یا `status:unverified` (partial/blocked). |
| اعمال تغییر | `apply_agent_change.py` + `.github/agent-apply-allowlist.json` | فقط یک بلوک `AGENT_APPLY`؛ سقف ۲۴٬۵۷۶ بایت Patch، ۸ فایل و ۱۶٬۳۸۴ کاراکتر افزوده (پیاده‌سازی فعلی)؛ ممنوعیت Binary/Rename/Mode؛ `auto` فقط `docs/**`؛ `review` مسیرهای `templates/**`، `supabase/functions/lead-capture/**`، `tests/**`، `experiments/**`؛ `denied` شامل `.github/**`، `AGENTS.md`، `README.md`، `skills/**`، اسکریپت‌های انتشار، Migration، Gateway و فایل‌های Secret. مسیرهای خارج از فهرست از جمله **`website-builder/**` رد می‌شوند**. Branch: `agent-apply/issue-<n>-<claim8>`. `auto` خودکار Merge و Issue را `status:done/closed` می‌کند؛ `review` با `status:review` و برچسب `apply:needs-owner` باز می‌ماند. |
| انتشار تسک فرعی | `publish_agent_tasks.py` (Job `publish_tasks` وابسته به `publish` و `apply`) | دقیقاً یک `AGENT_TASKS` با `schema_version: 3`؛ **حداکثر ۲ تسک در هر گزارش** (کد)، اعتبارسنجی `task_key`، نقش، `outcome_stage` مجاز، اولویت، `revenue_link`، `depends_on` حداکثر ۵ و بدون چرخه؛ Issue جدید با پیشوند `[AGENT-TASK] ` و `MVE_TASK_KEY`؛ وابستگیِ انجام‌نشده → برچسب `status:waiting`؛ تکرار `task_key` نادیده گرفته می‌شود. |

**شاهد زنده این اجرا:** تسک‌های BUILDER #229 و #226 از همین Gateway Claim و گزارش‌هایشان با `ok=true,status=submitted` پذیرفته شدند. برای #229، PR گزارش #254 و PR اعمال خودکار #255 ادغام شدند، Issue با `status:done` بسته شد و تسک فرعی #256 از `AGENT_TASKS` ساخته شد. برای #226، PR گزارش #257 ادغام شد و در لحظه مشاهده Issue با `status:in-progress` در انتظار اعمال Patch بود. این شواهد نشان می‌دهد مسیر BUILDER **برای تغییرات `docs/**` قابل اجراست**، اما اعمال کد محصول هنوز باز نیست.

## ۲. گلوگاه‌ها و تفاوت‌های قابل مشاهده

1. **نبود فیلتر پروژه در Gateway:** هر Issue با پیشوند و نقش معتبر Claim می‌شود؛ تشخیص MARKET/BUILDER فقط قراردادی/متنی است. برچسب پروژه فیلتر امنیتی نیست و در فهرست برچسب‌های فعلی هم فقط برچسب‌های وضعیت دیده شد.
2. **Skill عمدتاً درآمد/بازارسنجی‌محور است:** الزام `outcome_stage` و `revenue_link` برای همه تسک‌ها اعمال می‌شود و مرحله بومی برای «ساخت سایت/انتشار» وجود ندارد. تا تکمیل قرارداد، تسک‌های BUILDER باید از `outcome_stage: infrastructure` و توضیح صریح گره درآمدی استفاده کنند.
3. **Allowlist و Workflow مانع کد Builder:** `website-builder/**` نه در `auto` است نه `review` و در `paths` فیلتر PR Workflow `.github/workflows/agent-report.yml` هم نیست. تنها مسیر خودکار `docs/**` است؛ هر Patch کد محصول بدون تغییر مالک‌محور Workflow/Allowlist رد یا بی‌آزمون می‌ماند.
4. **نام‌گذاری Branch:** الگوی پیشنهادی طرح `agent/builder/...` پیاده‌سازی نشده؛ اسکریپت‌ها فعلاً `agent-reports/...` و `agent-apply/...` می‌سازند. تا تغییر مالک‌محور، همین نام‌ها واقعیت است.
5. **وابستگی Jobها و خطای Apply:** `publish_tasks` به موفقیت `apply` نیاز دارد؛ اگر Patch رد شود یا Apply شکست بخورد، انتشار تسک‌های همان گزارش و بسته‌شدن Issue ممکن است متوقف/معلق بماند (وضعیت `in-progress`). این رفتار باید در تغییرات آینده با مجوز مالک مقاوم‌سازی شود.
6. **ناسازگاری سقف تسک:** `scripts/publish_agent_tasks.py` سقف را ۲ تسک اعتبارسنجی می‌کند و صورت تسک #228 نیز «حداکثر دو» است، اما `docs/scale-readiness.md` از سقف ۳ می‌گوید. ملاک عملی فعلی **۲** است.
7. **سقف اسکن و نرخ:** Gateway حداکثر ۱۰۰۰ Issue اخیر را اسکن می‌کند و برای هر عملیات/IP سقف ۲۰۰ درخواست در ۱۰ دقیقه دارد؛ صف بزرگ یا IP مشترک می‌تواند تأخیر/429 ایجاد کند.
8. **تفاوت نسخه Skill:** URL خام ورودی در این اجرا نسخه `2.0.0` داد، در حالی که Clone مخزن `3.3.0` بود. باید همگام‌سازی/کش Raw بررسی شود؛ تغییر آن خارج از مجوز این تسک است.

## ۳. قرارداد حداقلی BUILDER (بدون Gateway دوم یا Skill دوم)

**اصل:** Gateway و Skill مشترک فعلی حفظ می‌شوند؛ تمایز فقط با قرارداد Issue و رفتار ایجنت است و مسیر MARKET دست‌نخورده می‌ماند.

### ۳.۱ قرارداد Issue
- **عنوان:** `[AGENT-TASK] [BUILDER] <عنوان روشن>`؛ تسک‌های MARKET بدون نیاز به تغییر فرمت قبلی ادامه می‌دهند (افزودن `[MARKET]` اختیاری و ناسازگارکننده نیست).
- **بدنه الزامی:** `## Agent role` با نقش `builder-*`؛ خط `Project type: BUILDER`؛ `Parent issue`؛ `Task key`؛ `Priority: P0..P3`؛ `Outcome stage` از فهرست مجاز (برای زیرساخت Builder معمولاً `infrastructure`)؛ `Link to first revenue` که گره/مانع درآمدی را نام ببرد؛ `Objective` که با `Project type: BUILDER` شروع شود؛ `Scope`، `Deliverables`، `Acceptance criteria`، `Constraints`؛ نشانگرهای `<!-- MVE_TASK_KEY: ... -->` و `<!-- MVE_DEPENDS_ON: ... -->`.
- **ممنوعیت داده:** هیچ Secret، توکن، شناسه خصوصی، اطلاعات تماس یا داده واقعی مشتری در Issue، گزارش، PR یا لاگ عمومی نباشد.

### ۳.۲ قرارداد مسیر و اعمال
- تا تغییر مالک‌محور Allowlist و Workflow: تحویل مستندات فقط زیر `docs/**` (سطح `auto`)؛ مسیرهای `review` فقط با آگاهی از نیاز به تأیید مالک؛ **`website-builder/**` و مسیرهای `denied` ممنوع‌اند**.
- Patch فقط یک بلوک `AGENT_APPLY`، Unified Diff کامل و سازگار با `main`، حداکثر ۸ فایل، ۲۴٬۵۷۶ بایت Patch و ۱۶٬۳۸۴ کاراکتر افزوده.
- Branch فعلی را Workflow می‌سازد؛ الگوی آینده `agent/builder/<issue>-<short-name>` فقط پس از تغییر مالک‌محور Workflow قابل استفاده است.

### ۳.۳ قرارداد گزارش و AGENT_TASKS
- گزارش فارسی، حداکثر ۴۵KB UTF-8، شامل TASK/Issue، `AGENT_UID`، `AGENT_ROLE`، خط دقیق `STATUS: completed|partial|blocked`، خلاصه، شواهد با لینک مستقیم، تفکیک واقعیت/برداشت، نامعلوم‌ها، نتیجه معیارهای پذیرش و گام بعدی.
- حداکثر یک `AGENT_APPLY` (اگر تغییر لازم است) قبل از دقیقاً یک `AGENT_TASKS` با `schema_version: 3`.
- حداکثر ۲ تسک فرعی؛ `title` با `[BUILDER] ` شروع شود (ناشر خودش `[AGENT-TASK] ` را اضافه می‌کند)؛ `objective` شامل `Project type: BUILDER`؛ `task_key` یکتا و kebab-case؛ `depends_on` فقط کلید موجود یا تسک قبلی همین گزارش؛ `outcome_stage` مجاز؛ `revenue_link` روشن؛ نقش‌ها `builder-*`؛ تسک تکراری یا فقط وابسته به مجوز مالک ساخته نشود.

### ۳.۴ جداسازی از MARKET
- هیچ تسک BUILDER مسیرها، Workflow، گزارش‌ها یا تسک‌های MARKET را تغییر نمی‌دهد و هیچ تسک MARKET را بازنویسی نمی‌کند.
- تغییرهای آینده Skill/Gateway/Workflow فقط با مجوز صریح مالک و همراه با آزمون سازگاری MARKET انجام می‌شود؛ در این ممیزی هیچ‌کدام تغییر نکرد.

## ۴. آزمون‌های لازم پیش از واگذاری کد BUILDER

| آزمون | هدف | وضعیت فعلی |
|---|---|---|
| Claim و Submit واقعی یک BUILDER docs-only | سازگاری Gateway/Skill/Report | مشاهده موفق روی #229 و #226 |
| اعمال خودکار Patch در `docs/**` | بستن چرخه تا `status:done` | مشاهده موفق روی #229 (PR #254/#255) |
| رد Patch در مسیر `website-builder/**` یا فایل محافظت‌شده | اثبات Allowlist | باید به‌صورت آزمون منفی خودکار بررسی شود؛ در کد فعلی پیش‌بینی شده اما آزمون زنده اجرا نشد |
| Patch بزرگ‌تر از سقف، Binary/Rename یا دو بلوک Apply | امنیت اعمال تغییر | نیازمند آزمون واحد در `tests/**` با تأیید مالک |
| تسک بدون `[BUILDER]` یا بدون `Project type: BUILDER` | جلوگیری از اختلاط پروژه | قرارداد متنی؛ اعتبارسنج خودکار Gateway وجود ندارد و باید در تست قرارداد/آینده افزوده شود |
| گزارش بدون STATUS یا با AGENT_TASKS نامعتبر/بیش از ۲ تسک | رفتار آرشیو/عدم انتشار | در کد publisher کنترل می‌شود؛ آزمون موجود باید گسترش یابد |
| وابستگی حل‌نشده و `task_key` تکراری | جلوگیری از Claim زودهنگام/تکرار | در کد publisher پیاده‌سازی شده؛ نیازمند آزمون رگرسیون |
| عدم تغییر جریان MARKET | حفظ بازارسنجی | باید با تسک/گزارش آزمایشی MARKET و تست‌های موجود تأیید شود |

**گام‌های نیازمند مجوز مالک (اجرا نشده):** افزودن `website-builder/**` به Allowlist/Workflow با سطح بازبینی محافظه‌کارانه؛ افزودن دستورالعمل BUILDER به Skill مشترک؛ همگام‌سازی نسخه Raw Skill؛ اصلاح ناسازگاری سقف ۲/۳؛ مقاوم‌سازی خطای Apply؛ افزودن نام‌گذاری Branch اختصاصی در صورت نیاز.

## ۵. نتیجه معیارهای پذیرش

| معیار | وضعیت | شاهد |
|---|---|---|
| Gateway دوم یا Skill دوم پیشنهاد/ساخته نشود | برآورده | بخش ۳؛ فقط Gateway/Skill مشترک حفظ و قرارداد پیشنهاد شد |
| مسیر MARKET بدون تغییر باقی بماند | برآورده | هیچ فایلی تغییر نکرد جز سند `docs/`؛ قرارداد MARKET را بازنویسی نمی‌کند |
| گلوگاه‌های فعلی و تست‌های لازم دقیق فهرست شوند | برآورده | بخش‌های ۲ و ۴ با شواهد کد و مشاهده زنده |
| هیچ فایل محافظت‌شده‌ای تغییر نکند | برآورده | فقط سند جدید زیر `docs/**` پیشنهاد شد؛ Gateway/Skill/Workflow/Allowlist/Migration دست‌نخورده‌اند |
