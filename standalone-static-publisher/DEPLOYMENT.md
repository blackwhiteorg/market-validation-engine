# راهنمای استقرار — ChatGPT Static Publisher

> **مهم (۲۰۲۶-۱۲-۲۲):** استفاده از Cloudflare R2 منتفی است. ذخیره‌سازی HTML منتشرشده در Supabase Storage، پروژه **موجود** `market-agent-gateway`، Bucket **خصوصی و اختصاصی** `chatgpt-static-publisher-sites` انجام می‌شود. موفقیت تست‌های محلی به معنی Deploy زنده یا آماده‌بودن واقعی Supabase Storage نیست. در وضعیت فعلی هیچ Worker، Bucket، DNS، Secret، دامنه یا هزینه واقعی ساخته یا تغییر نکرده و وضعیت Supabase Storage و انتشار زنده `blocked` است.

## بخش ۱ — آنچه الان واقعاً اثبات شده (محلی)

- `npm test` در `standalone-static-publisher/` با Node.js و mockهای Storage/Cloudflare اجرا می‌شود و بدون هیچ credential واقعی پاس می‌شود.
- مسیر کامل «ارسال HTML → ذخیره در Supabase Storage mock با مسیر خصوصی و `x-upsert:false` → دریافت همان HTML از URL برگشتی» تست شده است.
- تست‌های Storage: شکل درخواست آپلود/HEAD/GET، مسیر `authenticated`، Bucket پیش‌فرض، خطای config، `HEAD` با 400/404، race دو isolate، خطای Duplicate (HTTP 409 و HTTP 400/422)، تلاش مجدد slug تصادفی، خطاهای شبکه/5xx بدون افشای کلید یا متن Supabase، رد کردن ورودی نامعتبر/بزرگ بدون تماس با Storage.
- تست‌های امنیتی قبلی: درخواست نامعتبر، HTML بسیار بزرگ، slug نامعتبر، fail-closed بدون کنترل ضدسوءاستفاده، شکست Turnstile، محدودیت نرخ، تلاش برای overwrite سایت دیگر، CORS/preflight، ۴۰۴/۴۰۵/HEAD و هدرهای امنیتی.
- این تست‌ها فقط رفتار منطق Worker را با mock اثبات می‌کنند؛ رفتار واقعی Supabase Storage، Cloudflare Workers، Turnstile و DNS هنوز سنجیده نشده است.

## بخش ۲ — پیش‌نیاز Supabase Storage (قبل از Deploy؛ فقط با تأیید مالک)

1. با دسترسی فقط‌خواندنی به پروژه موجود `market-agent-gateway` بررسی کنید:
   - Bucket `chatgpt-static-publisher-sites` از قبل وجود ندارد (وجود دارد؟ توقف؛ آن را تغییر ندهید و گزارش دهید).
   - پلن پروژه Free است، سهمیه Storage/Egress کافی است و نیازی به ارتقای پلن یا پرداخت نیست.
   - Bucketهای موجود و داده‌ها دست‌نخورده می‌مانند.
2. در صورت تأیید بررسی بالا، مالک یک Bucket **خصوصی** با نام `chatgpt-static-publisher-sites` می‌سازد (Public = خاموش). هیچ Policy عمومی یا دسترسی مرورگری ساخته نمی‌شود.
3. محدودیت‌های پیشنهادی Bucket (بر اساس مستندات رسمی Supabase؛ جزئیات در `SUPABASE-STORAGE.md`):
   - Private bucket (پیش‌فرض).
   - Max file size حداقل `512 KiB` (هم‌راستا با حداکثر HTML در Worker) یا مقدار پیش‌فرض پروژه اگر بزرگ‌تر است؛ هر مقدار کمتر از 512 KiB باعث رد شدن فایل‌های مجاز می‌شود.
   - Allowed MIME types شامل `text/html` (یا بدون محدودیت MIME با اعتبارسنجی Worker).
   - پلن Free: ۱ GB Storage، ۵ GB Egress در ماه، حداکثر ۵۰ MB برای هر آپلود، حداکثر ۲ پروژه فعال.
4. Secret `SUPABASE_SERVICE_ROLE_KEY` را مالک از داشبورد Supabase (Settings → API) می‌گیرد و **فقط** با `wrangler secret put` روی هر دو Worker (پنل و محتوا) قرار می‌دهد. این کلید هرگز در مرورگر، HTML، مخزن، لاگ، چت یا فایل config قرار نمی‌گیرد. RLS را دور می‌زند و باید فقط سمت سرور/Worker بماند.
5. `SUPABASE_URL` پروژه موجود و `SUPABASE_BUCKET` (پیش‌فرض `chatgpt-static-publisher-sites`) در `[vars]` هر دو Worker تنظیم می‌شود. در وضعیت فعلی این کار انجام نشده و مقادیر واقعی در مخزن نیست.

اسکریپت `scripts/deploy-cloudflare.mjs` هیچ Bucket یا Policy در Supabase نمی‌سازد و تغییر نمی‌دهد؛ فقط در پایان QA، آبجکت‌های آزمایشی مشخص (`sites/qa-*.html`) خودش را با `DELETE` و کلید سرویس پاک می‌کند و کلید را هرگز چاپ نمی‌کند. اگر `SUPABASE_SERVICE_ROLE_KEY` یا `SUPABASE_URL` معتبر در محیط امن Deploy نباشد، اسکریپت متوقف می‌شود.

## بخش ۳ — کارهای لازم برای Deploy زنده (نیازمند تأیید جداگانه مالک)

هیچ‌کدام از موارد زیر بدون تأیید صریح مالک انجام نمی‌شود.

### 1. تصمیم درباره دو Origin

پنل/API و محتوای منتشرشده باید روی دو Origin متفاوت باشند. دو گزینه:

- **گزینه A (پیشنهادی، بدون DNS جدید):** دو Worker مجزا با نام‌های مستقل (`static-publisher-panel` و `static-publisher-content`) روی `workers.dev` با دو hostname متفاوت. یکی برای پنل/API و یکی برای محتوا. `CONTENT_ORIGIN` باید host محتوا باشد. هر دو Worker به Bucket خصوصی دسترسی دارند و هیچ Worker موجودی تغییر نمی‌کند.
- **گزینه B:** یک Custom Domain جدا برای محتوا (مثلاً `content.example.com`) و دامنه پنل جدا. نیازمند تغییر DNS/TLS و مجوز جداگانه است.

اگر نه A و نه B ممکن نباشد، Deploy باید متوقف (`blocked`) بماند؛ سرو HTML کاربر روی Origin پنل مجاز نیست.

### 2. ساخت منابع Cloudflare (Worker جدید با نام مستقل)

```bash
# در پوشه standalone-static-publisher پس از ویرایش placeholderها در wrangler.toml
npx wrangler login                  # یا استفاده از API token با حداقل دسترسی
npx wrangler deploy                 # Worker جدید با نام مستقل؛ هیچ Worker موجودی را تغییر نده
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY   # مقدار را فقط در محیط امن وارد کنید؛ در چت/فایل/لاگ نگذارید
npx wrangler secret put TURNSTILE_SECRET
```

برای هر دو Worker (پنل و محتوا) Secret `SUPABASE_SERVICE_ROLE_KEY` لازم است. مجوزهای حداقلی پیشنهادی برای API token: Workers Scripts (Edit) و Turnstile (Edit) در همان حساب، بدون دسترسی به حساب‌ها/پرداخت. R2 دیگر لازم نیست. دسترسی Supabase از داخل Worker با Service Role Key انجام می‌شود، نه API token کلادفلر.

### 3. Turnstile

- یک Widget واقعی در Cloudflare Turnstile بسازید و `TURNSTILE_SITE_KEY` را در `[vars]` و `TURNSTILE_SECRET` را به‌صورت Secret بگذارید. Widgetهای قبلی را تغییر ندهید.
- در محیط زنده `PUBLISH_TOKEN` را تنظیم نکنید (فقط برای محیط محلی/اپراتور است)؛ در غیر این صورت اگر `TURNSTILE_SECRET` هم تنظیم باشد، اول Turnstile بررسی می‌شود.
- دامنه پنل را به Widget اضافه کنید.

### 4. Rate Limiting

محدودیت درون‌حافظه‌ای Worker به‌ازای هر isolate است. در پنل Cloudflare یک قاعده Rate Limiting برای `POST /api/publish` (بر اساس IP) اضافه کنید تا پشتوانه ثابت در لبه باشد.

### 5. بررسی پس از Deploy

- یک HTML آزمایشی در صفحه منتشر کنید و URL برگشتی را باز کنید.
- بررسی کنید پاسخ `Content-Security-Policy` شامل `sandbox` بدون `allow-same-origin` باشد و `Set-Cookie` نداشته باشد.
- بررسی کنید دو Origin واقعاً متفاوت‌اند و محتوا روی Origin پنل سرو نمی‌شود.
- بررسی کنید تلاش دوم برای همان `slug` پاسخ `409` می‌دهد و سایت قبلی تغییر نکرده است.
- بررسی کنید درخواست عمومی مستقیم به Supabase Storage (بدون Worker و بدون کلید) برای همان فایل رد شود؛ یعنی Bucket خصوصی است.
- پس از تست، آبجکت‌های QA (`sites/qa-*.html`) را فقط در همان Bucket اختصاصی پاک کنید.

## محدودیت‌های شناخته‌شده این MVP

- فقط یک فایل HTML مستقل؛ ZIP و فایل‌های جانبی پشتیبانی نمی‌شوند.
- CSS/JS بیرونی (CDN) در HTML کاربر طبق CSP فقط از `https:` مجاز است؛ منابع محلی دیگری وجود ندارد.
- `sandbox` بدون `allow-same-origin` باعث می‌شود `localStorage` و Cookie در صفحه کاربر کار نکنند؛ این یک انتخاب امنیتی عمدی است.
- رکوردهای قبلی هیچ مکانیزم مدیریت/حذف در MVP ندارند.
- درخواست‌های Storage timeout ۱۰ ثانیه‌ای دارند؛ کندی یا اختلال Supabase به `503 storage_unavailable` (یا `404` در مسیر خواندن) تبدیل می‌شود.
- محدودیت نرخ درون‌حافظه‌ای است و بین isolateها مشترک نیست.
- وجود هم‌زمان دو Bucket با نام یکسان ممکن نیست؛ در صورت وجود از قبل، بدون تغییر آن متوقف شوید.
