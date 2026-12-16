# ویزارد ساخت سایت — Issue #354

**وضعیت:** کد و تست آفلاین؛ بدون API/DB/Deploy یا تست زنده. تغییر در رده `review` است و تا ادغام مالک اعمال نمی‌شود.

- `website-builder/panel/site-creation-wizard.js` و `.html`: ویزارد دو گامی RTL، اعتبارسنجی، آداپتور API و Idempotency.
- `tests/site-creation-wizard.test.mjs` و `tests/test_site_creation_wizard.py`: تست آفلاین موفقیت، خطا و Idempotency.

**اتصال:** `POST /api/v1/sites` با `credentials:'include'`، `X-CSRF-Token` از `<meta name="csrf-token">` و `Idempotency-Key` پایدار در retry؛ بدنه `{name, site_type}` (`corporate|catalog|shop`). `template_id` به دلیل `additionalProperties:false` در `SiteCreate` فرستاده نمی‌شود و روی نتیجه و رویداد `mve:site-created` برمی‌گردد؛ ذخیره در `PUT /sites/{id}/settings` به قرارداد فضای سایت موکول است. خطاها به پیام فارسی نگاشت می‌شوند و مجوز واقعی سمت سرور است. PR #320 ادغام نشده؛ اتصال واقعی و مرورگر در gateهای #345/#357/#248 بررسی می‌شود.
