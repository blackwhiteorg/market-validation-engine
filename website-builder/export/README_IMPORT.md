# Import/Restore بسته `mve.site-package`

`site_import.py` بسته خروجی سایت را اعتبارسنجی و بازیابی می‌کند:

- `verify_package(pkg, limits=None)`: format، `schema_version` و رمزنگاری پشتیبانی‌نشده (`E-VERSION`/`E-DECRYPT`)، `manifest_sha256` و فهرست فایل‌ها (`E-MANIFEST`)، مسیرهای مجاز و سقف تعداد/حجم/نوع فایل (`E-CONTAINER`)، checksum/bytes (`E-CHECKSUM`)، رسانه و MIME/Magic/پسوند (`E-MEDIA`)، `site_id` و ارجاع‌های خارج از بسته (`E-SCOPE`) و کلید حساس (`E-SECRET`). سقف پیش‌فرض: ۶۴ فایل، ۸ MiB برای هر فایل و کل بسته، و ۱ MiB برای Manifest؛ فایل‌های غیرمجاز مانند `.sh`/`.exe` و محتوای اجرایی با MIME تصویری رد می‌شوند.
- `import_package(pkg, store, target_site_id, regenerate_ids=False, limits=None)`: ابتدا همه اعتبارسنجی و نگاشت شناسه‌ها انجام می‌شود و فقط در پایان داده در سایت مقصد منتشر می‌شود؛ اگر سایت مقصد از قبل در `store` باشد بدون تغییر رد می‌شود (`E-SCOPE`) و خطا هیچ داده‌ای منتشر نمی‌کند. با سایت مقصد برابر مبدأ شناسه‌ها حفظ می‌شوند (round-trip با همان `files[].sha256`) و در غیر این صورت شناسه‌ها، ارجاع‌ها و `storage_key`ها تازه می‌شوند. گزارش فقط شناسه/شمارش/`id_map`/`storage_key` دارد و محتوا یا Secret ندارد.

تست‌ها: `python3 -m unittest tests.test_site_import tests.test_site_export -v` شامل چرخه واقعی `export_site` → `import_package` و مقایسه محتوا/رسانه، رد فایل اجرایی/پسوند ممنوع، سقف حجم و نسخه/رمزنگاری ناسازگار است. تست مسیر HTTP با D1/R2: `node --test website-builder/tests/site-import-http-adapter.test.mjs`.

محدودیت: تست Python درون‌حافظه‌ای است؛ D1/R2 در تست Node پوشش داده می‌شود و بسته رمزگذاری‌شده/امضاشده در Python پشتیبانی نمی‌شود (بسته رمزگذاری‌شده رد می‌شود).
