# Import/Restore بسته `mve.site-package`

`site_import.py` بسته خروجی سایت را اعتبارسنجی و بازیابی می‌کند:

- `verify_package(pkg)`: format، مسیر و فهرست فایل‌ها و `manifest_sha256` (`E-MANIFEST`)، نسخه (`E-VERSION`)، checksum/bytes (`E-CHECKSUM`)، رسانه (`E-MEDIA`)، `site_id` و ارجاع‌های خارج از بسته (`E-SCOPE`) و کلید حساس (`E-SECRET`).
- `import_package(pkg, store, target_site_id, regenerate_ids=False)`: سایت، settings، ردیف‌ها و رسانه‌ها را به سایت مقصد می‌برد؛ با سایت مقصد برابر مبدأ شناسه‌ها حفظ می‌شوند (round-trip با همان `files[].sha256`) و در غیر این صورت شناسه‌ها، ارجاع‌ها و `storage_key`ها تازه می‌شوند. گزارش فقط شناسه/شمارش/`id_map`/`storage_key` دارد و محتوا یا Secret ندارد.

محدودیت: تست درون‌حافظه‌ای؛ D1/R2 و بسته رمزگذاری‌شده/امضاشده پشتیبانی نمی‌شود.
