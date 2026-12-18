# شکاف قرارداد Edge API با پنل و قرارداد API سایت‌ساز

**تاریخ مشاهده:** 2026-12-18 (UTC) — ممیزی Issue #839  
**مبنا:** `origin/main` در commit `fce68d8ef5dec49e916d4c214fee59d865431d11`

## وضعیت تأییدشده

1. تابع `supabase/functions/website-builder-api/index.ts` مسیرهای زیر را ندارد:
   - `GET /sites/{site_id}/pages`
   - `GET /sites/{site_id}/previews/{release_id}`
   - `POST /sites/{site_id}/previews/{release_id}/token`
2. در همان تابع، `POST /sites` و `POST /sites/{site_id}/requests` هدر `Idempotency-Key` را اجباری نمی‌کنند؛ در حالی که قرارداد `docs/website-builder-api-contract.md` (بخش‌های ۳ و ۶) این هدر را اجباری کرده و برای ثبت درخواست پاسخ `202` خواسته است، اما تابع `201` برمی‌گرداند.
3. پنل در `website-builder/panel/site-workspace.js` این مسیرها را فراخوانی می‌کند: `/sites/{id}/pages`، `/sites/{id}/previews/{rid}` و `/sites/{id}/previews/{rid}/token`. همچنین `website-builder/panel/app.js` و `request-center.js` هدر `Idempotency-Key` را می‌فرستند.
4. پیاده‌سازی Node/D1 در `website-builder/src/api.mjs` مسیرهای پیش‌نمایش و کنترل Idempotency را دارد؛ بنابراین اختلاف، میان Edge Function و پیاده‌سازی Node/قرارداد است، نه نبود کد مرجع.

## اثر

حتی پس از رفع مانع استقرار (Issue #823 F1)، فضای کاری برای فهرست صفحه‌ها و پیش‌نمایش با `404` مواجه می‌شود و `POST /sites` یا `POST /sites/{site_id}/requests` بدون کنترل Idempotency می‌تواند در retry اتصال، داده تکراری بسازد. تست‌های آفلاین موجود این شکاف را در برابر Edge Function آشکار نمی‌کنند.

## اقدام لازم

هم‌راستاسازی `supabase/functions/website-builder-api/index.ts` با قرارداد و پنل، به‌همراه تست قراردادی که وجود مسیرها، نقش‌ها، پاسخ `202` ثبت درخواست و اجباری‌بودن `Idempotency-Key` را روی Edge Function بررسی کند. این اقدام از طریق تسک Fixer و سپس راستی‌آزمای مستقل انجام می‌شود.

## معیار پذیرش

- سه مسیر گمشده در Edge Function با وضعیت‌های موفق/خطای مطابق قرارداد پاسخ دهند.
- `POST /sites` و `POST /sites/{site_id}/requests` بدون `Idempotency-Key` معتبر رد شوند و درخواست تکراری با بدنه یکسان پاسخ اولیه را برگرداند.
- `POST /sites/{site_id}/requests` پاسخ `202` بدهد.
- تست‌های قراردادی جداگانه برای Edge Function پاس شوند و راستی‌آزمای مستقل آن را تأیید کند.

این سند صرفاً شواهد ممیزی را ثبت می‌کند و ادعای استقرار، رفع یا ادغام ندارد.
