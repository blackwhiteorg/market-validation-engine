# مدل داده چندمستاجری و قرارداد مالکیت سایت

**نوع سند:** قرارداد داده فاز ۱ (BUILDER) — Issue #227  
**تاریخ:** 2026-12-15  
**مبنا:** `docs/website-builder-plan.md`، `docs/security-threat-model.md`، `docs/security-negative-test-plan.md`  
**وضعیت:** طراحی منطقی provider-neutral؛ هیچ دیتابیس، جدول یا Migration ساخته/اجرا نشده است.

## ۱. اصول مرز مستأجر (Tenant Boundary)

1. هر موجودیت متعلق به سایت **ستون اجباری `site_id NOT NULL`** دارد و تمام Queryهای آن با `site_id` مجاز درخواست محدود می‌شود. `site_id` فقط از نشست/مجوز سرور گرفته می‌شود، نه از بدنه یا Query کلاینت.
2. کلید اصلی موجودیت‌های سایت‌محور UUID/ULID تصادفی است؛ شناسه عمومی سایت (`public_slug`) غیرقابل حدس و یکتا در کل سامانه است.
3. برای جلوگیری از ارجاع بین دو سایت، کلید خارجی موجودیت‌های وابسته **ترکیبی** است: `(site_id, parent_id) REFERENCES parent(site_id, id)`؛ یعنی حتی با حدس ID سایت دیگر، FK در سطح دیتابیس رد می‌شود.
4. هر محدودیت یکتا داخل سایت شامل `site_id` است (مثلاً `(site_id, slug)`). یکتایی‌های سراسری فقط برای `users`، `sites.public_slug`، `custom_domains.hostname` و `token_hash` است.
5. هر Repository/سرویس داده باید `TenantContext(site_id, actor_id, role)` بگیرد؛ نبود یا خالی‌بودن `site_id` یعنی رد درخواست (deny by default). تست‌های CT-01 تا CT-18 باید این قاعده را تأیید کنند.
6. ایندکس‌های اصلی با پیشوند `site_id` طراحی می‌شوند تا Queryهای scoped سریع و بدون اسکن سایت‌های دیگر باشند. هیچ Join بدون شرط `site_id` مجاز نیست.

## ۲. ERD منطقی (نمای اصلی)

```mermaid
erDiagram
  USERS ||--o{ SITE_MEMBERS : joins
  SITES ||--o{ SITE_MEMBERS : has
  SITES ||--|| SITE_SETTINGS : has
  SITES ||--o{ SITE_PAGES : owns
  SITES ||--o{ SITE_MODULES : owns
  SITES ||--o{ MEDIA_ASSETS : owns
  SITES ||--o{ CATEGORIES : owns
  SITES ||--o{ PRODUCTS : owns
  SITES ||--o{ ORDERS : receives
  ORDERS ||--|{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : referenced
  CATEGORIES ||--o{ PRODUCTS : classifies
  SITES ||--o{ AGENT_TASKS : requests
  AGENT_TASKS ||--o{ AGENT_RUNS : executes
  AGENT_TASKS ||--o{ TASK_EVENTS : records
  SITES ||--o{ SITE_RELEASES : versions
  SITE_RELEASES ||--o{ DEPLOYMENTS : deploys
  SITES ||--o{ CUSTOM_DOMAINS : maps
  SITES ||--o{ AGENT_TOKENS : scopes
  SITES ||--o{ IDEMPOTENCY_KEYS : guards
  SITES ||--o{ AUDIT_EVENTS : audits
```

## ۳. موجودیت‌ها، کلیدها و قیدها

| موجودیت | فیلدهای کلیدی | محدودیت/رابطه |
|---|---|---|
| `users` | `id` (UUID), `auth_subject` یکتا, `display_name`, `status`, `created_at` | سراسری و غیرسایت‌محور؛ بدون ذخیره Secret/رمز خام |
| `sites` | `id`, `public_slug` یکتا, `name`, `site_type` (corporate/catalog/shop), `status`, `created_at`, `updated_at`, `deleted_at` | مالک اصلی از `site_members` با نقش owner؛ حداقل یک owner فعال در سطح سرویس تضمین شود |
| `site_members` | `site_id`, `user_id`, `role` (`owner`/`editor`/`viewer`), `status`, `created_at`, `deleted_at` | PK ترکیبی `(site_id, user_id)`؛ FK به `sites` و `users`؛ تغییر نقش/حذف فقط owner |
| `site_settings` | `site_id` (PK/FK), `settings_json`, `version`, `updated_at` | یک رکورد در هر سایت؛ `settings_json` ساختاریافته و بدون Secret |
| `site_pages` | `id`, `site_id`, `slug`, `title`, `content_json`, `status`, `version`, `created_at`, `updated_at`, `deleted_at` | یکتا `(site_id, slug)` در رکوردهای غیرحذف‌شده؛ FK به `sites` |
| `site_modules` | `id`, `site_id`, `module_key`, `enabled`, `config_json` | یکتا `(site_id, module_key)` |
| `media_assets` | `id`, `site_id`, `storage_key` یکتا, `original_name`, `mime_type`, `size_bytes`, `checksum`, `width`, `height`, `status`, `created_by`, `created_at`, `deleted_at` | FK به `sites`؛ فایل خصوصی با Storage جدا و کنترل مالکیت؛ نام ذخیره تصادفی |
| `categories` | `id`, `site_id`, `parent_id`, `slug`, `name`, `sort_order`, `deleted_at` | یکتا `(site_id, slug)`؛ FK ترکیبی `(site_id, parent_id)` به همین جدول تا والد سایت دیگر ممکن نباشد |
| `products` | `id`, `site_id`, `category_id`, `slug`, `title`, `price_amount`, `currency`, `status`, `data_json`, `deleted_at` | یکتا `(site_id, slug)`؛ FK ترکیبی دسته‌بندی با همان `site_id` |
| `orders` | `id`, `site_id`, `public_ref` یکتا, `status`, `total_amount`, `currency`, `idempotency_key`, `created_at`, `updated_at` | یکتا `(site_id, idempotency_key)`؛ اطلاع تماس مشتری در جدول/فیلد خصوصی جدا و حداقلی نگه داشته شود |
| `order_items` | `id`, `site_id`, `order_id`, `product_id`, `quantity`, `unit_price`, `title_snapshot` | FK ترکیبی `(site_id, order_id)` به `orders` و `(site_id, product_id)` به `products` |
| `agent_tasks` | `id`, `site_id`, `requested_by`, `task_type`, `status`, `source_text`, `github_issue_number`, `idempotency_key`, `created_at`, `updated_at` | یکتا `(site_id, idempotency_key)`؛ متن مشتری حساس در GitHub عمومی تکرار نشود |
| `agent_runs` | `id`, `site_id`, `task_id`, `status`, `started_at`, `ended_at`, `result_summary` | FK ترکیبی `(site_id, task_id)` به `agent_tasks` |
| `task_events` | `id`, `site_id`, `task_id`, `event_type`, `actor_type`, `actor_id`, `payload_redacted`, `created_at` | FK ترکیبی؛ فقط داده پاک‌سازی‌شده و بدون Secret/PII |
| `site_releases` | `id`, `site_id`, `version_no`, `status` (`working`/`preview`/`published`/`archived`), `snapshot_json`, `preview_token_hash`, `preview_expires_at`, `created_by`, `created_at`, `published_at` | یکتا `(site_id, version_no)`؛ حداکثر یک `published` فعال در هر سایت با Partial Unique Index؛ توکن فقط Hash شده |
| `deployments` | `id`, `site_id`, `release_id`, `environment` (`preview`/`public`), `status`, `active_from`, `active_to`, `rollback_of_release_id` | FK ترکیبی `(site_id, release_id)`؛ تاریخچه حفظ شود؛ Rollback با تغییر اشاره‌گر فعال و بدون حذف نسخه قبلی |
| `custom_domains` | `id`, `site_id`, `hostname` یکتا, `status`, `tls_status`, `verified_at`, `created_at` | یکتایی سراسری hostname؛ FK به `sites`؛ تغییر فقط با نقش owner |
| `agent_tokens` | `id`, `site_id`, `task_id`, `token_hash` یکتا, `scopes_json`, `expires_at`, `revoked_at` | توکن کوتاه‌عمر و محدود به سایت/تسک/عملیات؛ مقدار خام هرگز ذخیره/لاگ نمی‌شود |
| `idempotency_keys` | `site_id`, `scope`, `key`, `request_hash`, `response_ref`, `created_at`, `expires_at` | PK ترکیبی `(site_id, scope, key)`؛ درخواست تکراری با Hash متفاوت 409 |
| `audit_events` | `id`, `site_id` (nullable برای رویداد سراسری), `actor_type`, `actor_id`, `action`, `resource_type`, `resource_id`, `result`, `reason_code`, `request_id`, `created_at` | فقط‌افزودنی؛ بدون Secret/PII؛ ایندکس `(site_id, created_at)` |

**نکته حذف/نگهداری:** حذف سایت/منابع به‌صورت نرم (`deleted_at`) است تا بازیابی و Audit ممکن باشد؛ حذف فیزیکی فقط با سیاست نگهداری/درخواست مالک و پس از Export انجام می‌شود. نسخه‌ها و Releaseها هرگز با انتشار جدید حذف نمی‌شوند و تاریخچه برای Rollback می‌ماند.

## ۴. نقش‌ها و کنترل دسترسی

| نقش | مجاز | ممنوع |
|---|---|---|
| `owner` | مدیریت اعضا/نقش‌ها، تنظیمات، انتشار و Rollback، دامنه، حذف/Export | دور زدن Audit یا دسترسی به سایت دیگر |
| `editor` | ویرایش محتوا، آپلود مجاز، ایجاد درخواست تغییر و پیش‌نمایش | مدیریت اعضا/مالکیت، حذف سایت، تغییر نقش |
| `viewer` | مشاهده محتوا/وضعیت/پیش‌نمایش مجاز | هر نوشتن/انتشار/آپلود |
| `agent` (توکن تسک) | فقط عملیات مجاز همان `site_id` و `task_id` طبق `scopes_json` و تا زمان انقضا | دسترسی به DB/Secret، تغییر نقش، سایت/تسک دیگر، انتشار بدون مجوز |

هر بررسی مجوز در سرور و روی `site_id` نشست انجام می‌شود؛ نقش/شناسه ارسالی کلاینت نادیده گرفته می‌شود. رکورد `site_members` نقش را نگه می‌دارد و `agent_tokens` نقش مستقل از کاربر است.

## ۵. Idempotency، تاریخچه و Audit

- عملیات حساس (ایجاد سفارش/تسک، آپلود، انتشار، Rollback) باید `idempotency_key` بگیرند؛ رکورد در `idempotency_keys` با PK سایت‌محور ذخیره و نتیجه تکراری برگردد. تکرار با همان کلید و بدنه متفاوت باید 409 بدهد.
- تغییر وضعیت تسک/اجرا در `task_events` و عملیات حساس در `audit_events` ثبت شود؛ Audit فقط‌افزودنی است و حذف/تغییر آن برای ایجنت ممنوع است.
- لاگ‌ها و `payload_redacted` فقط شناسه‌های غیرحساس، کد دلیل، زمان UTC و نتیجه allow/deny دارند؛ Token/Cookie/ایمیل/تلفن/متن حساس ذخیره نمی‌شود.

## ۶. مهاجرت، Portability و Export

- مدل منطقی عمداً SQL استاندارد/JSON دارد و به نوع اختصاصی یک Vendor وابسته نیست؛ کلیدها UUID/ULID رشته‌ای، زمان‌ها UTC ISO-8601، پول به‌صورت عدد صحیح کوچک‌ترین واحد + ارز.
- هر Migration نسخه‌دار، فقط‌افزودنی و برگشت‌پذیر در سطح طرح است؛ تغییر مخرب نیازمند Backup و آزمون Restore است. هیچ Migration در این تسک ساخته نمی‌شود.
- Export هر سایت شامل Manifest نسخه‌دار (schema_version, exported_at, site_id), فایل JSON/NDJSON برای تمام موجودیت‌های سایت‌محور (صفحه، تنظیمات، ماژول، محصول، سفارش، تسک، Release، دامنه)، و فایل‌های رسانه با نام/Checksum است؛ Secretها، توکن‌ها و داده‌های خصوصی غیرضروری Export نمی‌شوند.
- بازیابی Export باید بتواند سایت را با همان `site_id`/کلیدها یا نگاشت جدید بازسازی کند و رابطه‌های ترکیبی را حفظ کند؛ آزمون Export/Restore پیش از مشتری واقعی الزامی است.

## ۷. وضعیت معیارهای پذیرش

| معیار | وضعیت | شاهد |
|---|---|---|
| همه entityهای tenant-scoped دارای مرز سایت مشخص باشند | برآورده | جدول بخش ۳؛ برای هر موجودیت سایت‌محور `site_id NOT NULL` و قاعده بخش ۱؛ `users` سراسری مستند شد |
| محدودیت‌های یکتا و foreign keyها تعریف شوند | برآورده | جدول بخش ۳ شامل یکتایی‌های `(site_id, slug)`، `(site_id, idempotency_key)`، hostname و FKهای ترکیبی `(site_id, id)` |
| هیچ داده دو سایت از طریق query مجاز قابل اختلاط نباشد | برآورده | قاعده `TenantContext`، FK ترکیبی، یکتایی سایت‌محور و ارجاع به آزمون‌های CT-01 تا CT-18 |
| مهاجرت و Export از ابتدا در مدل دیده شود | برآورده | بخش ۶ شامل Migration نسخه‌دار/برگشت‌پذیر، Manifest و Export کامل سایت‌محور و آزمون Restore |
