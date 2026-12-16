# بسته خروجی قابل انتقال سایت

`site_export.py` طبق `docs/website-builder-portability.md` و `docs/website-builder-portability-manifest.sample.json`:

- `export_site(repo, site_id, now=None, package_id=None)`: فقط رکوردهای همان `site_id` را در `data/site.json`، `data/settings.json`، `data/<entity>.ndjson` (صفحات، ماژول‌ها، دسته‌ها، محصولات، سفارش‌ها، اقلام سفارش، نسخه‌ها، دامنه‌ها) و `media/media.json` + فایل‌های رسانه با نام امن `media/<id>/<sha256>.<ext>` بسته‌بندی می‌کند.
- Manifest با `format: mve.site-package`، `schema_version: {1,0}`، `package_id`، `exported_at`، generator، site، scope، counts، `files[]` با `sha256`/`bytes`، media و `manifest_sha256` تولید می‌شود؛ دو Export از یک وضعیت همان checksum فایل‌ها را می‌دهد و `manifest_sha256` فقط با تغییر محتوا/فراداده عوض می‌شود.
- کلیدهای حساس (`secret`, `token`, `password`, `api_key`, `private_key`, `credential`, `authorization`, `cookie`) از settings و JSON رکوردها حذف می‌شوند؛ ارجاع به رسانه/دسته/سفارش خارج از سایت با `E-SCOPE` رد می‌شود؛ نام اصلی رسانه پاک‌سازی می‌شود.
- `verify_package(pkg)`: بررسی format/نسخه (`E-VERSION`)، checksum و فهرست فایل‌ها (`E-CHECKSUM`/`E-MANIFEST`)، `manifest_sha256`، media checksum و `site_id` همه ردیف‌ها (`E-MEDIA`/`E-SCOPE`).
- امضا/رمزگذاری (Ed25519/AES-GCM) و Import در این تسک نیست؛ اتصال به D1/R2 و ذخیره‌سازی واقعی نیز گام بعدی است.
