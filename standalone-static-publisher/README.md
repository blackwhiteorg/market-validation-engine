# ChatGPT Static Publisher

محصول مستقل و کوچک برای انتشار **یک فایل HTML مستقل** (`index.html` با CSS و JS درونی) که کاربر در ChatGPT ساخته است.

کاربر HTML را در یک صفحه فارسی می‌چسباند یا بارگذاری می‌کند، دکمه «انتشار» را می‌زند، Worker فایل را اعتبارسنجی و در **Supabase Storage** (پروژه موجود `market-agent-gateway`، Bucket خصوصی و اختصاصی `chatgpt-static-publisher-sites`) ذخیره می‌کند و یک URL عمومی روی Origin محتوا برمی‌گرداند.

این پوشه (`standalone-static-publisher/**`) کاملاً مستقل است و به `website-builder/**`، `sites/**`، `supabase/**`، جدول‌ها/مهاجرت‌ها/Policyهای موجود، Gateway قبلی، D1، GitHub Pages یا Skill مشترک وابسته نیست.

> **تصمیم مالک (۲۰۲۶-۱۲-۲۲):** Cloudflare R2 منتفی است (خطای فعال‌سازی و نیاز به کارت بانکی). ذخیره‌سازی به Supabase Storage در همان پروژه موجود منتقل شد. Cloudflare Worker برای API، انتشار و سرو HTML روی Origin مستقل حفظ می‌شود. پروژه Supabase جدید ساخته نمی‌شود و هیچ Bucket/جدول/Policy موجودی تغییر نمی‌کند. جزئیات در [SUPABASE-STORAGE.md](SUPABASE-STORAGE.md).

## وضعیت

- انتقال کد Worker به Supabase Storage REST انجام شده و تست‌های محلی با mock پاس می‌شوند.
- Bucket خصوصی اختصاصی در Supabase ساخته و از طریق SELECT تأیید شده است.
- اجرای زنده GitHub Actions شماره ۶، دو Worker آزمایشی مستقل و یک Turnstile جدید ساخت و Secretهای Supabase را روی Workerها ثبت کرد.
- مرحله Deploy هر دو Worker موفق بود؛ مرحله بررسی عمومی بلافاصله پس از Deploy با HTTP 404 شکست خورد. علت دقیق هنوز مشخص نشده و انتشار واقعی یک سایت HTML هنوز آزمایش نشده است.
- این منابع آزمایشی روی شاخه مجزای تست ساخته شده‌اند؛ هیچ Worker قبلی، دامنه/DNS قبلی، Worker اصلی یا شاخه‌های `main` و `gh-pages` تغییر نکرده‌اند.
- تست‌های خودکار با mock اجرا می‌شوند و به‌تنهایی صحت اتصال زنده Storage را ثابت نمی‌کنند.

## ساختار

| فایل | نقش |
|---|---|
| `src/worker.mjs` | Worker: پنل، `POST /api/publish`، سرو `GET/HEAD /<slug>` روی Origin محتوا، آپلود/خواندن Supabase Storage |
| `src/panel.mjs` | صفحه فارسی راست‌به‌چپ، واکنش‌گرا و بدون وابستگی build |
| `test/worker.test.mjs` | تست‌های end-to-end و امنیتی با `node --test` و mock Storage |
| `test/qa.test.mjs` | تست‌های مستقل QA و رگرسیون امنیتی (Issue #941) |
| `test/storage.test.mjs` | تست‌های اختصاصی Storage: شکل درخواست، Bucket خصوصی، `x-upsert:false`، Duplicate، race دو isolate، خطاها و عدم افشای کلید |
| `test/preflight.test.mjs` | تست‌های پیش‌بررسی فقط‌خواندنی Cloudflare (بدون R2) |
| `scripts/deploy-cloudflare.mjs` | Deploy با تأیید مالک؛ Bucket Supabase را نمی‌سازد/تغییر نمی‌دهد |
| `wrangler.toml` | الگوی config برای Deploy آینده (مقادیر placeholder، بدون binding R2) |
| `.dev.vars.example` | نمونه متغیرهای محیط محلی |
| `CHATGPT_PROMPT.md` | پرامپت کوتاه برای تولید HTML در ChatGPT |
| `DEPLOYMENT.md` | جداسازی موفقیت تست محلی از نیازمندی‌های Deploy زنده |
| `SUPABASE-STORAGE.md` | گزارش تصمیم، مستندات رسمی، تنظیمات Bucket، تست‌ها و وضعیت آماده‌بودن |
| `REPORT-940.md` | گزارش تاریخی اجرای Issue #940 (دوران R2؛ با یادداشت تاریخ‌دار) |
| `QA-941.md` | گزارش تاریخی QA مستقل Issue #941 (دوران R2؛ با یادداشت تاریخ‌دار) |
| `CLOUDFLARE-PREFLIGHT.md` | گزارش تاریخی پیش‌بررسی Issue #942 (دوران R2؛ با یادداشت تاریخ‌دار) |

## اجرای تست‌ها (بدون credential)

نیاز: Node.js 18+ (اینجا با Node v24 اجرا شد). هیچ `npm install` لازم نیست.

```bash
cd standalone-static-publisher
npm test
# یا مستقیم:
node --test test/worker.test.mjs test/qa.test.mjs test/storage.test.mjs test/preflight.test.mjs
```

## اجرای محلی کل صفحه با `wrangler dev` (اختیاری)

`wrangler` باید روی سیستم نصب باشد. برای تست دستی صفحه می‌توانید در `.dev.vars` مقادیر محلی بگذارید؛ برای خواندن/نوشتن واقعی Storage به دسترسی Supabase نیاز است. تست‌های خودکار به `wrangler` یا credential وابسته نیستند.

```bash
cd standalone-static-publisher
cp .dev.vars.example .dev.vars
npx wrangler dev
```

## معماری و مدل امنیتی

### دو Origin جدا

Worker بر اساس `Host` درخواست تصمیم می‌گیرد:

1. **Origin پنل/API** (`/`, `/api/config`, `/api/publish`): فقط صفحه انتشار و API نوشتن. اینجا هیچ محتوای کاربر سرو نمی‌شود.
2. **Origin محتوا** (`GET/HEAD /<slug>`): فقط HTML منتشرشده. این Origin هیچ Cookie، نشست، Token یا API مدیریتی ندارد و هر متد دیگری (`POST` و ...) با `405` رد می‌شود.

`CONTENT_ORIGIN` باید دامنه یا پیشوند `workers.dev` متفاوت از پنل داشته باشد. اگر این جداسازی در DNS فراهم نشود، سرو محتوا روی origin پنل ممنوع است و Deploy باید `blocked` بماند (جزئیات در `DEPLOYMENT.md`).

### محافظت در برابر سوءاستفاده

- **بدون CORS برای `/api/publish`**: پاسخ هیچ هدر `Access-Control-Allow-Origin` ندارد؛ صفحه از Origin دیگری نمی‌تواند این API را فراخوانی کند.
- **Fail closed**: اگر نه `TURNSTILE_SECRET` و نه `PUBLISH_TOKEN` تنظیم نشده باشد، انتشار با `503 publishing_disabled` رد می‌شود. سرویس هیچ endpoint نوشتن ناشناس بدون کنترل ندارد.
- **Turnstile یا Token**: در محیط واقعی Turnstile استفاده می‌شود (`TURNSTILE_SECRET` + `TURNSTILE_SITE_KEY`). برای محیط محلی/اپراتور می‌توان از `PUBLISH_TOKEN` و هدر `X-Publish-Token` استفاده کرد. شکست شبکه یا timeout در بررسی Turnstile هم fail closed است.
- **محدودیت نرخ**: محدودیت درون‌حافظه‌ای بر اساس IP (`CF-Connecting-IP`) با پیش‌فرض ۱۰ انتشار در ۱۰ دقیقه. این محدودیت به‌ازای هر isolate است و باید در محیط واقعی با Cloudflare Rate Limiting/WAF کنار آن پشتیبانی شود.
- **محدودیت حجم**: حداکثر HTML برابر `512 KiB` و حداکثر بدنه درخواست برابر `528 KiB`؛ هم هدر `Content-Length` و هم در حین خواندن stream چک می‌شود. timeout خواندن بدنه ۱۵ ثانیه است.

### اعتبارسنجی ورودی

- فقط `Content-Type` برابر `application/json` (شامل `{ html, slug?, turnstileToken? }`) یا `text/html` پذیرفته می‌شود.
- HTML باید یک سند کامل شامل `<html>` باشد، NUL نداشته باشد، و فایل ZIP (`PK..`) رد می‌شود.
- `slug` اختیاری: `^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$` (۳ تا ۳۲ نویسه، حروف کوچک/عدد/خط تیره). مقدار نامعتبر با `400 invalid_slug` رد می‌شود.
- اگر `slug` ندهید، یک شناسه تصادفی ۱۲ نویسه‌ای از ۳۲ الفبا (حدود ۶۰ بیت) ساخته می‌شود.

### جلوگیری از overwrite

- پیش از هر `put`، کلید `sites/<slug>.html` با `HEAD` روی Storage چک می‌شود. اگر موجود باشد، `409 slug_taken` برگردانده می‌شود و محتوای قبلی دست نمی‌خورد. برای `slug` تصادفی هم در صورت برخورد دوباره تولید می‌شود و در نهایت `503 slug_generation_failed` برمی‌گردد.
- **سمت سرور:** آپلود با `x-upsert: false` انجام می‌شود. اگر Supabase خطای Duplicate بدهد (HTTP 409 یا HTTP 400/422 با `statusCode:"409"`/Duplicate)، برای `slug` سفارشی `409 slug_taken` و برای `slug` تصادفی تلاش مجدد با slug جدید انجام می‌شود؛ محتوای قبلی بازنویسی نمی‌شود.
- کلید در حال نوشتن در همان isolate رزرو می‌شود تا دو درخواست هم‌زمان با یک slug نتوانند هر دو از بررسی عبور کنند.

### مدل ذخیره‌سازی (Supabase Storage)

- Bucket: **خصوصی** و اختصاصی `chatgpt-static-publisher-sites` در پروژه موجود `market-agent-gateway`. هیچ دسترسی عمومی/Policy جدیدی ساخته نمی‌شود.
- کلید: `sites/<slug>.html` با نوع `text/html; charset=utf-8` و `Cache-Control: public, max-age=300`.
- آپلود: `POST {SUPABASE_URL}/storage/v1/object/{bucket}/sites/<slug>.html` با هدرهای `apikey` و `Authorization: Bearer` (فقط از Worker) و `x-upsert: false`.
- بررسی وجود: `HEAD {SUPABASE_URL}/storage/v1/object/authenticated/{bucket}/sites/<slug>.html`؛ HTTP 200 یعنی موجود، HTTP 400/404 یعنی ناموجود، سایر خطاها `503 storage_unavailable`.
- خواندن: `GET {SUPABASE_URL}/storage/v1/object/authenticated/{bucket}/sites/<slug>.html`؛ خطای ناموجود `404` و سایر خطاها `404` عمومی. هدرها/بدنه خطای Supabase هرگز به مرورگر لو نمی‌رود.
- `SUPABASE_SERVICE_ROLE_KEY` فقط در Secret محیط امن Worker است؛ در کد، لاگ، HTML، مرورگر یا مخزن قرار نمی‌گیرد و هرگز در پاسخ خطا چاپ نمی‌شود.
- اگر `SUPABASE_URL` نامعتبر/HTTPS نباشد یا Secret نباشد: publish با `503 storage_not_configured` و مسیر محتوا با `404` پاسخ می‌دهد.
- timeout هر درخواست Storage برابر ۱۰ ثانیه است.
- فقط فایل استاتیک ذخیره می‌شود؛ D1، KV، جداول یا دیتابیس دیگری استفاده نمی‌شود.

### هدرهای امنیتی محتوای منتشرشده

- `Content-Security-Policy` شامل `sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads` و **بدون `allow-same-origin`** است؛ یعنی HTML/JS کاربر در یک origin مبهم اجرا می‌شود و به Cookie، localStorage، نشست یا API دسترسی ندارد.
- `X-Content-Type-Options: nosniff`، `Referrer-Policy: no-referrer`، `Cross-Origin-Resource-Policy: same-origin`، `Permissions-Policy` محدود.
- هیچ `Set-Cookie` اضافه نمی‌شود. پاسخ‌های `404` و `405` هم همین هدرها را دارند.

## API

| متد | مسیر (روی Origin پنل) | توضیح |
|---|---|---|
| `GET` | `/` یا `/index.html` | صفحه فارسی انتشار |
| `GET` | `/api/config` | `{ turnstileSiteKey, maxHtmlBytes, contentOrigin }` |
| `POST` | `/api/publish` | بدنه JSON `{ html, slug?, turnstileToken? }` یا `text/html` + هدر `X-Publish-Token` → `201 { ok, slug, url }` |
| `GET/HEAD` | `/<slug>` روی Origin محتوا | سرو دقیق HTML ذخیره‌شده |

کدهای خطا: `400` ورودی نامعتبر (`invalid_json`, `invalid_html`, `empty_html`, `invalid_slug`, `unsupported_format`)، `401 unauthorized`، `403 turnstile_failed`، `405 method_not_allowed`، `408 request_timeout`، `409 slug_taken`، `413 request_too_large`/`html_too_large`، `415 unsupported_media_type`، `429 rate_limited`، `503 publishing_disabled`/`content_origin_not_configured`/`slug_generation_failed`/`storage_unavailable`/`storage_not_configured`.
