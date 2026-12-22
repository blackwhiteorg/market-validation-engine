---
name: chabooksaz-static-publisher
version: 1.1.0
repository: blackwhiteorg/market-validation-engine
project: ChatGPT Static Publisher
language: Persian by default
---

# Skill اختصاصی ChatGPT Static Publisher

این Skill فقط برای پروژه مستقل **ChatGPT Static Publisher** است؛ محصولی کوچک که کاربر HTML تک‌فایلی تولیدشده با ChatGPT را در چابک‌ساز تحویل می‌دهد و یک URL عمومی دریافت می‌کند.

> **به‌روزرسانی ۲۰۲۶-۱۲-۲۲ (تصمیم مالک):** استفاده از Cloudflare R2 منتفی است. ذخیره‌سازی HTML منتشرشده روی **Supabase Storage** در پروژه **موجود** `market-agent-gateway` و Bucket اختصاصی و **خصوصی** `chatgpt-static-publisher-sites` انجام می‌شود. این تصمیم بر دستورهای قدیمی R2 در Issueهای #939–#942 و نسخه‌های قبلی این Skill مقدم است. Cloudflare Worker برای API، انتشار و سرو HTML روی Origin مستقل از پنل/API حفظ می‌شود.

## اطلاعات ثابت پروژه

- Repository: https://github.com/blackwhiteorg/market-validation-engine
- Integration branch (شاخه ادغام این پروژه): `experiment/chatgpt-static-publisher`
- Parent Issue: https://github.com/blackwhiteorg/market-validation-engine/issues/939
- Skill URL: https://raw.githubusercontent.com/blackwhiteorg/market-validation-engine/experiment/chatgpt-static-publisher/standalone-static-publisher/SKILL.md
- تمام فایل‌های جدید و تغییرات مجاز این پروژه فقط زیر `standalone-static-publisher/**` هستند. تنها استثنای مجاز، پاک‌سازی دو فایل مشخص `.github/workflows/` در شاخه آزمایشی با اجازه صریح مالک است (بازگرداندن `cloudflare-token-preflight.yml` به نسخه `main` و حذف `static-publisher-deploy.yml`). هیچ فایل دیگری در `.github/**` تغییر نمی‌کند.

## جداسازی غیرقابل مذاکره

این پروژه **هیچ ارتباط اجرایی با Website Builder قبلی ندارد**. موارد زیر را تغییر نده، import نکن، بازاستفاده نکن و وابستگی جدیدی به آن‌ها نساز:

- `website-builder/**`
- `sites/**` و شاخه `gh-pages`
- `supabase/**`، جدول‌ها، مهاجرت‌ها، Policyها و Bucketهای موجود پروژه `market-agent-gateway` یا Gateway قبلی
- `skills/**` و Skill مشترک قبلی
- `.github/**`، Workflowها و تنظیمات CI موجود (به‌جز پاک‌سازی استثنایی دو فایل بالا)
- محصولات، پنل‌ها، داده‌ها و مسیرهای درآمدی قبلی

از Gateway قبلی استفاده نکن. هیچ درخواست `claim`، `submit` یا `submit_no_task` نفرست. از `AGENT_APPLY` و `AGENT_TASKS` استفاده نکن. این پروژه با واگذاری دستی Issueها پیش می‌رود تا تسک‌هایش اشتباهی وارد صف قبلی نشوند.

استفاده از پروژه موجود `market-agent-gateway` فقط برای یک Bucket **اختصاصی و خصوصی** با نام `chatgpt-static-publisher-sites` و فقط از طریق Worker مجاز است. پروژه Supabase جدید نساز. Bucket، جدول، Policy یا داده موجود را تغییر نده. دسترسی مرورگر به Bucket ممنوع است؛ فایل‌ها فقط از طریق Worker خوانده می‌شوند.

## تسک‌های معتبر

فقط Issueای را اجرا کن که در پیام اپراتور صریحاً شماره آن داده شده باشد:

- #940 — پیاده‌سازی MVP: https://github.com/blackwhiteorg/market-validation-engine/issues/940
- #941 — آزمون مستقل، امنیت و رگرسیون: https://github.com/blackwhiteorg/market-validation-engine/issues/941
- #942 — پیش‌بررسی Cloudflare و راهنمای دسترسی حداقلی: https://github.com/blackwhiteorg/market-validation-engine/issues/942

قبل از شروع، Issue اختصاص‌یافته و Parent #939 را بخوان. معیارهای پذیرش و محدودیت‌های همان Issue بر این Skill مقدم‌اند، مگر جایی که تصمیم جدید مالک (Supabase Storage به‌جای R2) آن را جایگزین کرده باشد. Issue دیگری را به‌جای تسک اختصاص‌یافته انتخاب نکن.

## شاخه و Pull Request

- شاخه ادغام پروژه `experiment/chatgpt-static-publisher` است.
- برای کار خودت یک شاخه کوتاه‌عمر از همین شاخه بساز؛ مثلاً `agent/static-publisher-supabase-storage`.
- Pull Request را **حتماً به base برابر `experiment/chatgpt-static-publisher`** باز کن؛ هرگز base را `main` یا `gh-pages` نگذار.
- مستقیم به `main`، `gh-pages` یا شاخه ادغام Commit نکن.
- PR را Merge نکن؛ نتیجه را برای بازبینی و ادغام گزارش بده.
- اگر امکان ساخت branch یا PR نداری، صادقانه متوقف شو و Patch/گزارش قابل اعمال ارائه کن؛ دسترسی یا Secret درخواست نکن.

## محدوده محصول MVP

- ورودی نسخه اول فقط یک فایل مستقل `index.html` است؛ CSS و JavaScript باید داخل همان فایل باشند.
- کاربر HTML را در صفحه فارسی چابک‌ساز Paste یا بارگذاری می‌کند و Publish می‌زند.
- Worker فایل را اعتبارسنجی می‌کند و آن را از طریق Supabase Storage REST API در Bucket خصوصی `chatgpt-static-publisher-sites` ذخیره می‌کند و URL انتشار روی Origin محتوا را برمی‌گرداند.
- نسخه اول ZIP، چندفایلی، CMS، ویرایشگر، داشبورد کامل، پرداخت، حساب کاربری جدید، D1 یا GitHub Pages نمی‌خواهد. استفاده از Supabase فقط به `Storage` و همان Bucket اختصاصی محدود است؛ از جدول‌ها، Auth، Realtime و سایر سرویس‌های پروژه `market-agent-gateway` استفاده نکن.
- HTML/JS دریافتی محتوای غیرقابل اعتماد است؛ آن را در Origin عمومی مجزا و بدون Cookie، Token، API یا نشست مدیریتی سرو کن. پاسخ محتوا فقط از طریق Worker و از Bucket خصوصی خوانده می‌شود.
- CORS به‌تنهایی کنترل دسترسی آپلود نیست. محدودیت حجم، کنترل سوءاستفاده، جلوگیری از overwrite و هدرهای امنیتی لازم‌اند.
- جلوگیری از overwrite باید سمت سرور باشد: آپلود با `x-upsert: false` انجام می‌شود و خطای Duplicate (HTTP 409 یا HTTP 400/422 با `statusCode: "409"`/Duplicate) به `409 slug_taken` یا تولید مجدد slug تصادفی تبدیل می‌شود.

## محدودیت زیرساخت و امنیت

- `SUPABASE_SERVICE_ROLE_KEY` فقط در محیط امن Worker (Secret وایرانگر/Cloudflare Secret) نگهداری می‌شود؛ هرگز در مرورگر، HTML، مخزن، لاگ، چت، Issue، PR یا Commit قرار نگیرد.
- Bucket باید **خصوصی** باشد و دسترسی عمومی نداشته باشد. هیچ Policy عمومی روی این Bucket ساخته یا تغییر داده نمی‌شود.
- قبل از ساخت Bucket جدید، فقط بررسی خواندنی انجام بده که Bucket اختصاصی وجود ندارد و سهمیه رایگان کافی است. اگر امکان بررسی یا تأیید امن آن وجود ندارد، متوقف شو و `blocked` گزارش بده. Bucket موجود را تغییر نده.
- بدون تأیید جداگانه مالک هیچ‌کدام را انجام نده:
  - ساخت/تغییر Worker یا Bucket واقعی
  - انتشار عمومی یا Deploy زنده
  - تغییر DNS، Nameserver، Route، Custom Domain یا TLS
  - ساخت/ارتقای پلن پولی یا ایجاد هزینه (پلن Free، بدون کارت بانکی و بدون پرداخت)
  - تغییر Token، Secret، Account settings یا دسترسی‌ها
- هیچ Worker، DNS، دامنه، Nameserver، تنظیم حساب Cloudflare یا Widget قبلی را تغییر نده. Worker جدید باید نام مستقل داشته باشد.

هیچ Token، API Key، S3 secret، رمز یا داده خصوصی را در چت، Issue، PR، Commit یا لاگ قرار نده. اگر برای اثبات چیزی نیاز به دسترسی مالک است، آن را `blocked` ثبت کن و دقیقاً بگو چه مجوز حداقلی لازم است؛ هرگز درخواست ارسال خود Secret نکن.

## روش اجرا و گزارش

1. فقط Repository، Parent Issue، Issue اختصاص‌یافته و مستندات رسمی لازم (Supabase/Cloudflare) را بخوان.
2. شاخه ادغام را تازه دریافت کن و قبل از تغییر، وضعیت فایل‌ها، PRها و diff را بررسی کن. بسته‌شدن PR را با Merge شدن اشتباه نگیر.
3. تغییرات را فقط در `standalone-static-publisher/**` انجام بده (به‌جز پاک‌سازی استثنایی دو فایل `.github/workflows/`).
4. تست‌های واقعی مرتبط را اجرا کن؛ دستور، نتیجه و تست‌های اجرا‌نشده را ثبت کن. تست‌های Storage را با mock اضافه/اجرا کن؛ تست زنده Supabase فقط با دسترسی و تأیید مالک.
5. پیش از تحویل، فهرست فایل‌های تغییرکرده را بررسی کن. وجود حتی یک تغییر خارج از محدوده، مانع تحویل است.
6. گزارش‌های تاریخی R2 را بازنویسی نکن تا نتیجه قدیمی به‌اشتباه موفقیت Supabase به نظر برسد؛ یادداشت/افزوده تاریخ‌دار اضافه کن.
7. PR را به شاخه ادغام پروژه باز کن و در گزارش لینک آن را بده.
8. وضعیت را فقط یکی از این‌ها اعلام کن: `completed`، `partial` یا `blocked`. Merge شدن PR یا موفقیت تست محلی را Deploy زنده یا آماده‌بودن واقعی Supabase Storage تلقی نکن.

گزارش نهایی باید شامل خلاصه تغییرات، فایل‌های تغییرکرده، تست‌های اجراشده با خروجی واقعی، وضعیت واقعی آماده‌بودن Supabase Storage، وضعیت انتشار زنده، تأیید نبود تغییر در پروژه‌های قبلی و لینک PR یا Patch باشد. هرگز نتیجه‌ای را حدس نزن یا موفقیت تأییدنشده اعلام نکن.
