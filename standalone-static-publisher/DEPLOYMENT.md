# راهنمای استقرار — ChatGPT Static Publisher

> **مهم:** موفقیت تست‌های محلی به معنی Deploy زنده نیست. در Issue #940 هیچ Worker، R2 bucket، DNS، Secret، دامنه یا هزینه واقعی ساخته یا تغییر نکرده است. این سند فقط مرحله محلی اثبات‌شده و مرحله بعدی Deploy با تأیید مالک را از هم جدا می‌کند.

## بخش ۱ — آنچه الان واقعاً اثبات شده (محلی)

- `npm test` در `standalone-static-publisher/` با Node.js و R2 mock اجرا می‌شود و بدون هیچ Cloudflare credential پاس می‌شود.
- مسیر کامل «ارسال HTML → ذخیره در R2 mock → دریافت همان HTML از URL برگشتی» تست شده است.
- تست‌های امنیتی: درخواست نامعتبر، HTML بسیار بزرگ، slug نامعتبر، fail-closed بدون کنترل ضدسوءاستفاده، شکست Turnstile، محدودیت نرخ، تلاش برای overwrite سایت دیگر، CORS/preflight، ۴۰۴/۴۰۵/HEAD و هدرهای امنیتی.
- این تست‌ها فقط رفتار منطق Worker را با یک mock اثبات می‌کنند؛ رفتار واقعی Cloudflare R2 و Turnstile و DNS هنوز سنجیده نشده است.

## بخش ۲ — کارهای لازم برای Deploy زنده (نیازمند تأیید جداگانه مالک)

هیچ‌کدام از موارد زیر بدون تأیید صریح مالک انجام نمی‌شود.

### 1. تصمیم درباره دو Origin

پنل/API و محتوای منتشرشده باید روی دو Origin متفاوت باشند. دو گزینه:

- **گزینه A (پیشنهادی، بدون DNS جدید):** دو Worker مجزا با دو `workers.dev` subdomain یا یک Worker روی دو host متفاوت. یکی برای پنل/API و یکی برای محتوا. `CONTENT_ORIGIN` باید host محتوا باشد. Worker فعلی چون بر اساس `Host` تصمیم می‌گیرد، اگر نمونه دوم با نام/روت متفاوت deploy شود، باید فقط مسیر محتوا را در دسترس داشته باشد؛ در غیر این صورت `CONTENT_ORIGIN` را به Worker پنل ندهید.
- **گزینه B:** یک Custom Domain جدا برای محتوا (مثلاً `content.example.com`) و دامنه پنل جدا. نیازمند تغییر DNS/TLS و مجوز جداگانه است.

اگر نه A و نه B ممکن نباشد، Deploy باید متوقف (`blocked`) بماند؛ سرو HTML کاربر روی Origin پنل مجاز نیست.

### 2. ساخت منابع Cloudflare

```bash
# در پوشه standalone-static-publisher پس از ویرایش placeholderها در wrangler.toml
npx wrangler login                  # یا استفاده از API token با حداقل دسترسی
npx wrangler r2 bucket create <bucket-name>
npx wrangler secret put TURNSTILE_SECRET   # مقدار را در Dashboard/Turnstile بگیرید؛ در چت/فایل نگذارید
npx wrangler deploy
```

مجوزهای حداقلی پیشنهادی برای API token: Workers Scripts (Edit) و R2 Storage (Edit) در همان حساب، بدون دسترسی به حساب‌ها/پرداخت.

### 3. Turnstile

- یک Widget واقعی در Cloudflare Turnstile بسازید و `TURNSTILE_SITE_KEY` را در `[vars]` و `TURNSTILE_SECRET` را به‌صورت Secret بگذارید.
- در محیط زنده `PUBLISH_TOKEN` را تنظیم نکنید (فقط برای محیط محلی/اپراتور است)؛ در غیر این صورت اگر `TURNSTILE_SECRET` هم تنظیم باشد، اول Turnstile بررسی می‌شود.
- دامنه پنل را به Widget اضافه کنید.

### 4. Rate Limiting

محدودیت درون‌حافظه‌ای Worker به‌ازای هر isolate است. در پنل Cloudflare یک قاعده Rate Limiting برای `POST /api/publish` (بر اساس IP) اضافه کنید تا پشتوانه ثابت در لبه باشد.

### 5. بررسی پس از Deploy

- یک HTML آزمایشی در صفحه منتشر کنید و URL برگشتی را باز کنید.
- بررسی کنید پاسخ `Content-Security-Policy` شامل `sandbox` بدون `allow-same-origin` باشد و `Set-Cookie` نداشته باشد.
- بررسی کنید دو Origin واقعاً متفاوت‌اند و محتوا روی Origin پنل سرو نمی‌شود.
- بررسی کنید تلاش دوم برای همان `slug` پاسخ `409` می‌دهد و سایت قبلی تغییر نکرده است.

## محدودیت‌های شناخته‌شده این MVP

- فقط یک فایل HTML مستقل؛ ZIP و فایل‌های جانبی پشتیبانی نمی‌شوند.
- CSS/JS بیرونی (CDN) در HTML کاربر طبق CSP فقط از `https:` مجاز است؛ منابع محلی دیگری وجود ندارد.
- `sandbox` بدون `allow-same-origin` باعث می‌شود `localStorage` و Cookie در صفحه کاربر کار نکنند؛ این یک انتخاب امنیتی عمدی است.
- رکوردهای قبلی هیچ مکانیزم مدیریت/حذف در MVP ندارند.
- `onlyIf` شرطی R2 برای جلوگیری از overwrite هم‌زمان استفاده نشده؛ بررسی `head` + `put` در سناریوی نادر هم‌زمانی دو درخواست با یک `slug` ممکن است آخرین نوشتن برنده شود. اگر این ریسک مهم است، در گام بعدی می‌توان از `onlyIf` یا کلید تصادفی اجباری استفاده کرد.
