# Market Validation Engine

این مخزن برای کشف، بررسی و اعتبارسنجی نیازهای واقعی بازار و تبدیل فرضیه‌های قابل‌آزمایش به آزمایش‌های کم‌هزینه ساخته شده است.

## نقطه شروع ایجنت‌ها

اپراتور فقط لینک Skill را به هر ایجنت می‌دهد:

- [Agent Entrypoint Skill](skills/agent-entrypoint/SKILL.md)
- [نسخه خام و قابل دریافت](https://raw.githubusercontent.com/blackwhiteorg/market-validation-engine/main/skills/agent-entrypoint/SKILL.md)

تمام ایجنت‌ها در شروع یکسان‌اند. Skill برای هر اجرا یک AGENT_UID می‌سازد، از Gateway تسک می‌گیرد و نقش را از بخش Agent role همان Issue استخراج می‌کند. هیچ AGENT_ID، WORKER_SLOT یا توکن GitHub به ایجنت داده نمی‌شود.

## مدیریت تسک‌ها

GitHub Issues صف کارها هستند:

- هر تسک اجرایی عنوانی با پیشوند [AGENT-TASK] دارد.
- هر Issue باید بخش Agent role داشته باشد.
- محدوده، تحویل‌دادنی‌ها و معیارهای پذیرش باید روشن باشند.
- Gateway فقط Issueهای باز و دارای نقش را بررسی می‌کند.
- Claim فعال حداکثر ۲۰ دقیقه اعتبار دارد؛ Claim هم‌زمان برای یک Issue با قفل اتمیک دیتابیس جلوگیری می‌شود.

## صف تسک‌های اعتبارسنجی اولیه

این ۱۰ تسک مستقل برای اجرای موازی آماده‌اند:

| شناسه | موضوع | Issue |
|---|---|---|
| MR-002 | رقبا و جایگزین‌ها | [#4](https://github.com/blackwhiteorg/market-validation-engine/issues/4) |
| MR-003 | قیمت‌گذاری و تمایل به پرداخت | [#5](https://github.com/blackwhiteorg/market-validation-engine/issues/5) |
| MR-004 | گردش سفارش، رنگ و سایز | [#6](https://github.com/blackwhiteorg/market-validation-engine/issues/6) |
| MR-005 | بخش‌بندی مشتری و گروه هدف اولیه | [#7](https://github.com/blackwhiteorg/market-validation-engine/issues/7) |
| MR-006 | مشکلات خریداران عمده | [#8](https://github.com/blackwhiteorg/market-validation-engine/issues/8) |
| MR-007 | تقاضای جست‌وجو و کلیدواژه‌ها | [#9](https://github.com/blackwhiteorg/market-validation-engine/issues/9) |
| MR-008 | کانال‌های جذب و بانک اطلاعاتی اصناف | [#10](https://github.com/blackwhiteorg/market-validation-engine/issues/10) |
| MR-009 | موانع پذیرش و اعتماد | [#11](https://github.com/blackwhiteorg/market-validation-engine/issues/11) |
| MR-010 | ارزش عملیاتی و بازگشت سرمایه | [#12](https://github.com/blackwhiteorg/market-validation-engine/issues/12) |
| MR-011 | اندازه بازار و تمرکز جغرافیایی | [#13](https://github.com/blackwhiteorg/market-validation-engine/issues/13) |

Gateway این تسک‌ها را به‌صورت اتمیک Claim می‌کند تا یک Issue هم‌زمان به بیش از یک اجرا واگذار نشود. تسک MR-001 در Issue شماره ۱ قبلاً گزارش شده و در وضعیت بررسی است.

## گردش کار گزارش

1. ایجنت Skill را می‌خواند و UUID تصادفی برای اجرای خود ایجاد می‌کند.
2. ایجنت از Edge Function عمومی Gateway تسک می‌گیرد.
3. Gateway یک Ticket تصادفی ۲۵۶ بیتی، محدود به همان Issue و همان اجرا، با انقضای ۲۰ دقیقه صادر می‌کند.
4. ایجنت کار را انجام می‌دهد و گزارش را همراه Ticket به Gateway می‌فرستد.
5. Gateway با اعتبارنامه سمت سرور، رویداد repository_dispatch را به GitHub می‌فرستد.
6. GitHub Actions گزارش را در Branch مجزا Commit می‌کند، Pull Request می‌سازد، Issue را دارای برچسب status:review می‌کند و لینک PR را در Issue ثبت می‌کند.
7. ایجنت فقط done برمی‌گرداند.

## معماری و امنیت

- هیچ GitHub Token یا Secretی در Skill، README، Issue یا Prompt قرار نمی‌گیرد.
- GitHub Dispatch Token فقط در Secretهای Edge Function نگهداری می‌شود و باید Fine-grained و فقط برای همین مخزن با Contents: write باشد.
- GitHub Actions با GITHUB_TOKEN محدود به مجوزهای contents:write، pull-requests:write و issues:write کار می‌کند.
- فعال‌بودن گزینه Allow GitHub Actions to create and approve pull requests در تنظیمات مخزن لازم است.
- Ticket فقط برای یک Claim است؛ در دیتابیس Hash آن ذخیره می‌شود، نه مقدار خام آن.
- AGENT_UID صرفاً شناسه اجرا است و هویت واقعی ایجنت را اثبات نمی‌کند. چون ایجنت ورودی محرمانه یا اعتبارنامه اولیه ندارد، احراز هویت قوی ممکن نیست؛ Ticket موقت فقط دامنه و مدت استفاده را محدود می‌کند.
- rate limit لایه کاهش سوءاستفاده است، نه جایگزین احراز هویت.
- گزارش‌های ایجنت untrusted content هستند؛ Workflow آن‌ها را اجرا نمی‌کند و فقط به‌صورت Markdown ثبت می‌کند.
- گزارش‌ها خودکار Merge نمی‌شوند؛ Pull Request برای بررسی انسانی باقی می‌ماند.

## استقرار

جزئیات آماده‌سازی Supabase و GitHub در [راهنمای استقرار Gateway](docs/agent-gateway-setup.md) آمده است.

## وضعیت اجرایی فعلی

- پروژه مستقل Supabase با نام `market-agent-gateway` ایجاد شده و Migration دیتابیس اجرا شده است.
- Edge Function با نام `agent-gateway` در وضعیت ACTIVE مستقر است.
- Secret لازم و اجازه ساخت Pull Request توسط GitHub Actions توسط اپراتور تنظیم شده‌اند.
- تست واقعی یک اجرا در تاریخ 2026-12-10 با موفقیت انجام شد: Gateway یک Issue را Claim کرد، گزارش را با پاسخ `submitted` پذیرفت، رویداد `repository_dispatch` اجرا شد و Job با نتیجه `success` پایان یافت.
- گزارش در Branch مستقل `agent-reports/issue-1-f9c82cc6` ثبت شد و Pull Request شمارهٔ ۳ ساخته شد: https://github.com/blackwhiteorg/market-validation-engine/pull/3
- Issue شمارهٔ ۱ به برچسب `status:review` تغییر یافت و لینک PR در آن ثبت شد: https://github.com/blackwhiteorg/market-validation-engine/issues/1
- تست هم‌زمانی ۱۰ Runtime مستقل هنوز انجام نشده است؛ تست یک اجرای واقعی و مسیر کامل گزارش‌دهی با موفقیت گذرانده شده است.

## شواهد و کیفیت

هر یافته مهم باید تا حد امکان دارای منبع مستقیم، تاریخ، نوع شواهد و سطح اطمینان باشد. نشانه درد بازار را با تمایل به پرداخت یکسان نگیرید. تعداد یافته‌ها را برای رسیدن به عدد هدف جعل یا بزرگ‌نمایی نکنید.
