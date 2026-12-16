# API امن رسانه هر سایت

پیاده‌سازی مرجع هسته `MediaAPI` طبق `docs/media-storage-contract.md` (#232) و `docs/media-storage-threat-checklist.md`.

- `media_api.py`: نقش سایت‌محور، سقف ۵MiB/۲۰ فایل دسته/۲۰۰۰ فایل و ۵۰۰MiB سایت، MIME sniff با magic bytes (JPEG/PNG/WebP/AVIF/WOFF2)، رد SVG/HTML/JS و Polyglot، ابعاد ۶۰۰۰×۶۰۰۰، کلید `sites/{site_id}/{visibility}/{asset_id}/1/v1.ext`، نام اصلی پاک و خارج از کلید، Idempotency، URL خصوصی امضاشده ۳۰۰ ثانیه (سقف ۹۰۰)، حذف نرم/فیزیکی، پاک‌سازی یتیم و Export بدون Secret/URL.
- `MemoryObjectStore` با `put/get/delete` adapter ذخیره‌سازی است؛ اتصال R2 فقط با پیاده‌سازی همین متدها در Worker سمت سرور است.
- `image_reencode.py`: پاک‌سازی با Decode/Re-encode واقعی پیکسل‌ها. PNG با zlib خالص (unfilter/filter مجدد، فقط IHDR/IDAT/IEND، حذف tEXt/eXIf/iCCP/COM و داده پس از IEND)؛ JPEG/WebP/AVIF با وابستگی اختیاری Pillow و در نبود آن fail-closed با `image_reencode_unavailable`. جزئیات در `docs/website-builder-media-pixel-reencode.md`.
- اتصال به Runtime واقعی (Worker/D1/R2) و presigned PUT مستقیم adapter جدا لازم دارد؛ `dims` فعلی فقط هدر PNG/JPEG را می‌خواند.

## اتصال واقعی R2/S3 با SigV4 (`r2_sigv4.py`)

- `R2Storage` امضای AWS SigV4 (query presign و header Authorization) برای `PUT/GET/DELETE` دارد؛ `presign_put` فقط روش PUT و یک کلید را با انقضای ۱ تا ۳۰۰ ثانیه امضا می‌کند و `verify_put` روش/کلید/میزبان/انقضا/امضا/پارامترهای اضافه را رد می‌کند. `presign_get` جدا و فقط برای GET است.
- پیکربندی فقط سمت سرور از `R2_ENDPOINT`، `R2_BUCKET`، `R2_ACCESS_KEY_ID`، `R2_SECRET_ACCESS_KEY` و اختیاری `R2_REGION` با `R2Storage.from_env()` یا `MediaHTTPHandler.from_env()` خوانده می‌شود؛ Secret هرگز در URL/لاگ/پاسخ خطا/`__repr__` نمی‌آید.
- `transport(method, url, headers, body) -> (status, body)` قابل تزریق است؛ پیش‌فرض transport واقعی urllib با TLS و timeout ۱۵ ثانیه است و خطاها فقط کد امن (`storage_unavailable`/`storage_error`) برمی‌گردانند. `MediaHTTPHandler.handle()` خروجی سازگار با Worker (`status/headers/body`) می‌دهد و با `MediaAPI` واقعی روی همان store کار می‌کند.
- تست‌ها: `python3 -m unittest tests.test_media_r2_sigv4 tests.test_media_http_adapter tests.test_media_api -q` بدون سرویس واقعی؛ هیچ Secret، Bucket یا سرویس پولی ایجاد/لمس نمی‌شود. آپلود مستقیم مرورگر با URL امضاشده هنوز به تأیید پس از PUT در Worker و قوانین CORS/bucket نیاز دارد.
