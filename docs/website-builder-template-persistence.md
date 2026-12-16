# ماندگاری قالب انتخابی و همگام‌سازی داشبورد (#408)

این سند نقطه اتصال ماژول `website-builder/panel/template-persistence.js` را برای ذخیره `template_id` در تنظیمات سایت و به‌روزرسانی فهرست داشبورد پس از رویداد `mve:site-created` توضیح می‌دهد. هیچ API، جدول یا سرویس جدیدی ساخته نشده و همه درخواست‌ها با adapter و `fetch` تزریق‌پذیر تست آفلاین می‌شوند.

## قرارداد Settings

- خواندن: `GET /api/v1/sites/{site_id}/settings` با `credentials:'include'` و پاسخ `{settings:{settings_json, version, updated_at}}`.
- نوشتن: `PUT /api/v1/sites/{site_id}/settings` با بدنه `{settings_json, expected_version}` و هدر `X-CSRF-Token` برای درخواست غیر GET.
- `saveTemplate(siteId, templateId)` ابتدا تنظیمات فعلی را می‌خواند، `template_id` را به `settings_json` اضافه می‌کند (بقیه کلیدها حفظ می‌شوند) و با `expected_version` فعلی PUT می‌کند. قالب باید یکی از `TEMPLATES` ویزارد باشد.
- خطاها به پیام فارسی قابل‌فهم نگاشت می‌شوند: 401 نشست، 403/404 دسترسی یا نبود سایت، 409 تعارض هم‌زمانی تنظیمات (retryable)، 422 اعتبارسنجی، 429 محدودیت نرخ، 5xx خطای موقت سرور و خطای شبکه. این مسیر هیچ‌گاه `POST /sites` نمی‌زند؛ پس تلاش دوباره برای ذخیره تنظیمات سایت تکراری نمی‌سازد.

## نقطه اتصال ویزارد

در `website-builder/panel/site-creation-wizard.html` پس از موفقیت `w.submit()`، سایت با `template_id` برگشتی ساخته شده است. برای ماندگاری قالب:

```js
import { createTemplateSettingsApi, persistCreatedSiteTemplate } from './template-persistence.js';
const settingsApi = createTemplateSettingsApi({ getCsrfToken: () => document.querySelector('meta[name="csrf-token"]')?.content || '' });
// پس از ساخت موفق site:
const saved = await persistCreatedSiteTemplate({ site, api: settingsApi });
// فقط پس از ذخیره موفق رویداد را بفرستید:
window.dispatchEvent(new CustomEvent('mve:site-created', { detail: saved }));
```

اگر ذخیره تنظیمات شکست خورد، سایت ساخته شده است؛ پیام خطای `err.message` را نشان دهید و دوباره فقط `persistCreatedSiteTemplate` را صدا بزنید (نه ساخت سایت). `template_id` در `POST /sites` فرستاده نمی‌شود چون `SiteCreate` در قرارداد فعلی `additionalProperties:false` دارد.

## نقطه اتصال داشبورد

`website-builder/panel/dashboard.js` یک IIFE است و فهرست را با `GET /api/v1/sites?page=1&per_page=12` می‌گیرد. برای همگام‌سازی با رویداد ویزارد، در همان صفحه یا پس از بارگذاری داشبورد:

```js
import { createDashboardApi, createDashboardSync } from './template-persistence.js';
const sync = createDashboardSync({
  api: createDashboardApi({ getCsrfToken: () => '' }),
  onChange: ({ sites, page, pages }) => { /* state.sites/page/pages و renderList() در داشبورد */ },
});
sync.start(); // شنونده mve:site-created؛ در هر رویداد GET /sites?page=1&per_page=12
```

پاسخ سرور منبع حقیقت است؛ ردیف‌های تکراری بر اساس `id` حذف می‌شوند و اگر سایت تازه در صفحه اول پاسخ سرور نبود، `missing_created_id` گزارش می‌شود تا داشبورد پیام تازه‌سازی نشان دهد و ردیف ساختگی نسازد. `sync.stop()` شنونده را جدا می‌کند و `sync.sync(page)` برای بارگذاری دستی صفحه‌ها قابل استفاده است.

## آزمون

`tests/template-persistence.test.mjs` با `node --test` اجرا می‌شود و ادغام تنظیمات، حفظ کلیدهای موجود، هدرها، نگاشت خطاها، عدم ساخت سایت تکراری، همگام‌سازی رویداد با `GET /sites`، حذف تکراری و جداسازی شنونده را پوشش می‌دهد.
