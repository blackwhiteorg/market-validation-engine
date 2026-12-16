# Runbook اجرای Drill روی R2/D1 staging (نیازمند مالک)

این تسک (#460) به envهای R2 آزمایشی نیاز دارد که در محیط اجرای ایجنت موجود نبودند؛ هیچ Secret یا محیط staging در دسترس نبود و مقدار اصلی drill واقعی ثبت نشد. ابزار `preflight.py` اجرای امن مالک را ساده می‌کند:

1. **تنظیم Secretها:** `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` را فقط در Secret manager محیط staging یا Settings → Project settings → Secrets بگذارید (هرگز در مخزن، دستور یا گزارش ننویسید). bucket باید آزمایشی و جدا از production باشد.
2. **Preflight بدون تغییر داده:** `python3 website-builder/backup/preflight.py` — فقط نام envها را چک می‌کند (بدون مقدار)، یک شیء آزمایشی `backups/_preflight/probe-*` می‌نویسد/می‌خواند/حذف می‌کند و در صورت `--backup-id <id>` وجود و `manifest_sha256` پشتیبان را می‌سنجد. خروجی JSON فقط `ready`, `config_env.present`, `probe`, `backup` و کد خطای امن دارد.
3. **بالاگذاری پشتیبان staging:** خروجی `create_backup` (#368) را با `upload_backup(bucket, backup)` در `backups/<id>/...` قرار دهید (یا اگر پشتیبان از قبل در bucket است، از `--backup-id` استفاده کنید).
4. **اجرای drill:** `python3 website-builder/backup/drill.py --backup-id <id> --sites <site_id>` با envهای R2؛ خروجی JSON شواهد (`restore_ms`, `rpo_seconds`, `checksum_matches`, `tenant_isolated`, `files`, `restored_bytes`) را در گزارش تیکت ثبت کنید.
5. **اعتبارسنجی شواهد:** `python3 website-builder/backup/preflight.py --evidence evidence.json` باید `valid: true` بدهد؛ کلیدهای مشکوک به Secret/Token در شواهد با `secret_like` رد می‌شوند.

## RPO/RTO

RPO با فاصله `created_at` تا زمان بازیابی (`rpo_seconds`) و RTO با `restore_ms` اندازه‌گیری می‌شود. هدف اولیه: RPO ≤ ۲۴ ساعت برای snapshot روزانه و RTO ≤ ۱ تا ۲ ساعت برای سایت‌های کوچک؛ اعداد واقعی فقط بعد از اجرای مراحل بالا روی staging معتبرند. D1 dump/restore هنوز پیاده نشده و تمرکز این ابزار روی فایل‌های `mve.backup` در bucket است.

محدودیت: `preflight.py` فقط با `LocalBucket` تست شده؛ `R2Bucket` (از #435) هنوز روی R2 واقعی آزمون نشده و ممکن است تنظیمات SigV4/path-style نیاز به اصلاح داشته باشد.
