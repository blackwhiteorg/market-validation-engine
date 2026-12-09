# راهنمای استقرار Agent Gateway

## چرا پروژه Supabase جدا لازم است؟

پروژه Supabase فعلی شامل داده‌های واقعی محصول (کاربران، محصولات، سبد خرید و سفارش‌ها) است و جدول‌های public آن RLS فعال ندارند. برای جلوگیری از مخلوط‌شدن داده‌های عامل‌ها با داده‌های محصول، این Gateway فقط در یک پروژه مستقل مستقر می‌شود. migration موجود را روی پروژه فعلی اجرا نکنید.

## پیش‌نیازها

1. یک پروژه Supabase مستقل در سازمان مورد نظر ایجاد شود.
2. مهاجرت supabase/migrations/20261209230000_agent_gateway.sql روی همان پروژه مستقل اجرا شود.
3. یک Fine-grained Personal Access Token فقط برای مخزن blackwhiteorg/market-validation-engine ساخته شود. تنها مجوز Repository لازم برای این Gateway، Contents: Read and write است؛ مجوز Issues و Pull requests برای این Token لازم نیست.
4. Token با نام GITHUB_DISPATCH_TOKEN در Edge Function Secrets پروژه مستقل ذخیره شود. مقدار آن هرگز در GitHub یا Skill قرار نگیرد.
5. Edge Function با نام agent-gateway از فایل supabase/functions/agent-gateway/index.ts deploy شود و verify_jwt=false باشد. تابع خودش Ticket یک‌بارمصرف و اعتبارسنجی داخلی را انجام می‌دهد.
6. URL واقعی پروژه به‌جای REPLACE_WITH_SUPABASE_PROJECT_REF در Skill قرار بگیرد.

## تنظیم GitHub Actions

در تنظیمات ریپو به مسیر Settings → Actions → General بروید.

- Workflow permissions باید اجازه دسترسی لازم را بدهد؛ فایل Workflow مجوزهای محدود خودش را اعلام می‌کند.
- گزینه Allow GitHub Actions to create and approve pull requests را فعال کنید؛ در غیر این صورت ساخت PR توسط GITHUB_TOKEN ممکن است رد شود.

## Secret موردنیاز

نام Secret دقیقاً GITHUB_DISPATCH_TOKEN است.

این Token فقط برای POST کردن repository_dispatch لازم است. GitHub Actions پس از اجرا از GITHUB_TOKEN کوتاه‌عمر و محدود به همان مخزن استفاده می‌کند.

## API Gateway

Endpoint پس از ایجاد پروژه:

https://PROJECT_REF.supabase.co/functions/v1/agent-gateway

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

## تست پذیرش قبل از اجرای ۱۰ ایجنت

1. Endpoint با درخواست نامعتبر باید 400 بدهد.
2. Claim باید یک Issue واجد شرایط را تحویل دهد.
3. دو درخواست هم‌زمان نباید یک Issue را به دو Claim فعال تحویل دهند.
4. Ticket باید پس از ۲۰ دقیقه منقضی شود.
5. Submit بدون Ticket یا با UID اشتباه باید رد شود.
6. Submit معتبر باید یک repository_dispatch ایجاد کند.
7. GitHub Actions باید گزارش را در Branch مستقل ثبت و یک PR ایجاد کند.
8. تکرار Submit همان Claim نباید فایل یا PR تکراری بسازد.
9. پس از تست یک ایجنت، اجرای ۱۰ ایجنت هم‌زمان آزمایش شود.

## محدودیت امنیتی شفاف

این یک Gateway عمومی با Ticket موقت است، نه احراز هویت واقعی ایجنت. بدون اعتبارنامه یا هویت قابل‌اعتماد از سمت Runtime، هرکس می‌تواند درخواست Claim بفرستد. UID قابل جعل است. Ticket تصادفی ۲۵۶ بیتی از جعل Submit بدون داشتن Ticket جلوگیری می‌کند، اما جلوی درخواست‌های عمومی زیاد یا استفاده مخرب از خود Endpoint را به‌طور کامل نمی‌گیرد. محدودیت نرخ و انقضا فقط ریسک را کاهش می‌دهند.
