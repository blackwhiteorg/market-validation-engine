# R2 Backup Adapter و Restore Drill

- `r2_storage.py`: `R2Bucket` با امضای AWS SigV4 برای PUT/GET/DELETE (env: `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`؛ هیچ Secret چاپ نمی‌شود) و `LocalBucket` برای drill آفلاین؛ کلید ناامن `S-KEY`.
- `drill.py`: چیدمان `backups/<id>/manifest.json` + `backups/<id>/tenant/<site_id>/...` مطابق `mve.backup` (#368). `verify_bucket_backup` کدهای `D-MISSING`, `D-MANIFEST`, `D-VERSION`, `D-SCOPE`, `D-CHECKSUM`, `D-SECRET` را می‌دهد. `run_drill` فقط سایت‌های انتخابی را بازیابی و شواهد JSON (`status`, `restored_sites`, `files`, `restored_bytes`, `checksum_matches`, `tenant_isolated`, `restore_ms`, `rpo_seconds`) برمی‌گرداند.
- CLI: `python3 website-builder/backup/drill.py --local <dir> --demo --backup-id demo --sites site-a`؛ برای R2 واقعی بدون `--local/--demo`. بدون scheduler جدید.

## شواهد و RPO/RTO

تست‌ها و demo محلی موفق‌اند (۶ فایل؛ `restore_ms` چند میلی‌ثانیه، داده synthetic). RPO هدف ۲۴ ساعت؛ **زمان واقعی R2/D1 staging اندازه‌گیری نشده** و drill واقعی باید توسط مالک اجرا شود. محدودیت: بدون list و رمزگذاری bucket.
