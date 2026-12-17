# وضعیت آزمون سرتاسری واقعی: درخواست تا انتشار (#681)

تاریخ بررسی: 2026-12-17 (UTC). این سند فقط نتیجه بررسی واقعی و بدون mock و فهرست مانع‌هاست؛ هیچ داده خصوصی مشتری، Secret، Issue/PR ساختگی یا تغییر Gateway/Workflow/Migration ثبت نشده است.

## بازآزمایی تازه (2026-12-17T21:45:44Z)

مانع‌های قبلی بدون تغییر باقی هستند و شواهد read-only تازه در همین زمان ثبت شد:

- `GET https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/website-builder-api/health` → HTTP **404** با بدنه `{"code":"NOT_FOUND","message":"Requested function was not found"}`.
- `GET https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/website-builder-api/sites` → HTTP **404** با همان بدنه `NOT_FOUND`؛ یعنی Edge Function همچنان مستقر نشده و پاسخ مورد انتظار 401 برای درخواست بدون نشست هنوز دیده نمی‌شود.
- `GET https://api.github.com/repos/blackwhiteorg/market-validation-engine/contents/sites?ref=gh-pages` → HTTP **404**؛ پوشه `sites/` در `gh-pages` وجود ندارد.
- `git ls-remote origin refs/heads/gh-pages` → SHA همچنان `a41a7462def23e0eaf29a1c2821d94e8cb13b879` است و درخت آن فقط `.nojekyll`، `index.html` و `previews/**` دارد.
- `GET https://blackwhiteorg.github.io/market-validation-engine/` → HTTP **200** (پیش‌نمایش قدیمی) اما `GET .../sites/demo-corporate/` → HTTP **404**.
- `GET https://api.github.com/repos/blackwhiteorg/market-validation-engine/actions/workflows/publish-sites.yml/runs?per_page=3` → HTTP **200** با `total_count: 0` و `workflow_runs: []`؛ Workflow انتشار هنوز هیچ‌بار اجرا نشده است.

نتیجه: اجرای واقعی E2E همچنان **blocked** است و هیچ داده واقعی، mock یا Issue/PR ساختگی به‌جای نتیجه ثبت نشد. هیچ تغییر کد، Gateway، Workflow، Migration یا Secret در این بازآزمایی انجام نشد.

## نتیجه
**وضعیت: blocked (غیرقابل اجرای واقعی در محیط فعلی ایجنت).** هیچ بخشی از مسیر واقعی «ورود مشتری → ساخت سایت → ثبت درخواست → ساخت Issue → Claim ایجنت → PR → ادغام → انتشار GitHub Pages» با داده واقعی اجرا نشد؛ زیرا زیرساخت‌ها و دسترسی‌های لازم در دسترس نیستند. برای جلوگیری از ارائه شاهد ساختگی یا mock به‌عنوان نتیجه واقعی، فقط بررسی‌های read-only عمومی ثبت شده است.

## شواهد واقعی (read-only)
1. **Edge Function زنده در دسترس نیست:** درخواست `GET https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/website-builder-api/sites` پاسخ HTTP 404 با بدنه `{"code":"NOT_FOUND","message":"Requested function was not found"}` داد. بنابراین ورود واقعی پنل، ساخت سایت و ثبت درخواست از API مستقر ممکن نیست.
2. **انتشار سایت‌ها روی GitHub Pages فعال نشده:** `GET https://blackwhiteorg.github.io/market-validation-engine/` پاسخ HTTP 200 دارد (پیش‌نمایش قدیمی)، اما `GET .../sites/demo-corporate/` پاسخ HTTP 404 داد.
3. **شاخه `gh-pages` پوشه `sites` ندارد:** `GET https://api.github.com/repos/blackwhiteorg/market-validation-engine/contents/sites?ref=gh-pages` پاسخ HTTP 404 داد.
4. **Workflow انتشار هرگز اجرا نشده:** `GET https://api.github.com/repos/blackwhiteorg/market-validation-engine/actions/workflows/publish-sites.yml/runs?per_page=3` پاسخ HTTP 200 با `total_count: 0` داد. فایل `.github/workflows/publish-sites.yml` در `main` وجود دارد و با push مسیر `sites/**` یا `workflow_dispatch` همگام‌سازی را انجام می‌دهد.
5. **دسترسی نوشتن GitHub و نشست Supabase Auth در اختیار ایجنت نیست:** نه توکن GitHub برای ساخت Issue/PR/شاخه یا اجرای Workflow وجود دارد و نه حساب آزمایشی/نشست Supabase Auth برای ورود واقعی از پنل. همچنین ساخت Issue از پنل به Gateway/پنل مستقر و API زنده وابسته است.
6. **پوشه‌های سایت روی `main` موجودند اما منتشر نشده‌اند:** `sites/demo-corporate`، `sites/demo-catalog` و `sites/demo-shop` در درخت `main` هستند، ولی در `gh-pages` نیستند.

## نگاشت معیارهای پذیرش
- ردیابی یک درخواست واقعی از پنل تا URL منتشرشده: **blocked** (API مستقر نیست، نشست واقعی و دسترسی GitHub نیست).
- ساخت Issue با نشانگرهای BUILDER و `site_ref` غیرحساس: **blocked** (نیازمند ثبت درخواست واقعی و دسترسی Issue).
- تغییر ایجنت فقط در `sites/<site_ref>/` و PR با ادغام خودکار: **blocked** (نیازمند Issue واقعی، PR و دسترسی GitHub/CI).
- پاسخ HTTPS 200 و محتوای سایت روی GitHub Pages: **blocked** (شاخه `gh-pages` فاقد `sites/` و Workflow اجرا نشده).
- نبود PII/Secret در GitHub: در این بررسی فقط read-only انجام شد و هیچ داده‌ای ارسال نشد؛ **pending** برای اجرای واقعی.
- ثبت صادقانه مانع‌ها: **انجام شد** (همین سند).

## گام‌به‌گام اجرای واقعی پس از رفع مانع‌ها
1. استقرار Edge Function `website-builder-api` و Migrationهای مرتبط روی پروژه Supabase هدف و تأیید پاسخ احراز‌نشده `GET /functions/v1/website-builder-api/sites` با کد 401 (نه 404).
2. ساخت یک حساب آزمایشی غیرحساس با Supabase Auth و ورود واقعی از پنل؛ ثبت ایمیل/رمز فقط در ابزار مدیریت Secret و نه در Issue/گزارش/ریپو.
3. اجرای دستی Workflow «Publish user sites to GitHub Pages» یا push مجاز مسیر `sites/**` و تأیید وجود `sites/demo-*` در `gh-pages` (در صورت نیاز با دسترسی نگه‌دارنده).
4. ساخت سایت آزمایشی با `site_type=corporate` یا `shop` از پنل، ثبت یک درخواست با متن غیرحساس و بررسی Issue ساخته‌شده شامل `[AGENT-TASK] [BUILDER]` و `MVE_SITE_REF`.
5. Claim واقعی ایجنت از Gateway، تغییر فقط در `sites/<site_ref>/`، ساخت PR و بررسی اجرای CI و ادغام خودکار مجاز.
6. بررسی `https://blackwhiteorg.github.io/market-validation-engine/sites/<site_ref>/` با HTTPS/کد 200/محتوای درست و ثبت لینک Issue، PR، Commit، Run و URL در گزارش نهایی.
7. بازرسی نبود PII/Secret در Issue، PR، Commitها و گزارش؛ در صورت شکست هر گام، ثبت `blocked` همان گام با شاهد.
