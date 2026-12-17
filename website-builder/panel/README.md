# داشبورد و فهرست سایت‌های مشتری

## تحویل سایت منتشرشده در پنل (#683)
- `site-delivery.js` وضعیت تحویل را از `GET /sites/{id}` و `GET /sites/{id}/tasks` می‌سازد: «در حال ساخت»، «آماده پیش‌نمایش»، «منتشر شد» و «خطا»؛ فقط برای سایت فعال با `public_slug` معتبر، نشانی عمومی با `publicSiteUrl` ساخته می‌شود و در غیر این صورت هیچ لینکی نمایش داده نمی‌شود.
- `site-workspace.html` بخش «تحویل سایت» را با وضعیت، آخرین به‌روزرسانی، دکمه‌های «باز کردن سایت» و «کپی لینک» و راهنمای فارسی نمایش می‌دهد؛ خطای دسترسی (`403/404`) در controller باعث نمایش پیام «این سایت پیدا نشد.» یا «دسترسی ندارید.» بدون افشای داده سایت می‌شود.
- تست‌های آفلاین در `tests/panel-site-delivery.test.mjs` هستند. شواهد بازشدن زنده سایت آزمایشی در این اجرا به‌دست نیامد (نشانی `sites/demo-*` روی GitHub Pages در زمان بررسی HTTP 404 برگرداند)؛ اتصال به API مستقرشده Supabase نیز هنوز فعال نیست.

## ورود و ثبت‌نام مشتری (#700)
- `index.html` + `app.js`: صفحه RTL و موبایل‌اول با API واقعی `/auth/session`، `/auth/signup`، `/auth/login` و `/auth/logout`، بدون ذخیره نشست در `localStorage`؛ ساخت سایت با `POST /sites` و `Idempotency-Key` و فهرست از `GET /sites`. خروج به `./index.html` برمی‌گردد. تست‌های `panel-auth-flow` و `panel-auth-index-contract` بدون skip اجرا می‌شوند؛ اجرای مرورگری بررسی نشده است.

- `dashboard.html` + `dashboard.js`: داشبورد RTL و موبایل‌اول متصل به `GET /api/v1/sites?page=N&per_page=12` با کوکی نشست (`credentials: same-origin`).
- فهرست فقط از پاسخ API ساخته می‌شود (نام، نوع، وضعیت، آخرین به‌روزرسانی)؛ هیچ داده نمونه یا شمارنده ساختگی وجود ندارد. صفحه‌بندی با `page/total_pages`، حالت خالی «هنوز سایتی نساخته‌اید»، اسکلت بارگذاری و خطای قابل تلاش دوباره (401/403/404/429/422/شبکه) پیاده شده است.
- مالکیت سمت سرور اعمال می‌شود؛ پنل فقط `GET /sites` را با نشست صدا می‌زند و `user_id`/`site_id` از ورودی نمی‌گیرد. متن‌ها با `textContent` درج می‌شوند.
- خروج با `POST /auth/logout` و `X-CSRF-Token` از کوکی `mve_csrf`؛ چیزی در `localStorage` ذخیره نمی‌شود.
- لینک ساخت سایت به `onboarding.html` و لینک هر کارت به `site-workspace.html?id=...` است؛ این دو صفحه در این تسک ساخته نشده‌اند. اجرای مرورگری و اتصال به بک‌اند واقعی بررسی نشده است.
- وضعیت تحویل کارت‌ها (#722): `dashboard.html` ماژول `site-delivery.js` را بارگذاری می‌کند و `dashboard.js` با `buildDelivery` از همان پاسخ `GET /sites` وضعیت «در حال ساخت/آماده پیش‌نمایش/منتشر شد/خطا/بایگانی» و پیام فارسی را نشان می‌دهد. فقط سایت `active` با `public_slug` معتبر لینک عمومی، دکمه «باز کردن سایت» و «کپی لینک» دارد؛ برای بقیه هیچ نشانی نمایش داده نمی‌شود. تست آفلاین: `tests/panel-dashboard-delivery.test.mjs`.

## اتصال ویزارد به ذخیره قالب و همگام‌سازی داشبورد (#519)

- `site-creation-wizard.html` پس از `POST /sites` با `persistCreatedSiteTemplate` از `template-persistence.js` قالب انتخابی را با `PUT /sites/{id}/settings` ذخیره می‌کند. `createSiteCreationFlow` در `site-creation-wiring.js` این جریان را مدیریت می‌کند.
- رویداد `mve:site-created` فقط پس از ذخیره موفق قالب روی `window` ارسال می‌شود و `detail` آن سایت ذخیره‌شده با `settings_version` است.
- اگر ذخیره قالب خطا بدهد، پیام فارسی نمایش داده می‌شود و دکمه «تلاش دوباره برای ذخیره قالب» فقط `PUT settings` را دوباره انجام می‌دهد؛ `POST /sites` دوباره صدا زده نمی‌شود.
- `dashboard.js` شنونده `mve:site-created` است و با دریافت رویداد، `GET /sites?page=1&per_page=12` را دوباره می‌خواند و فهرست را فقط از پاسخ سرور می‌سازد.
- تست آفلاین این اتصال در `tests/panel-template-wiring.test.mjs` است.
