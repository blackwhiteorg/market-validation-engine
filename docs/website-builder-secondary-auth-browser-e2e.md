# تست E2E آفلاین احراز هویت صفحات ثانویه پنل (#807)

## هدف
اثبات رفتار احراز هویت MVEAuth در چهار صفحه ثانویه پنل:
`onboarding.html`، `site-creation-wizard.html`، `request-center.html` و `site-workspace.html`.

## هارنس آفلاین
فایل تست: `tests/panel-secondary-auth-browser-e2e.test.mjs`

- سرور محلی HTTP در `127.0.0.1` با پورت تصادفی، فایل‌های `website-builder/panel` را سرو می‌کند.
- استاب Supabase Auth در مسیر `/auth/v1/user` فقط برای توکن آزمایشی `test-session-token` پاسخ 200 و بدون توکن پاسخ 401 می‌دهد.
- استاب API در مسیرهای `/functions/v1/website-builder-api/*` و `/api/v1/*` بدون هدرهای `Authorization` و `apikey` پاسخ 401 می‌دهد، در غیر این صورت پاسخ موفق می‌دهد.
- هیچ اتصال واقعی به Supabase یا GitHub و هیچ Secret/PII واقعی استفاده نمی‌شود.

## پوشش تست‌ها
1. سرو شدن هر چهار صفحه و ماژول‌های آن‌ها، وجود `MVEAuth`، `credentials: 'omit'` و نبود هرگونه ارجاع به csrf یا cookie.
2. صفحه onboarding: ساخت سایت بدون نشست 401 و با نشست دارای `Bearer` و `apikey`؛ نبود cookie و `X-CSRF-Token`.
3. صفحه site-creation-wizard: خواندن تنظیمات قالب 401 بدون نشست و موفق با نشست.
4. صفحه request-center: فهرست سایت‌ها 401 بدون نشست و موفق با نشست.
5. صفحه site-workspace: بارگذاری سایت 401 بدون نشست و موفق با نشست.

## محدودیت
Playwright یا مرورگر headless در این محیط نصب نیست؛ بنابراین تست به‌صورت هارنس DOM/API آفلاین با استاب fetch و سرور محلی اجرا می‌شود و اجرای واقعی مرورگر پوشش داده نشده است. Deploy زنده نیز اجرا نشد.
