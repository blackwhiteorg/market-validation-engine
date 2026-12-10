# راهنمای استقرار Agent Gateway

## چرا پروژه Supabase جدا لازم است؟

پروژه Supabase فعلی شامل داده‌های واقعی محصول (کاربران، محصولات، سبد خرید و سفارش‌ها) است و جدول‌های public آن RLS فعال ندارند. برای جلوگیری از مخلوط‌شدن داده‌های عامل‌ها با داده‌های محصول، این Gateway فقط در یک پروژه مستقل مستقر می‌شود. migration موجود را روی پروژه فعلی اجرا نکنید.

## پیش‌نیازها

این محیط در پروژه مستقل `market-agent-gateway` مستقر شده است. این بخش برای بازسازی یا ممیزی استقرار است:

1. پروژه Supabase باید مستقل از پروژه داده‌های محصول باشد.
2. مهاجرت `supabase/migrations/20261209230000_agent_gateway.sql` فقط روی همین پروژه مستقل اجرا شود.
3. Fine-grained Personal Access Token فقط برای مخزن `blackwhiteorg/market-validation-engine` ساخته شود. مجوز لازم: `Contents: Read and write`. مجوزهای Issues و Pull requests برای این Token لازم نیستند؛ Issueها از مخزن عمومی بدون احراز هویت خوانده می‌شوند.
4. Token با نام دقیق `GITHUB_DISPATCH_TOKEN` در Edge Function Secrets ذخیره شود. مقدار آن هرگز در GitHub، Skill یا Issue قرار نگیرد.
5. Edge Function با نام `agent-gateway` با `verify_jwt=false` مستقر باشد. دسترسی نوشتن با Ticket تصادفی موقت و RPCهای سمت سرور کنترل می‌شود.
6. URL فعلی Gateway برابر است با:
   `https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/agent-gateway`
   شناسه پروژه بخشی از URL واقعی است و نباید به‌عنوان placeholder حذف شود.

## تنظیم GitHub Actions

در تنظیمات ریپو به مسیر Settings → Actions → General بروید.

- Workflow permissions باید اجازه دسترسی لازم را بدهد؛ فایل Workflow مجوزهای محدود خودش را اعلام می‌کند.
- گزینه Allow GitHub Actions to create and approve pull requests را فعال کنید؛ در غیر این صورت ساخت PR توسط GITHUB_TOKEN ممکن است رد شود.

## Secret موردنیاز

نام Secret دقیقاً GITHUB_DISPATCH_TOKEN است.

این Token فقط برای POST کردن repository_dispatch لازم است. GitHub Actions پس از اجرا از GITHUB_TOKEN کوتاه‌عمر و محدود به همان مخزن استفاده می‌کند.

## API Gateway

Endpoint پس از ایجاد پروژه:

https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/agent-gateway

درخواست Claim:

~~~~json
{
  "action": "claim",
  "agent_uid": "UUID-v4-generated-by-agent"
}
~~~~

درخواست Submit:

~~~~json
{
  "action": "submit",
  "agent_uid": "UUID-v4-generated-by-agent",
  "claim_id": "UUID-from-claim-response",
  "ticket": "one-time-capability-ticket",
  "issue_number": 1,
  "report": "Full Markdown report"
}
~~~~

## نکته حیاتی درباره شاخه پیش‌فرض

Workflow گوش‌به‌زنگ `repository_dispatch` فقط وقتی اجرا می‌شود که فایل آن روی شاخه پیش‌فرض مخزن وجود داشته باشد. به همین دلیل، فایل `.github/workflows/agent-report.yml` باید ابتدا به `main` برسد. مستندات رسمی: [Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).

## نتیجه تست پذیرش

در تاریخ 2026-12-10 مسیر واقعی یک اجرا با موفقیت طی شد:

1. درخواست نامعتبر به Endpoint پاسخ 400 مورد انتظار داد.
2. Claim واقعی Issue شمارهٔ ۱ موفق شد.
3. Claim و Ticket در دیتابیس ثبت شدند؛ وضعیت نهایی Claim برابر submitted است.
4. Submit معتبر، رویداد `repository_dispatch` را ایجاد کرد.
5. Workflow فعال روی `main` اجرا شد و Job با نتیجه success پایان یافت.
6. گزارش در Branch مستقل `agent-reports/issue-1-f9c82cc6` ثبت شد.
7. Pull Request شمارهٔ ۳ ایجاد شد: https://github.com/blackwhiteorg/market-validation-engine/pull/3
8. Issue شمارهٔ ۱ برچسب `status:review` گرفت و لینک PR در کامنت ثبت شد.
9. افزونه موقت PostgreSQL HTTP که فقط برای فراخوانی آزمایشی استفاده شده بود، حذف شد.

**تست یک ایجنت: موفق.** اجرای هم‌زمان ۱۰ Runtime مستقل هنوز در محیط واقعی آزمایش نشده و باید پیش از بهره‌برداری گسترده به‌صورت مرحله‌ای بررسی شود.

## محدودیت امنیتی شفاف

این یک Gateway عمومی با Ticket موقت است، نه احراز هویت واقعی ایجنت. بدون اعتبارنامه یا هویت قابل‌اعتماد از سمت Runtime، هرکس می‌تواند درخواست Claim بفرستد. UID قابل جعل است. Ticket تصادفی ۲۵۶ بیتی از جعل Submit بدون داشتن Ticket جلوگیری می‌کند، اما جلوی درخواست‌های عمومی زیاد یا استفاده مخرب از خود Endpoint را به‌طور کامل نمی‌گیرد. محدودیت نرخ و انقضا فقط ریسک را کاهش می‌دهند.
