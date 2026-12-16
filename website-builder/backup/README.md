# پشتیبان‌گیری و بازیابی سایت

`backup.py` سازوکار provider-neutral پشتیبان‌گیری از داده و رسانه هر سایت با manifest قابل اعتبارسنجی، retention و بازیابی آزمایشی است:

- `create_backup(store, site_ids, now, retention_days)`: برای هر سایت فقط داده همان `site_id` و رسانه‌های همان سایت را در `tenant/<site_id>/...` می‌نویسد؛ کلیدهای حساس (`secret`, `token`, `password`, `api_key`, `private_key`, `credential`, `authorization`, `cookie`) حذف می‌شوند؛ manifest شامل `format=mve.backup`، `schema_version=1`، `backup_id`، `created_at`، `expires_at`، `site_ids`، فهرست فایل‌ها با `sha256`/`bytes`/`site_id` و `manifest_sha256` است.
- `verify_backup(backup)`: صحت manifest و نسخه (`B-VERSION`)، فهرست/checksum/bytes (`B-CHECKSUM`/`B-MANIFEST`)، مسیر و `site_id` (`B-SCOPE`) و نبود کلید حساس در فایل‌ها (`B-SECRET`) را بررسی می‌کند.
- `restore_backup(backup, target_sites)`: بازیابی فقط برای سایت‌های انتخاب‌شده؛ هر رکورد با `site_id` ناهمخوان یا ارجاع رسانه خارج از همان سایت با `B-SCOPE` رد می‌شود.
- `apply_retention(backups, now, days, keep_last)`: پشتیبان‌های منقضی را حذف و محتوایشان را ابتدا صفرنویسی (`secure_erase`) می‌کند؛ جدیدترین `keep_last` پشتیبان محافظت می‌شوند و گواهی حذف برمی‌گردد.

## Runbook و RPO/RTO

این کد scheduler یا Runtime جدیدی نمی‌سازد و هیچ Cron/Worker/Gateway تازه‌ای ایجاد نشده است؛ اجرای دوره‌ای باید با ابزار موجود و مجوز مالک (مثلاً یک job موجود یا اجرای دستی owner) انجام شود.

1. **پشتیبان‌گیری (RPO هدف: ۲۴ ساعت برای snapshot روزانه):** snapshot داده/رسانه هر سایت با `create_backup` ساخته و فایل‌های آن در ذخیره‌سازی موجود (R2/S3 موجود یا دیسک امن) با همان مسیرها ذخیره می‌شود؛ `manifest.json` جدا نگه داشته می‌شود تا تغییر فایل‌ها قابل تشخیص باشد.
2. **اعتبارسنجی:** `verify_backup` پیش از هر بازیابی یا به‌صورت دوره‌ای؛ خطای `B-CHECKSUM`/`B-MANIFEST` یعنی پشتیبان را کنار بگذارید و از نسخه سالم قبلی استفاده کنید.
3. **بازیابی آزمایشی (RTO هدف: ۱ تا ۲ ساعت برای سایت‌های کوچک):** `restore_backup` با فهرست سایت‌های مقصد در محیط آزمایش اجرا و شمارش/checksum سایت‌ها با manifest مقایسه شود؛ سپس Export سالم از نتیجه گرفته شود.
4. **حذف منقضی:** `apply_retention` با `days` و `keep_last` اجرا و گواهی حذف ثبت شود؛ حذف فیزیکی نسخه‌های bucket موجود باید طبق Lifecycle/ابزار میزبان و با تأیید مالک انجام شود.

محدودیت‌ها: این پیاده‌سازی فقط روی store درون‌حافظه‌ای تست شده و اتصال به R2/D1 واقعی، رمزگذاری در حال سکون و اجرای زمان‌بندی‌شده وجود ندارد؛ RPO/RTO واقعی باید در محیط staging با حجم واقعی اندازه‌گیری شود.
