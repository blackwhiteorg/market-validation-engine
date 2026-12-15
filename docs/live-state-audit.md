# ممیزی فقط‌خواندنی وضعیت واقعی دامنه‌ها، Gateway و مخزن

**نوع سند:** خروجی فاز ۰ (BUILDER) — Issue #225  
**زمان بررسی:** 2026-12-15 حدود 17:25–17:26 UTC  
**روش:** DNS عمومی (`dig`)، اتصال TCP/HTTP/TLS، GitHub API/محتوای خام، درخواست‌های فقط‌خواندنی GET/OPTIONS/HEAD. هیچ رکورد DNS، Secret، حساب، فایل، Workflow، Migration یا Issue تغییر نکرد و هیچ Deploy/انتشار انجام نشد.

## ۱. جدول جمع‌بندی (Confirmed / Unconfirmed / Blocked)

| موضوع | وضعیت | شاهد |
|---|---|---|
| Authoritative DNS دامنه `chabooksaz.ir` | **Confirmed** | پاسخ authoritative از `b.ns.arvancdn.ir` با پرچم `aa`؛ NSها: `b.ns.arvancdn.ir` و `v.ns.arvancdn.ir`؛ SOA: `hostmaster.arvancloud.ir` |
| رکورد A دامنه `ai.chabooksaz.ir` | **Confirmed** | پاسخ authoritative: `ai.chabooksaz.ir. 3600 IN A 46.249.107.224` |
| رکورد A دامنه `sites.chabooksaz.ir` | **Confirmed** | پاسخ authoritative: `sites.chabooksaz.ir. 3600 IN A 46.249.107.224` |
| AAAA و CNAME دو نام | **Confirmed (پاسخ خالی)** | در پاسخ authoritative برای هر دو نام AAAA و CNAME خالی بود؛ یعنی رکورد A مستقیم ثبت شده و CNAME/AAAA در پاسخ دیده نشد |
| اتصال TCP پورت‌های 80 و 443 به `46.249.107.224` | **Blocked/Timeout از این Runtime** | تلاش `curl` HTTP/HTTPS هر دو نام و تست `/dev/tcp` هر دو پورت پس از ۸–۱۵ ثانیه Timeout شدند |
| گواهی TLS و پاسخ HTTP سایت‌ها | **Unconfirmed** | به‌دلیل Timeout اتصال، `openssl s_client` گواهی نگرفت؛ نمی‌توان گفت سرویس خاموش است یا از این Runtime/منطقه مسدود شده است |
| دسترسی HTTPS به پروژه Supabase | **Confirmed (پاسخ HTTP)** | درخواست به `https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/...` از Cloudflare پاسخ گرفت؛ هدرها `server: cloudflare`، `sb-project-ref: hypvkvewzzbwnqoqokdx`، `x-served-by: supabase-edge-runtime` |
| پاسخ GET دو Function | **Confirmed** | Gateway: HTTP 405 با JSON `{"ok":false,"error":"method_not_allowed"}`؛ lead-capture: HTTP 405 با همان JSON |
| پاسخ OPTIONS تابع lead-capture | **Confirmed** | HTTP 204، `access-control-allow-origin: *`، `cache-control: no-store` |
| پاسخ OPTIONS تابع Gateway | **Confirmed (تناقض با کد مخزن)** | در دو تلاش 17:25:09 و 17:25:33 UTC پاسخ HTTP 500 با `sb-error-code: EDGE_FUNCTION_ERROR` و بدنه `Internal Server Error` بود؛ کد مخزن برای OPTIONS پاسخ 204 تعریف کرده است |
| عملکرد POST Gateway | **Confirmed (مشاهده در همین اجرا)** | Claim و Submit تسک‌های BUILDER در همین تاریخ با پاسخ موفق Gateway انجام شد؛ جزئیات Ticket/Secret ثبت نشد |
| نسخه زنده Functionها | **Blocked/Unconfirmed** | هدر عمومی نسخه کد Function را نشان نمی‌دهد (`sb-gateway-version: 1` مربوط به Supabase Edge Gateway است)؛ دسترسی مدیریتی Supabase در این نوبت وجود نداشت |
| نسخه Skill در مخزن | **Confirmed** | `SKILL.md` و `EXECUTION.md` هر دو نسخه `3.3.0`؛ دریافت مستقیم خام در 17:26 UTC نسخه 3.3.0 داد |
| Allowlist و Workflow | **Confirmed (بدون تغییر نسبت به ممیزی فاز ۰)** | `website-builder/**` در Allowlist نیست؛ `auto` فقط `docs/**`؛ فیلتر `paths` Workflow فایل `website-builder/**` را ندارد |
| برچسب‌های پروژه | **Confirmed (وجود ندارند)** | برچسب‌های موجود فقط عمومی/وضعیت‌اند؛ `project:market` و `project:builder` دیده نشد |
| حفاظت Branch اصلی | **Confirmed در API عمومی** | `GET /branches/main` مقدار `protected: false` و `GET /rulesets` آرایه خالی داد؛ Rulesetهای سازمانی با دسترسی مدیریتی باید جدا بررسی شوند |

## ۲. تفکیک DNS از سلامت سرویس

- **DNS قطعی است:** Nameserverهای authoritative دامنه `chabooksaz.ir` روی ArvanCloud (`b.ns.arvancdn.ir` و `v.ns.arvancdn.ir`) هستند و پاسخ `aa` برای هر دو نام `ai.chabooksaz.ir` و `sites.chabooksaz.ir` رکورد A مستقیم `46.249.107.224` با TTL 3600 می‌دهد. این نتیجه فقط «وجود و مقصد DNS» را ثابت می‌کند، نه سلامت سرویس یا مالکیت مقصد.
- **HTTP/TLS نامعلوم است:** از این Runtime، اتصال TCP به IP مقصد روی پورت‌های 80 و 443 برقرار نشد و `curl` برای `http://` و `https://` هر دو نام Timeout شد. بنابراین گواهی TLS، تطابق Host/SNI، ریدایرکت HTTP→HTTPS، کد وضعیت و محتوای صفحه تأیید نشد. علت ممکن است محدودیت خروجی Runtime، فیلتر منطقه‌ای یا وضعیت سرویس باشد و بدون شاهد نباید هیچ‌یک را قطعی دانست.
- برای تأیید نهایی TLS/HTTP باید از شبکه دیگر یا پنل ArvanCloud/میزبان مقصد بررسی شود و شواهد زمان‌دار ثبت شود.

## ۳. وضعیت زنده Supabase و مقایسه با کد مخزن

- **دسترسی‌پذیر است:** هر دو Function روی پروژه `hypvkvewzzbwnqoqokdx` از دامنه `supabase.co` پاسخ HTTP دادند؛ GET هر دو 405 `method_not_allowed` برگرداند که با منطق «فقط POST» در کد مخزن سازگار است.
- **تناقض OPTIONS Gateway:** کد مخزن `supabase/functions/agent-gateway/index.ts` برای `OPTIONS` پاسخ 204 تعریف می‌کند، اما پاسخ زنده در دو تلاش متوالی HTTP 500 با `EDGE_FUNCTION_ERROR` بود. این مشاهده ثابت می‌کند رفتار زنده در این مسیر با کد مخزن یکسان نیست؛ علت دقیق (نسخه مستقر متفاوت، خطای Runtime/Deno یا موقت) بدون لاگ مدیریتی نامعلوم است. این یافته برای مسیر CORS مرورگری مهم است و باید مالک آن را بررسی کند.
- **lead-capture OPTIONS سالم بود:** پاسخ 204 و هدرهای CORS مطابق انتظار بود؛ GET 405 بود.
- **نسخه Function نامعلوم است:** پاسخ‌های عمومی شماره نسخه کد را افشا نمی‌کنند و هدر `sb-gateway-version` نسخه لایه Supabase Gateway است، نه نسخه تابع. بدون دسترسی امن مدیریتی، تطبیق بایت‌به‌بایت Function مستقر با مخزن ممکن نیست؛ هیچ Secret یا توکنی برای این بررسی استفاده یا چاپ نشد.
- **مسیر POST سالم مشاهده شد:** Claim/Submit چند تسک BUILDER در همین اجرا پاسخ موفق داد؛ این با کد مخزن سازگار است اما نسخه دقیق را اثبات نمی‌کند.

## ۴. تطبیق مخزن و Issueها با ممیزی فاز صفر

| مورد | ممیزی فاز صفر | وضعیت مشاهده‌شده 2026-12-15 |
|---|---|---|
| Skill | 3.3.0؛ نبود قرارداد بومی BUILDER | همچنان 3.3.0 و بدون قرارداد بومی؛ قرارداد BUILDER در `docs/builder-agent-pipeline-audit.md` مستند شد. تفاوت نسخه 2.0.0 که در یک گزارش قبلی از ابزار خواندن URL دیده شده بود، با دریافت مستقیم خام تکرار نشد و اکنون 3.3.0 است |
| Allowlist | فقط `docs/**` خودکار؛ `website-builder/**` رد | بدون تغییر؛ `website-builder/**` همچنان خارج از Allowlist است |
| Workflow PR paths | `website-builder/**` پوشش داده نمی‌شود | بدون تغییر؛ همچنان پوشش داده نمی‌شود |
| برچسب‌های پروژه | `project:market` و `project:builder` وجود نداشتند | همچنان وجود ندارند؛ برچسب‌های `status:*` و `apply:needs-owner` موجودند |
| Branch اصلی | `protected: false` گزارش شد؛ Ruleset نامشخص | API عمومی همچنان `protected: false` و `rulesets: []` می‌دهد؛ بررسی Ruleset سازمانی نیازمند دسترسی مدیریتی است |
| Issueهای BUILDER | در آن زمان تسک BUILDER فعال دیده نشد | اکنون تسک‌های BUILDER وجود دارند و برخی اسناد تحویلی روی `main` هستند: `docs/security-threat-model.md`، `docs/platform-cost-evaluation.md`، `docs/builder-agent-pipeline-audit.md` و `docs/cost-and-logging-guardrails.md` با HTTP 200 |
| اسناد/آزمون خارج از main | — | `docs/builder-contract-test-plan.md` و `tests/test_builder_contract.py` هنوز روی `main` نیستند (404) چون PR #266 در رده `review` منتظر تأیید مالک است |
| DNS | وجود رکورد و مقصد نامشخص بود | اکنون NS، SOA و رکورد A هر دو نام قطعی است؛ TLS/HTTP همچنان نامعلوم است |
| Supabase | وضعیت زنده تأیید نشد | دسترسی‌پذیری HTTP و پاسخ GET/POST/OPTIONS مشاهده شد؛ نسخه کد همچنان نامعلوم و تناقض OPTIONS Gateway ثبت شد |

## ۵. موارد نیازمند مالک یا دسترسی مدیریتی

1. بررسی پنل ArvanCloud برای Zone، رکوردهای واقعی، CAA/TXT، تنظیمات TLS/HTTPS و ریدایرکت؛ هیچ رکوردی تغییر نکند.
2. بررسی HTTP/TLS از شبکه دیگر برای تشخیص محدودیت خروجی این Runtime از خرابی سرویس.
3. بررسی داشبورد Supabase برای وضعیت پروژه، نسخه مستقر `agent-gateway` و `lead-capture`، لاگ خطای OPTIONS و تطبیق کد مستقر با مخزن؛ هیچ Secret منتشر نشود.
4. بررسی Rulesetهای سازمانی GitHub با دسترسی مدیریتی و تصمیم درباره حفاظت `main`.
5. بررسی و در صورت تأیید ادغام PR #266 (آزمون‌های قرارداد BUILDER) و تصمیم درباره افزودن `website-builder/**` به Allowlist/Workflow در آینده.

## ۶. وضعیت معیارهای پذیرش

| معیار | وضعیت | شاهد |
|---|---|---|
| هیچ عملیات نوشتنی انجام نشده باشد | برآورده | فقط `dig`/`curl` GET-HEAD-OPTIONS/`openssl`/GitHub API خواندنی؛ هیچ DNS، Secret، Issue، فایل، Workflow یا Migration تغییر نکرد |
| هر نتیجه DNS با منبع/زمان/نوع رکورد مستند باشد | برآورده | بخش ۱ و ۲؛ authoritative NS زمان 17:25 UTC، نوع A با TTL 3600، پاسخ خالی AAAA/CNAME |
| وضعیت Supabase از کد GitHub جدا گزارش شود | برآورده | بخش ۳؛ پاسخ‌های زنده جدا از کد مخزن و تناقض OPTIONS صریح ثبت شد |
| موارد فاقد دسترسی به‌عنوان نامعلوم گزارش شوند | برآورده | TLS/HTTP سایت‌ها، نسخه Function و Ruleset سازمانی به‌صراحت Unconfirmed/Blocked ثبت شدند |
