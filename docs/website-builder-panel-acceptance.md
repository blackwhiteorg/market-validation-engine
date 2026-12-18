# پذیرش پنل site-workspace و مسیرهای پیش‌نمایش خصوصی

**نوع سند:** مستند پذیرش (BUILDER) — Issue #701، تسک `workspace-preview-api-routes`  
**تاریخ:** 2026-12-17  
**دامنه:** `website-builder/src/api.mjs`، تست‌های `tests/api-preview*.test.mjs`، و همین سند.  
**وضعیت:** مسیرهای API پیش‌نمایش پیاده‌سازی و با تست آفلاین تأیید شدند؛ میزبان واقعی پیش‌نمایش (`sites.chabooksaz.ir/p/...`) در این تغییر فعال یا Deploy نشده است.

## ۱. مسیرهای API

| متد و مسیر | نقش مجاز | پاسخ موفق | رفتار خطا |
|---|---|---|---|
| `GET /api/v1/sites/{site_id}/previews/{release_id}` | هر عضو فعال سایت (`owner`، `editor`، `viewer`) | `200 {preview: {release_id, version_no, status, noindex: true}}` | بدون نشست `401`؛ غیرعضو یا سایت/نسخه ناموجود `404`؛ `release_id` نامعتبر `400` |
| `POST /api/v1/sites/{site_id}/previews/{release_id}/token` | `owner`، `editor` | `201 {preview: {release_id, version_no, status, preview_url, expires_at, noindex: true}}` | بدون CSRF `403`؛ `viewer` `403`؛ غیرعضو یا سایت/نسخه ناموجود `404`؛ نسخه نامعتبر برای پیش‌نمایش `409 preview_not_ready`؛ `ttl_seconds` نامعتبر `400 invalid_ttl` |

- بدنه اختیاری `POST .../token`: `{ "ttl_seconds": عدد صحیح ۱ تا ۶۰۴۸۰۰ }`. مقدار پیش‌فرض ۴۸ ساعت است.
- `preview_url` فقط در پاسخ صدور توکن برمی‌گردد و از پایه `https://sites.chabooksaz.ir/p/` به‌همراه توکن ۶۴ نویسه‌ای هگز ساخته می‌شود.
- هدرهای موفقیت طبق `preview-access.mjs` عبارت‌اند از `Cache-Control: private, no-store, max-age=0`، `X-Robots-Tag: noindex, nofollow, noarchive` و `Referrer-Policy: no-referrer`؛ پاسخ متادیتا `noindex: true` دارد.

## ۲. تصمیم دسترسی

- مطابق بخش «نقش‌ها» در `docs/website-builder-api-contract.md`، `viewer` فقط فراداده پیش‌نمایش را می‌خواند و نمی‌تواند توکن صادر کند.
- غیرعضو همان پاسخ یکسان `404` را می‌گیرد و در بدنه خطا هیچ شناسه سایت یا نسخه سایت دیگر برنمی‌گردد.
- عضویت و نقش فقط از نشست و `store.membership(site_id, user_id)` گرفته می‌شود؛ `user_id` و `site_id` بدنه/Query مجوز نیستند.
- `POST` هدر `X-CSRF-Token` معتبر می‌خواهد.

## ۳. ذخیره‌سازی امن توکن

- سرویس `createPreviewAccessService` از `website-builder/src/preview-access.mjs` استفاده می‌شود؛ توکن خام هرگز ذخیره نمی‌شود و فقط `SHA-256` آن نگه داشته می‌شود.
- آداپتور `api.mjs` به ترتیب این منابع را برای توکن‌ها می‌آزماید:
  1. متدهای بومی `store` (`saveToken`، `tokenByHash`، `revokeToken`، `revokeRelease`) اگر موجود باشند؛
  2. جدول موجود `release_preview_tokens` روی D1 وقتی `store.db.prepare` موجود است (بدون Migration جدید)؛
  3. نقشه حافظه درون‌نمونه‌ای برای تست/توسعه با `createStore`.
- ادغام نسخه‌های انتشار از `listReleases(site_id)` یا `getRelease(site_id, release_id)` همان `store` خوانده می‌شود و ردیف‌ها برای قرارداد `preview-access` به `release_id` نرمال می‌شوند.
- بررسی انقضا، ابطال، عدم تطابق سایت و وضعیت‌های مجاز (`preview_ready`، `needs_review`، `approved`) در `preview-access.mjs` انجام می‌شود؛ توکن منقضی یا نامعتبر با `404` رد می‌شود.

## ۴. اتصال پنل site-workspace

`website-builder/panel/site-workspace.js` از قبل همین قرارداد را انتظار دارد:

- `getPreview` پاسخ `{preview: {release_id, version_no?, status, expires_at?}}` را می‌خواند؛ اکنون `GET .../previews/{rid}` این پاسخ را می‌دهد.
- `issuePreviewToken` پاسخ `{preview: {release_id, version_no?, preview_url, expires_at, noindex: true}}` را می‌خواند؛ اکنون `POST .../previews/{rid}/token` این پاسخ را می‌دهد.
- در نتیجه وقتی `release` در نشانی صفحه `site-workspace.html?id=...&release=...` باشد، `previewMeta.phase` از `unavailable`/`error` به `ready` می‌رسد و دکمه «ساخت لینک پیش‌نمایش» لینک واقعی می‌سازد.
- صفحه site-workspace بازطراحی نشده و فقط قرارداد موجود به API واقعی وصل شده است.

## ۵. آزمون‌های اجراشده

| آزمون | نتیجه | پوشش |
|---|---|---|
| `node --test website-builder/tests/api.test.mjs website-builder/tests/api-security.test.mjs tests/panel-onboarding-workspace.test.mjs tests/api-preview.test.mjs` | ۱۵ از ۱۵ قبول | رگرسیون API امنیتی و پنل؛ قرارداد متادیتا/توکن؛ نقش‌ها و CSRF؛ جداسازی مستأجر و IDOR؛ نسخه آماده‌نبودن `409`؛ انقضا و توکن نامعتبر؛ اتصال واقعی کنترلر پنل به API |
| `node --test tests/api-preview-d1.test.mjs tests/api-preview.test.mjs tests/panel-onboarding-workspace.test.mjs` | ۸ از ۸ قبول | مسیر D1 با `node:sqlite` و Migrationهای ۰۰۰۱/۰۰۰۲؛ ذخیره فقط Hash؛ ادامه اعتبار توکن پس از نمونه تازه اپ؛ انقضا؛ `404` مستأجر دیگر |

تست D1 فقط وقتی `node:sqlite` موجود باشد اجرا می‌شود و در غیر این صورت با پیام `node:sqlite missing` skip می‌شود.

## ۶. محدودیت‌ها و شکاف‌های شناخته‌شده

- **میزبان پیش‌نمایش زنده نیست:** طبق یادداشت `preview-access.mjs`، دامنه `sites.chabooksaz.ir` و TLS آن فعال نیست؛ این تسک DNS/TLS یا Deploy انجام نداده و لینک ساخته‌شده تا فعال‌شدن آن میزبان باز نمی‌شود.
- **مسیر `/p/{token}` در Worker:** این تسک فقط مسیرهای API فضای کاری را وصل کرد. `worker.mjs` برای سرو صفحه پیش‌نمایش به Store با متدهای `saveToken/tokenByHash/revokeToken/revokeRelease/assets` نیاز دارد؛ در حالت D1 این متدها در `d1-release-store.mjs` اضافه نشده‌اند و Worker همچنان fail-closed است. آداپتور داخل `api.mjs` توکن‌ها را در جدول `release_preview_tokens` ذخیره می‌کند.
- **دارایی‌های پیش‌نمایش:** آداپتور API برای `assets` فقط متد بومی `store.assets` را می‌بیند؛ در نبود آن فهرست خالی برمی‌گرداند. رندر صفحه پیش‌نمایش در دامنه این تسک نبود.
- **تست مرورگر واقعی:** پنل با `createWorkspaceApi` و `fetchImpl` متصل به `app.fetch` تست شد؛ تست End-to-End مرورگر یا Worker مستقر اجرا نشد.

## ۷. آزمون قرارداد متن مشتری و دسترس‌پذیری صفحات موجود پنل (Issue #714)

**تاریخ:** 2026-12-17 — تسک `panel-customer-facing-a11y-contracts-20261217`

آزمون آفلاین `tests/panel-customer-facing-a11y-contracts.test.mjs` با `node --test` و بدون مرورگر، شبکه یا سرویس پولی اضافه شد. صفحات بررسی‌شده: `index.html`، `dashboard.html`، `onboarding.html`، `site-creation-wizard.html`، `site-workspace.html` و `request-center.html`.

پوشش آزمون:

- `lang="fa"`، `dir="rtl"`، متای viewport، وجود `<main>` و `<h1>` و متن فارسی در همهٔ صفحات موجود.
- برچسب یا aria برای هر `input`/`select`/`textarea` (به‌جز hidden)، نام دسترس‌پذیر فارسی برای هر دکمه، `aria-pressed` برای دکمه‌های انتخابی `data-type`/`data-tpl` و `role="alert"` یا `aria-live` برای هر ظرف خطا با کلاس `err`/`alert`.
- نبود واژه‌های داخلی (`GitHub`، `Supabase`، `Issue`، `PR`، `Agent`، `Bot`، `Branch`، `Commit`، `Repository`، `Workflow`) و کلید خام وضعیت در متن نمایش‌پذیر HTML و رشته‌های دارای متن فارسی در `website-builder/panel/*.{html,js,mjs}`. نشانی‌های URL از این جست‌وجو کنار گذاشته می‌شوند.
- نبود UI چت مستقیم دائمی: نبود واژه/برچسب چت، markup ویجت چت، `iframe` و WebSocket/EventSource در صفحات؛ عبارت «این فرم گفت‌وگوی مستقیم نیست.» در `request-center.html` حفظ شده است.
- نگاشت‌های وضعیت (`STATUS_VIEW`)، نوع درخواست (`TASK_TYPES`)، وضعیت تحویل (`DELIVERY_LABELS`) و قالب‌ها (`TEMPLATES`) برچسب فارسی دارند و مقدار جایگزین وضعیت ناشناخته فارسی است.
- یک آزمون منفی بررسی می‌کند که همین قراردادها نقض واقعی (زبان/جهت، viewport، main، واژه داخلی، چت، aria-pressed، role=alert، label) را تشخیص می‌دهند.

اصلاح‌های واقعی در `website-builder/panel/`:

- `dashboard.html`: پوشش اصلی از `<div class="wrap">` به `<main class="wrap">` تغییر کرد.
- `site-creation-wizard.html`: پیام‌های خطای اعتبارسنجی `role="alert"` گرفتند و `input#name` صفت‌های `aria-required`، `aria-invalid` و `aria-describedby` گرفت.
- `request-center.html`: مقدار جایگزین `typeLabel` برای نوع ناشناخته از کلید خام به «درخواست» تغییر کرد؛ دکمه‌های نوع درخواست در `role="group"` با `aria-labelledby` قرار گرفتند و `aria-pressed` گرفتند؛ خطای `textarea` با `role="alert"` و `aria-invalid`/`aria-describedby` پیوند خورد.

خروجی واقعی آزمون در 2026-12-17:

```
node --test tests/panel-customer-facing-a11y-contracts.test.mjs tests/panel-onboarding-workspace.test.mjs tests/panel-site-delivery.test.mjs tests/panel-template-wiring.test.mjs tests/panel-auth-index-contract.test.mjs tests/request-center.test.mjs tests/site-creation-wizard.test.mjs tests/panel-auth-flow.test.mjs
# tests 28, pass 28, fail 0
```

محدودیت‌ها و موارد نامطمئن:

- این آزمون ایستا است؛ هیچ صفحه‌ای در مرورگر واقعی باز یا با صفحه‌خوان آزمایش نشد و ادعای رفتار مرورگری مطرح نیست.
- نشانی عمومی سایت در `site-delivery.js` روی دامنهٔ `github.io` است؛ متن نمایش‌داده‌شده به مشتری شامل خود نشانی است. تغییر دامنه در دامنهٔ این تسک نبود و بررسی واژه‌ها نشانی‌ها را کنار می‌گذارد.
- آزمون‌های مرورگری موجود (`panel-dashboard-browser` و `request-center-browser`) در این اجرا اجرا نشدند.

## مدیریت سایت (#826)

- `updateSite` با `PATCH /sites/{id}` فقط نام و وضعیت را می‌فرستد؛ کنترل‌های تغییر نام/وضعیت فقط برای مالک/ویرایشگر است، تغییر وضعیت تأیید می‌خواهد و خطاهای ۴۰۱/۴۰۳/۴۰۴/۴۲۲/۴۰۹/شبکه فارسی با حفظ وضعیت قبلی‌اند. تست آفلاین: `tests/panel-site-lifecycle.test.mjs` (۶ از ۶ قبول).

## نقش عضو در پاسخ GET /sites/:id (#840)

- `GET /sites/{site_id}` برای عضو فعال همان `role` (`owner|editor|viewer`) را در `site.role` برمی‌گرداند؛ غیرعضو و سایت ناموجود `404` و بدون توکن `401` می‌گیرند و `owner_id` یا فیلد خصوصی افشا نمی‌شود.
- `site-workspace.js` بدون تغییر، این نقش را در `getSite` می‌خواند و `canEdit` برای `viewer` نادرست و برای `owner/editor` درست است. تست آفلاین: `tests/website-builder-site-patch.test.mjs` و `tests/panel-site-lifecycle.test.mjs` (۱۲ از ۱۲ قبول).
