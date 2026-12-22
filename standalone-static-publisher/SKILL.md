---
name: chabooksaz-static-publisher
version: 1.0.0
repository: blackwhiteorg/market-validation-engine
project: ChatGPT Static Publisher
language: Persian by default
---

# Skill اختصاصی ChatGPT Static Publisher

این Skill فقط برای پروژه مستقل **ChatGPT Static Publisher** است؛ محصولی کوچک که کاربر HTML تک‌فایلی تولیدشده با ChatGPT را در چابک‌ساز تحویل می‌دهد و یک URL عمومی دریافت می‌کند.

## اطلاعات ثابت پروژه

- Repository: https://github.com/blackwhiteorg/market-validation-engine
- Integration branch (شاخه ادغام این پروژه): `experiment/chatgpt-static-publisher`
- Parent Issue: https://github.com/blackwhiteorg/market-validation-engine/issues/939
- Skill URL: https://raw.githubusercontent.com/blackwhiteorg/market-validation-engine/experiment/chatgpt-static-publisher/standalone-static-publisher/SKILL.md
- تمام فایل‌های جدید و تغییرات مجاز این پروژه فقط زیر `standalone-static-publisher/**` هستند.

## جداسازی غیرقابل مذاکره

این پروژه **هیچ ارتباط اجرایی با Website Builder قبلی ندارد**. موارد زیر را تغییر نده، import نکن، بازاستفاده نکن و وابستگی جدیدی به آن‌ها نساز:

- `website-builder/**`
- `sites/**` و شاخه `gh-pages`
- `supabase/**`، Gateway و دیتابیس/مهاجرت‌های قبلی
- `skills/**` و Skill مشترک قبلی
- `.github/**`، Workflowها و تنظیمات CI موجود
- محصولات، پنل‌ها، داده‌ها و مسیرهای درآمدی قبلی

از Gateway قبلی استفاده نکن. هیچ درخواست `claim`، `submit` یا `submit_no_task` نفرست. از `AGENT_APPLY` و `AGENT_TASKS` استفاده نکن. این پروژه با واگذاری دستی Issueها پیش می‌رود تا تسک‌هایش اشتباهی وارد صف قبلی نشوند.

## تسک‌های معتبر

فقط Issueای را اجرا کن که در پیام اپراتور صریحاً شماره آن داده شده باشد:

- #940 — پیاده‌سازی MVP: https://github.com/blackwhiteorg/market-validation-engine/issues/940
- #941 — آزمون مستقل، امنیت و رگرسیون: https://github.com/blackwhiteorg/market-validation-engine/issues/941
- #942 — پیش‌بررسی Cloudflare و راهنمای دسترسی حداقلی: https://github.com/blackwhiteorg/market-validation-engine/issues/942

قبل از شروع، Issue اختصاص‌یافته و Parent #939 را بخوان. معیارهای پذیرش و محدودیت‌های همان Issue بر این Skill مقدم‌اند. Issue دیگری را به‌جای تسک اختصاص‌یافته انتخاب نکن.

## شاخه و Pull Request

- شاخه ادغام پروژه `experiment/chatgpt-static-publisher` است.
- برای کار خودت یک شاخه کوتاه‌عمر از همین شاخه بساز؛ مثلاً `agent/static-publisher-940`.
- Pull Request را **حتماً به base برابر `experiment/chatgpt-static-publisher`** باز کن؛ هرگز base را `main` یا `gh-pages` نگذار.
- مستقیم به `main`، `gh-pages` یا شاخه ادغام Commit نکن.
- PR را Merge نکن؛ نتیجه را برای بازبینی و ادغام گزارش بده.
- اگر امکان ساخت branch یا PR نداری، صادقانه متوقف شو و Patch/گزارش قابل اعمال ارائه کن؛ دسترسی یا Secret درخواست نکن.

## محدوده محصول MVP

- ورودی نسخه اول فقط یک فایل مستقل `index.html` است؛ CSS و JavaScript باید داخل همان فایل باشند.
- کاربر HTML را در صفحه فارسی چابک‌ساز Paste یا بارگذاری می‌کند و Publish می‌زند.
- سرویس فایل را در R2 ذخیره می‌کند و URL انتشار برمی‌گرداند.
- نسخه اول ZIP، چندفایلی، CMS، ویرایشگر، داشبورد کامل، پرداخت، حساب کاربری جدید، D1، Supabase و GitHub Pages نمی‌خواهد.
- از R2 و Worker به‌عنوان مسیر انتشار استفاده کن، اما پیاده‌سازی محلی و تست‌ها باید بدون Cloudflare credential قابل اجرا باشند.
- HTML/JS دریافتی محتوای غیرقابل اعتماد است؛ آن را در Origin عمومی مجزا و بدون Cookie، Token، API یا نشست مدیریتی سرو کن.
- CORS به‌تنهایی کنترل دسترسی آپلود نیست. محدودیت حجم، کنترل سوءاستفاده، جلوگیری از overwrite و هدرهای امنیتی لازم‌اند.

## محدودیت زیرساخت و امنیت

بدون تأیید جداگانه مالک هیچ‌کدام را انجام نده:

- ساخت/تغییر Worker یا Bucket واقعی
- انتشار عمومی یا Deploy زنده
- تغییر DNS، Nameserver، Route، Custom Domain یا TLS
- ساخت/ارتقای پلن پولی یا ایجاد هزینه
- تغییر Token، Secret، Account settings یا دسترسی‌ها

هیچ Token، API Key، S3 secret، رمز یا داده خصوصی را در چت، Issue، PR، Commit یا لاگ قرار نده. اگر برای اثبات چیزی نیاز به دسترسی مالک است، آن را `blocked` ثبت کن و دقیقاً بگو چه مجوز حداقلی لازم است؛ هرگز درخواست ارسال خود Secret را نکن.

## روش اجرا و گزارش

1. فقط Repository، Parent Issue و Issue اختصاص‌یافته را بخوان.
2. شاخه ادغام را تازه دریافت کن و قبل از تغییر، وضعیت فایل‌ها و diff را بررسی کن.
3. تغییرات را فقط در `standalone-static-publisher/**` انجام بده.
4. تست‌های واقعی مرتبط را اجرا کن؛ دستور، نتیجه و تست‌های اجرا‌نشده را ثبت کن.
5. پیش از تحویل، فهرست فایل‌های تغییرکرده را بررسی کن. وجود حتی یک تغییر خارج از محدوده، مانع تحویل است.
6. PR را به شاخه ادغام پروژه باز کن و در گزارش لینک آن را بده.
7. وضعیت را فقط یکی از این‌ها اعلام کن: `completed`، `partial` یا `blocked`. Merge شدن PR یا موفقیت تست محلی را Deploy زنده تلقی نکن.

گزارش نهایی باید شامل خلاصه تغییرات، فایل‌های تغییرکرده، تست‌های اجراشده با خروجی واقعی، ریسک‌ها/موانع و لینک PR یا Patch باشد. هرگز نتیجه‌ای را حدس نزن یا موفقیت تأییدنشده اعلام نکن.
