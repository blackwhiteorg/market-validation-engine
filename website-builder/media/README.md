# API امن رسانه هر سایت

پیاده‌سازی مرجع هسته `MediaAPI` طبق `docs/media-storage-contract.md` (#232) و `docs/media-storage-threat-checklist.md`.

- `media_api.py`: نقش سایت‌محور، سقف ۵MiB/۲۰ فایل دسته/۲۰۰۰ فایل و ۵۰۰MiB سایت، MIME sniff با magic bytes (JPEG/PNG/WebP/AVIF/WOFF2)، رد SVG/HTML/JS و Polyglot، ابعاد ۶۰۰۰×۶۰۰۰، کلید `sites/{site_id}/{visibility}/{asset_id}/1/v1.ext`، نام اصلی پاک و خارج از کلید، Idempotency، URL خصوصی امضاشده ۳۰۰ ثانیه (سقف ۹۰۰)، حذف نرم/فیزیکی، پاک‌سازی یتیم و Export بدون Secret/URL.
- `MemoryObjectStore` با `put/get/delete` adapter ذخیره‌سازی است؛ اتصال R2 فقط با پیاده‌سازی همین متدها در Worker سمت سرور است.
- اتصال به Runtime واقعی (Worker/D1/R2)، Decode/Re-encode کتابخانه‌ای تصویر و presigned PUT مستقیم adapter جدا لازم دارد؛ `dims` فعلی فقط هدر PNG/JPEG را می‌خواند.
