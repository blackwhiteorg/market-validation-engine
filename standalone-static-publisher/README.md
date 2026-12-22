# ChatGPT Static Publisher

محصول مستقل و کوچک برای انتشار **یک فایل HTML مستقل** (`index.html` با CSS و JS درونی) که کاربر در ChatGPT ساخته است.

کاربر HTML را در یک صفحه فارسی می‌چسباند یا بارگذاری می‌کند، دکمه «انتشار» را می‌زند، Worker فایل را اعتبارسنجی و در R2 ذخیره می‌کند و یک URL عمومی برمی‌گرداند.

این پوشه (`standalone-static-publisher/**`) کاملاً مستقل است و به `website-builder/**`، `sites/**`، `supabase/**`، Gateway قبلی، D1، GitHub Pages یا Skill مشترک وابسته نیست.

## وضعیت

- پیاده‌سازی MVP و تست‌های محلی کامل است (Issue #940).
- هیچ Worker، R2 bucket، DNS، دامنه، Secret یا Deploy واقعی در این مرحله ساخته نشده است.
- همه تست‌ها بدون هیچ Cloudflare credential با R2 mock اجرا می‌شوند.

## ساختار

| فایل | نقش |
|---|---|
| `src/worker.mjs` | Worker: پنل، `POST /api/publish`، سرو `GET/HEAD /<slug>` روی origin محتوا |
| `src/panel.mjs` | صفحه فارسی راست‌به‌چپ، واکنش‌گرا و بدون وابستگی build |
| `test/worker.test.mjs` | تست‌های end-to-end و امنیتی با `node --test` و R2 mock |
| `test/qa.test.mjs` | تست‌های مستقل QA و رگرسیون امنیتی (Issue #941) |
| `wrangler.toml` | الگوی config برای Deploy آینده (مقادیر placeholder) |
| `.dev.vars.example` | نمونه متغیرهای محیط محلی |
| `CHATGPT_PROMPT.md` | پرامپت کوتاه برای تولید HTML در ChatGPT |
| `DEPLOYMENT.md` | جداسازی موفقیت تست محلی از نیازمندی‌های Deploy زنده |
| `REPORT-940.md` | گزارش اجرای Issue #940 |
| `QA-941.md` | گزارش QA مستقل و رگرسیون Issue #941 |

## اجرای تست‌ها (بدون credential)

نیاز: Node.js 18+ (اینجا با Node v24 اجرا شد). هیچ `npm install` لازم نیست.

```bash
cd standalone-static-publisher
npm test
# یا مستقیم:
node --test test/worker.test.mjs test/qa.test.mjs
```

## اجرای محلی کل صفحه با `wrangler dev` (اختیاری)

`wrangler` باید روی سیستم نصب باشد و R2 محلی شبیه‌سازی می‌شود. این حالت به حساب Cloudflare نیاز ندارد اما برای تست دستی صفحه است؛ تست‌های خودکار به آن وابسته نیستند.

```bash
cd standalone-static-publisher
cp .dev.vars.example .dev.vars
# در wrangler.toml مقدار CONTENT_ORIGIN را برای محلی روی host متفاوت با پنل بگذارید.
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
- **Fail closed**: اگر نه `TURNSTILE_SECRET` و نه `PUBLISH_TOKEN` تنظیم شده باشد، انتشار با `503 publishing_disabled` رد می‌شود. سرویس هیچ endpoint نوشتن ناشناس بدون کنترل ندارد.
- **Turnstile یا Token**: در محیط واقعی Turnstile استفاده می‌شود (`TURNSTILE_SECRET` + `TURNSTILE_SITE_KEY`). برای محیط محلی/اپراتور می‌توان از `PUBLISH_TOKEN` و هدر `X-Publish-Token` استفاده کرد. شکست شبکه یا timeout در بررسی Turnstile هم fail closed است.
- **محدودیت نرخ**: محدودیت درون‌حافظه‌ای بر اساس IP (`CF-Connecting-IP`) با پیش‌فرض ۱۰ انتشار در ۱۰ دقیقه. این محدودیت به‌ازای هر isolate است و باید در محیط واقعی با Cloudflare Rate Limiting/WAF کنار آن پشتیبانی شود.
- **محدودیت حجم**: حداکثر HTML برابر `512 KiB` و حداکثر بدنه درخواست برابر `528 KiB`؛ هم هدر `Content-Length` و هم در حین خواندن stream چک می‌شود. timeout خواندن بدنه ۱۵ ثانیه است.

### اعتبارسنجی ورودی

- فقط `Content-Type` برابر `application/json` (شامل `{ html, slug?, turnstileToken? }`) یا `text/html` پذیرفته می‌شود.
- HTML باید یک سند کامل شامل `<html>` باشد، NUL نداشته باشد، و فایل ZIP (`PK..`) رد می‌شود.
- `slug` اختیاری: `^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$` (۳ تا ۳۲ نویسه، حروف کوچک/عدد/خط تیره). مقدار نامعتبر با `400 invalid_slug` رد می‌شود.
- اگر `slug` ندهید، یک شناسه تصادفی ۱۲ نویسه‌ای از ۳۲ الفبا (حدود ۶۰ بیت) ساخته می‌شود.

### جلوگیری از overwrite

- پیش از هر `put`، کلید `sites/<slug>.html` با `head` چک می‌شود. اگر موجود باشد، `409 slug_taken` برگردانده می‌شود و محتوای قبلی دست نمی‌خورد. برای `slug` تصادفی هم در صورت برخورد دوباره تولید و در نهایت `503 slug_generation_failed` برمی‌گردد.
- کلید در حال نوشتن در همان isolate رزرو می‌شود تا دو درخواست هم‌زمان با یک slug نتوانند هر دو از بررسی عبور کنند. (بین چند isolate، R2 شرطی برای `put` ندارد؛ این پنجره باقی می‌ماند و در `QA-941.md` ثبت شده است.)

### هدرهای امنیتی محتوای منتشرشده

- `Content-Security-Policy` شامل `sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads` و **بدون `allow-same-origin`** است؛ یعنی HTML/JS کاربر در یک origin مبهم اجرا می‌شود و به Cookie، localStorage، نشست یا API دسترسی ندارد.
- `X-Content-Type-Options: nosniff`، `Referrer-Policy: no-referrer`، `Cross-Origin-Resource-Policy: same-origin`، `Permissions-Policy` محدود.
- هیچ `Set-Cookie` اضافه نمی‌شود. پاسخ‌های `404` و `405` هم همین هدرها را دارند.

### مدل ذخیره‌سازی

فقط فایل استاتیک در R2 ذخیره می‌شود (`sites/<slug>.html`). هیچ اجرای کد سمت سرور یا پردازش قالب روی HTML کاربر انجام نمی‌شود. D1، KV، Supabase یا دیتابیس دیگری استفاده نمی‌شود.

## API

| متد | مسیر (روی Origin پنل) | توضیح |
|---|---|---|
| `GET` | `/` یا `/index.html` | صفحه فارسی انتشار |
| `GET` | `/api/config` | `{ turnstileSiteKey, maxHtmlBytes, contentOrigin }` |
| `POST` | `/api/publish` | بدنه JSON `{ html, slug?, turnstileToken? }` یا `text/html` + هدر `X-Publish-Token` → `201 { ok, slug, url }` |
| `GET/HEAD` | `/<slug>` روی Origin محتوا | سرو دقیق HTML ذخیره‌شده |

کدهای خطا: `400` ورودی نامعتبر (`invalid_json`, `invalid_html`, `empty_html`, `invalid_slug`, `unsupported_format`)، `401 unauthorized`، `403 turnstile_failed`، `405 method_not_allowed`، `408 request_timeout`، `409 slug_taken`، `413 request_too_large`/`html_too_large`، `415 unsupported_media_type`، `429 rate_limited`، `503 publishing_disabled`/`content_origin_not_configured`/`storage_unavailable`.
