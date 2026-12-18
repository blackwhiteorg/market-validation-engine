# قرارداد API پایه سایت‌ساز — نسخه ۱

**نوع سند:** قرارداد API (BUILDER) — Issue #230  
**تاریخ:** 2026-12-15  
**مبنا:** `docs/multitenant-data-model.md` (#227)، `docs/platform-cost-evaluation.md` (#226)، `docs/security-threat-model.md` (#229)، `docs/live-state-audit.md` (#225)  
**وضعیت:** فقط قرارداد و مستندات؛ هیچ API، Route، جدول، Migration یا Deploy پیاده‌سازی/ایجاد نشده است. این سند «قرارداد معادل» به‌همراه پیوست `docs/website-builder-api-schemas.md` است (به‌دلیل سقف بایت Patch، OpenAPI کامل فشرده نشد و Schemaها و نمونه‌های معادل مستند شدند).

## ۱. اصول و نسخه‌بندی

- پایه مسیر: `/api/v1`؛ بدنه و پاسخ JSON با `Content-Type: application/json; charset=utf-8`؛ حداکثر بدنه ۶۴KB.
- احراز هویت پنل با Cookie نشست `mve_session` (`HttpOnly; Secure; SameSite=Lax`)؛ در عملیات تغییردهنده هدر `X-CSRF-Token` و بررسی `Origin` الزامی است.
- `user_id` و `site_id` مجاز فقط از نشست/سرور گرفته می‌شوند؛ `site_id` مسیر با عضویت فعال در `site_members` تطبیق می‌یابد. ارسال `site_id` در بدنه/Query مجوز نیست و نادیده گرفته یا رد می‌شود.
- پاسخ منابع بدون مجوز یا ناموجود یکسان **404** است تا وجود منبع سایت دیگر افشا نشود؛ پیام خطا هرگز داده سایت دیگر را شامل نمی‌شود.
- نسخه‌بندی: مسیر `/v1` برای تغییرات سازگار افزایشی می‌ماند (افزودن فیلد اختیاری/خطای جدید)؛ تغییر ناسازگار فقط در `/v2` با اعلام قبلی. حذف تدریجی با هدرهای `Deprecation` و `Sunset`.

## ۲. نقش‌ها و کنترل دسترسی

| نقش | مجاز در این API | ممنوع |
|---|---|---|
| `owner` | مدیریت اعضا (خارج از این قرارداد)، تنظیمات، ایجاد/حذف نرم سایت، درخواست، پیش‌نمایش | دسترسی به سایت دیگر |
| `editor` | ویرایش صفحه/تنظیمات، ثبت درخواست، دریافت پیش‌نمایش | حذف سایت، مدیریت نقش‌ها |
| `viewer` | خواندن سایت/صفحه/وضعیت وظیفه/فراداده پیش‌نمایش مجاز | هر نوشتن، آپلود، صدور توکن پیش‌نمایش |
| بدون نشست | فقط `signup/login` و بررسی نشست | هر مسیر دیگر |

هر Endpoint در OpenAPI دارای `security` و در راهنما دارای نقش مجاز است. برای `DELETE /sites/{site_id}` فقط `owner`؛ برای `POST/PATCH/PUT` نقش `owner` یا `editor`؛ برای `GET` هر عضو فعال. نشست نامعتبر/منقضی = `401`؛ عضو غیرمجاز = `404` (برای منابع سایت‌محور) یا `403` (برای عملیات غیرمجاز روی سایت مجاز خود؛ بدون داده سایت دیگر).

## ۳. فهرست Endpointها

| متد و مسیر | هدف | نقش | Idempotency | پاسخ موفق |
|---|---|---|---|---|
| `POST /auth/signup` | ثبت‌نام با ایمیل/رمز | عمومی | پیشنهادی | `201 {user}` |
| `POST /auth/login` | ورود و صدور نشست | عمومی | نه | `200 {user}` + Set-Cookie |
| `POST /auth/logout` | ابطال نشست | نشسته | نه | `204` |
| `GET /auth/session` | وضعیت نشست جاری | نشسته/عمومی | نه | `200 {authenticated,user?}` |
| `GET /sites` | فهرست سایت‌های کاربر | نشسته | نه | `200 {data[],page}` |
| `POST /sites` | ایجاد سایت جدید | نشسته با سهمیه | **اجباری** | `201 {site}` |
| `GET /sites/{site_id}` | جزئیات سایت و role عضو فعال | عضو سایت | نه | `200 {site}` با `site.role` |
| `PATCH /sites/{site_id}` | ویرایش نام/وضعیت | owner/editor | نه | `200 {site}` |
| `DELETE /sites/{site_id}` | حذف نرم سایت | owner | نه | `204` |
| `GET /sites/{site_id}/settings` | خواندن تنظیمات | عضو | نه | `200 {settings}` |
| `PUT /sites/{site_id}/settings` | جایگزینی تنظیمات | owner/editor | نه | `200 {settings}` |
| `GET /sites/{site_id}/pages` | فهرست صفحات | عضو | نه | `200 {data[],page}` |
| `POST /sites/{site_id}/pages` | ایجاد صفحه | owner/editor | پیشنهادی | `201 {page}` |
| `GET /sites/{site_id}/pages/{page_id}` | خواندن صفحه | عضو | نه | `200 {page}` |
| `PATCH /sites/{site_id}/pages/{page_id}` | ویرایش صفحه | owner/editor | نه | `200 {page}` |
| `DELETE /sites/{site_id}/pages/{page_id}` | حذف نرم صفحه | owner/editor | نه | `204` |
| `POST /sites/{site_id}/requests` | ثبت درخواست طبیعی مشتری | owner/editor | **اجباری** | `202 {task}` |
| `GET /sites/{site_id}/tasks` | فهرست وظایف | عضو | نه | `200 {data[],page}` |
| `GET /sites/{site_id}/tasks/{task_id}` | وضعیت یک وظیفه | عضو | نه | `200 {task}` |
| `GET /sites/{site_id}/tasks/{task_id}/events` | تاریخچه رویدادها | عضو | نه | `200 {data[],page}` |
| `GET /sites/{site_id}/previews/{release_id}` | فراداده پیش‌نمایش | owner/editor | نه | `200 {preview}` |
| `POST /sites/{site_id}/previews/{release_id}/token` | صدور لینک پیش‌نمایش کوتاه‌عمر | owner/editor | نه | `201 {preview}` |

## ۴. Schemaهای کلیدی (خلاصه)

- `User`: `id`, `email` (masked only in logs), `display_name`, `created_at` — بدون رمز/Secret.
- `Site`: `id`, `name` (۱..۸۰), `site_type` (`corporate|catalog|shop`), `public_slug` (output-only), `status` (`draft|active|archived`), `created_at`, `updated_at`؛ در `GET /sites/{site_id}` فیلد افزودنی `role` (`owner|editor|viewer` نقش عضو فعال) نیز برگردانده می‌شود.
- `Settings`: `settings_json` شیء ساختاریافته بدون Secret، `version`.
- `Page`: `id`, `slug` (یکتا در سایت)، `title`, `content_json`, `status` (`draft|published`), `version`, `created_at`, `updated_at`.
- `TaskRequest`: `request_text` (۵..۸۰۰۰ نویسه، متن ساده)، `task_type` اختیاری (`site_change|content|publish_request`)، `language` (`fa` پیش‌فرض). Response: `Task` با `id`, `status` (`queued|claimed|in_progress|awaiting_review|done|failed`), `created_at`.
- `TaskEvent`: `id`, `event_type`, `actor_type`, `payload_redacted`, `created_at` — فقط داده پاک‌سازی‌شده.
- `Preview`: `release_id`, `version_no`, `status`, `preview_url` فقط در پاسخ صدور توکن، `expires_at`، `noindex=true`؛ Hash توکن هرگز برنمی‌گردد.

## ۵. Validation، خطا و صفحه‌بندی

- خطاها یکسان: `{"error":{"code":"...","message":"...","request_id":"..."}}`.
- کدها: `invalid_request` (400)، `unauthenticated` (401)، `forbidden` (403)، `not_found` (404)، `conflict` (409)، `idempotency_conflict` (409)، `validation_failed` (422 با `fields`)، `rate_limited` (429 + `Retry-After`)، `internal_error` (500).
- `422` فقط خطای اعتبارسنجی فیلدهای همان درخواست را برمی‌گرداند؛ اسکیمای ورودی با `additionalProperties: false`؛ رشته‌ها trim و طول‌دار؛ `content_json` فقط JSON ساختاریافته (بدون HTML/JS خام).
- صفحه‌بندی Cursor: `?limit=20&cursor=...`؛ `limit` پیش‌فرض ۲۰ حداکثر ۵۰؛ پاسخ `{"data":[...],"page":{"next_cursor":null,"has_more":false}}`؛ مرتب‌سازی پایدار `created_at desc, id desc`.

## ۶. Idempotency و Rate Limit

- `Idempotency-Key` روی `POST /sites` و `POST /sites/{site_id}/requests` اجباری است (۸ تا ۱۲۸ نویسه). کلید در `idempotency_keys` در محدوده `site_id` (و برای ایجاد سایت در محدوده کاربر) ذخیره می‌شود؛ درخواست تکراری با بدنه یکسان همان پاسخ اولیه را برمی‌گرداند و با بدنه متفاوت `409 idempotency_conflict` می‌دهد. پنجره پیشنهادی ۲۴ ساعت.
- محدودیت‌ها (پیشنهاد قابل تنظیم): ثبت‌نام ۵/ساعت/IP؛ ورود ۱۰/۱۵دقیقه/IP+حساب؛ خواندن نشسته ۳۰۰/دقیقه/کاربر؛ نوشتن ۶۰/دقیقه/کاربر؛ ثبت درخواست ۱۰/ساعت/سایت. پاسخ `429` با `Retry-After` و `X-RateLimit-*`.

## ۷. سازگاری با مدل داده و حریم داده

- `sites`, `site_settings`, `site_pages`, `agent_tasks`, `task_events`, `site_releases` مطابق `docs/multitenant-data-model.md` نگاشت شده‌اند؛ همه منابع سایت‌محور با `site_id` و FK ترکیبی محدود می‌شوند.
- داده حساس مشتری، شماره تماس، توکن خام و Secret در پاسخ‌ها/لاگ/Audit تکرار نمی‌شود؛ `payload_redacted` فقط داده پاک‌سازی‌شده دارد. لینک پیش‌نمایش توکن تصادفی ≥۱۲۸ بیت، کوتاه‌عمر و محدود به `site_id`/`release_id` است.
- خروجی‌های نمونه در OpenAPI و راهنما کاملاً غیرواقعی و عمومی‌اند (`example.test`، `site-demo-1`). هیچ Endpoint آپلود، انتشار، پرداخت یا دامنه در این نسخه تعریف نشده و به قراردادهای بعدی موکول است.

## ۸. سؤال‌های باز و محدودیت‌ها

- روش دقیق ورود (رمز + تأیید ایمیل یا Magic Link/OAuth) نیازمند تصمیم مالک است؛ قرارداد فعلی رمز/نشست را انتزاعی نگه داشته است.
- مقادیر Rate Limit و طول عمر نشست/Idempotency پیشنهادی‌اند و باید تأیید شوند.
- پیاده‌سازی، Migration، تست‌های CT و Endpoint واقعی خارج از این تسک است؛ هیچ Deploy یا سرویس پولی انجام نشد.

## ۹. پیشوند مسیر Edge Function (به‌روزرسانی #853)

- تابع `website-builder-api` هر دو شکل مسیر میزبان‌شده و مسیر خالی را می‌پذیرد: `https://<project-ref>.supabase.co/functions/v1/website-builder-api/<route>` و `https://<host>/<route>`؛ نمونه‌ها: `/functions/v1/website-builder-api/health` و `/health`، یا `/functions/v1/website-builder-api/sites` و `/sites`.
- فقط پیشوند ابتدای مسیر (`functions/v1/website-builder-api` یا `website-builder-api`) پیش از تطبیق Route حذف می‌شود؛ ترتیب مسیرهای عمومی پیش از دروازه توکن، کدهای خطا، پاسخ‌ها و هدرهای CORS تغییری نمی‌کنند.
- پوشش آفلاین این رفتار در `tests/website-builder-api-hosted-path.test.mjs` است.
- این تغییر فقط کد و تست آفلاین است؛ مالک باید پس از ادغام، Edge Function را دوباره مستقر (Redeploy) کند تا راستی‌آزمایی زنده روی مسیر میزبان‌شده پاس شود. تا پیش از Redeploy، ممکن است مسیرهای دارای پیشوند در محیط زنده همچنان `401` برگردانند.
