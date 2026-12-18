# جریان ساخت سایت و تنظیمات پنل روی API زنده

این سند نتیجه انتقال جریان ساخت سایت، فضای کاری و ذخیره/بازخوانی قالب پنل به Edge Function زنده `website-builder-api` را ثبت می‌کند.

## آدرس و احراز هویت

- آدرس پیش‌فرض صفحه‌های پنل، ویزارد و ذخیره قالب: `/functions/v1/website-builder-api`
- `createWorkspaceApi` برای سازگاری با فراخوانی‌های قدیمی بدون `baseUrl`/`getAccessToken` مسیر قدیمی را نگه می‌دارد؛ صفحه فضای کاری همیشه `baseUrl` زنده را صریح می‌فرستد و درخواست‌های پنل به مسیر قدیمی وابسته نیستند.
- امکان تنظیم آدرس با `baseUrl` در سازنده‌های پنل، متای `website-builder-api-base` یا `MVE_WEBSITE_BUILDER_API_BASE` وجود دارد؛ `MVE_API_BASE` فقط برای سازگاری صریح قدیمی پشتیبانی می‌شود.
- درخواست‌ها هدر `Authorization: Bearer <access_token>` را از Supabase Auth می‌فرستند (`getAccessToken`، `MVE_GET_ACCESS_TOKEN`، `MVEAuth.getSession()` یا نشست ذخیره‌شده مرورگر).
- درخواست‌ها با `credentials: 'omit'` ارسال می‌شوند؛ نه کوکی نشست لازم است و نه `X-CSRF-Token`. هیچ کلید سرویس یا Secret در مرورگر یا کد پنل وجود ندارد.
- ماژول‌های به‌روز‌شده: `website-builder/panel/site-creation-wizard.js`، `site-workspace.js`، `template-persistence.js`، `live-api-base.js`، `app.js`، `dashboard.js`، `request-center.js`، `leads.js` و صفحه‌های `site-creation-wizard.html`، `site-workspace.html`، `index.html`، `dashboard.html`، `request-center.html` و `leads.html`.
- در #825 آدرس پیش‌فرض صفحه‌های ورود، داشبورد، مرکز درخواست و سرنخ‌ها به `/functions/v1/website-builder-api` منتقل شد و دیگر ارجاع پیش‌فرضی به مسیر قدیمی پیشین ندارند. `MVE_API_BASE` فقط به‌عنوان سازگاری صریح قدیمی باقی مانده است.

## قرارداد پیکربندی عمومی پنل (#824)

- منبع واحد پیکربندی عمومی پنل، `website-builder/panel/config.js` است. `request-center.js`، `site-workspace.js`، `site-creation-wizard.js` و `supabase-auth.js` مستقیماً از آن import می‌کنند؛ `dashboard.js` و `leads.js` پس از بارگذاری `supabase-auth.js` از `window.MVE_PANEL_CONFIG` نصب‌شده استفاده می‌کنند و `app.js` نشانی و کلید را از طریق `supabase-auth.js`/`live-api-base.js` و مقادیر نصب‌شده توسط `config.js` می‌خواند.
- سه مقدار عمومی خوانده می‌شود: `MVE_SUPABASE_URL` (نشانی عمومی پروژه Supabase)، `MVE_SUPABASE_ANON_KEY` (فقط کلید publishable/anon) و `MVE_WEBSITE_BUILDER_API_BASE` (نشانی زنده API با پیش‌فرض `/functions/v1/website-builder-api`).
- اولویت خواندن مقادیر: `globals > MVE_CONFIG > meta > live`. جزئیات: برای Supabase ابتدا `MVE_SUPABASE_URL`/`MVE_SUPABASE_ANON_KEY`، سپس `MVE_CONFIG` (و `MVE_SUPABASE` برای سازگاری) و سپس متاهای `mve-supabase-url` و `mve-supabase-anon-key`؛ برای نشانی API ابتدا `MVE_WEBSITE_BUILDER_API_BASE`، سپس `MVE_CONFIG.websiteBuilderApiBase`، سپس متای `website-builder-api-base`، سپس `MVE_API_BASE` صریح قدیمی و در پایان پیش‌فرض زنده.
- `readPanelConfig(win)` مقادیر را می‌خواند و `installPanelConfig(win)` نتیجه را روی `MVE_PANEL_CONFIG` (و `PANEL_CONFIG` صادرشده) نصب می‌کند؛ `isPanelConfigured(win)` و `assertPanelConfigured({ auth, fetchImpl, win })` وضعیت پیکربندی را بررسی می‌کنند.
- شکل عمومی و خالی پیکربندی در `PANEL_PUBLIC_CONFIG_EXAMPLE = { supabaseUrl: '', supabaseAnonKey: '', websiteBuilderApiBase: '/functions/v1/website-builder-api' }` و در فایل `website-builder/panel/config.example.js` (به‌صورت `globalThis.MVE_CONFIG`) آمده است؛ مقادیر واقعی باید هنگام استقرار از طریق globals، متا تگ‌ها یا Secrets/متغیرهای محیطی تزریق شوند و هرگز در مخزن یا فایل نمونه قرار نگیرند.
- حالت پیکربندی‌نشده: اگر `MVE_SUPABASE_URL` یا `MVE_SUPABASE_ANON_KEY` خالی باشد، `configured=false` می‌شود، پیام فارسی «پیکربندی سامانه کامل نیست. برای پیگیری با پشتیبانی تماس بگیرید.» نمایش داده می‌شود و `panelConfigError()` خطایی با `code: 'config_missing'` و `retryable: false` می‌سازد. `createRequestCenterApi`، `createSitesApi` و `createWorkspaceApi` پیش از هر `fetch` متوقف می‌شوند و داشبورد و سرنخ‌ها نیز در `load()` هیچ درخواست شبکه‌ای نمی‌فرستند.
- ممنوعیت Secret: فقط کلید publishable/anon مجاز است؛ هیچ کلید `service_role`، Secret یا کلید واقعی نباید در کد، مستندات، `config.example.js` یا مخزن باشد. درخواست‌ها با `credentials: 'omit'` و هدرهای `apikey`/`Authorization` انجام می‌شوند.
- آزمون‌های آفلاین: `node --test tests/panel-dashboard-delivery.test.mjs tests/panel-shop-orders.test.mjs tests/panel-template-wiring.test.mjs tests/request-center.test.mjs tests/panel-auth-flow.test.mjs tests/panel-leads-offline.test.mjs` (اولویت پیکربندی، نصب، نبود Secret، توقف پیش از درخواست، آدرس زنده و سازگاری قدیمی).
- محدودیت: در تغییر #824 فایل‌های HTML جداگانه ویرایش نشدند چون سقف ۱۲ فایل `AGENT_APPLY` اجازه نمی‌داد؛ بارگذاری پیکربندی از طریق گراف import ماژول‌ها انجام می‌شود، نه تگ اسکریپت جداگانه. اجرای زنده Supabase و مرورگر واقعی در این محیط بررسی نشد.

## قرارداد تنظیمات

- `GET /sites/{id}/settings`: فقط اعضای فعال سایت (owner/editor/viewer) با JWT معتبر؛ پاسخ `{ok:true,settings:{site_id,settings_json,version,updated_at}}`.
- `PUT /sites/{id}/settings`: فقط owner یا editor؛ بدنه `{settings_json, expected_version}`؛ ناسازگاری `expected_version` یا تعارض هم‌زمانی پاسخ `409` می‌دهد.
- کاربر بدون نشست `401`، غیرعضو یا سایت ناموجود `404` و viewer در نوشتن `403` می‌گیرد.
- `saveTemplate` پس از PUT، تنظیمات را دوباره با GET بازخوانی می‌کند و در صورت برنگشتن `template_id` خطای فارسی قابل تلاش مجدد می‌دهد.

## آزمون‌های آفلاین

- `node --test tests/template-persistence.test.mjs`: ذخیره و بازخوانی قالب پس از ساخت سایت با Bearer، نبود مسیر قدیمی پیشین، کوکی و CSRF، و نگاشت خطاهای 401/404/409 به پیام فارسی.
- `node --test tests/panel-dashboard-delivery.test.mjs tests/panel-template-wiring.test.mjs tests/request-center.test.mjs`: پاسخ‌های mock هم‌شکل Edge Function برای `GET/POST /sites`، مرکز درخواست (ثبت، فهرست، جزئیات، رویدادها) و سرنخ‌ها (فهرست و تغییر وضعیت)، با بررسی آدرس پیش‌فرض، متای `website-builder-api-base`، هدر `apikey`/Bearer، `credentials: "omit"` و پیام فارسی خطاهای 401/403/404/409/422/429.
- `node --test tests/site-creation-wizard.test.mjs tests/panel-onboarding-workspace.test.mjs tests/panel-site-delivery.test.mjs tests/panel-template-wiring.test.mjs tests/api-preview.test.mjs`: سازگاری جریان ساخت سایت، فضای کاری و پیش‌نمایش با آدرس زنده.
- آزمون‌های قرارداد موجود `tests/website-builder-private-api-contract.test.mjs` و `tests/website-builder-private-api-isolation.test.mjs` مالکیت و نقش owner/editor، محدودیت viewer و بررسی RLS/`site_settings` را پوشش می‌دهند.

## محدودیت‌ها

- آزمون زنده Supabase، مرورگر واقعی و Deno در این محیط اجرا نشد؛ نتیجه آزمون‌ها بر پایه mock آفلاین است.
- مسیرهای قدیمی در صفحه‌های ورود، داشبورد، مرکز درخواست و سرنخ‌ها دیگر پیش‌فرض نیستند (#825)؛ با این حال `createWorkspaceApi` برای فراخوانی‌های قدیمی بدون `baseUrl` و همچنین `MVE_API_BASE` صریح، سازگاری خود را حفظ کرده‌اند. تغییر جداگانه‌ای در احراز هویت (#710)، لاگ درخواست (#682) یا تحویل داشبورد (#722) انجام نشد.
