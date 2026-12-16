# بازکدگذاری پیکسلی تصاویر — Issue #452

نقش: `builder-media-image-sanitizer` — Task key: `builder-media-pixel-reencode` — وضعیت: completed.

## قرارداد
- ماژول: `website-builder/media/image_reencode.py` با تابع `reencode_image(data, mime)` و `mime_supported(mime)`.
- ورودی: بایت‌های تصویر و MIME از `image/png|jpeg|webp|avif`؛ سقف حجم ۵MiB، بعد ۶۰۰۰×۶۰۰۰ و ۳۶ میلیون پیکسل.
- خروجی: تصویر تازه‌کدشده با همان پیکسل‌ها/ابعاد و بدون EXIF، ICC، XMP، COM/tEXt/eXIf، متادیتای سازنده یا هر بایت پس از پایان فایل (Polyglot/اسکریپت).
- ورودی نامعتبر، CRC خراب، zlib ناقص/اضافه، نوع/عمق پشتیبانی‌نشده، PNG پالت یا interlace، یا ابعاد بزرگ‌تر از سقف با `ReencodeError` (کد `unsafe_image` یا `invalid_dimensions`/`file_too_large`) و وضعیت ۴۱۳/۴۱۵ رد می‌شود.

## پوشش فرمت‌ها
- **PNG:** Decode کامل اسکن‌لاین‌ها (بازسازی فیلترهای 0–4) و Re-encode مجدد با فیلتر صفر روی کانال‌های grayscale/RGB/gray+alpha/RGBA و عمق‌های مجاز، فقط با zlib پایتون؛ بدون وابستگی بیرونی. خروجی فقط چانک‌های `IHDR`، `IDAT`، `IEND` دارد.
- **JPEG/WebP/AVIF:** با وابستگی اختیاری `Pillow` (برای AVIF افزونه AVIF آن). تصویر باز می‌شود، پیکسل‌ها load و به بافر تمیز بدون هیچ متادیتا ذخیره و سپس دوباره Decode/تأیید می‌شوند. اگر Pillow یا کدک موجود نباشد، آپلود/حجم‌سنجی fail-closed با `image_reencode_unavailable` (۴۱۵) رد می‌شود؛ هیچ پاس‌ساختاری جایگزین نمی‌شود.
- اتصال `MediaHTTPHandler`: `sanitize_image` و presign اکنون از همین ماژول/`mime_supported` استفاده می‌کنند؛ تست‌های قبلی MediaAPI سازگار نگه داشته شدند و انتظار JPEG فقط وقتی Pillow موجود است موفق می‌شود، وگرنه رد صریح ۴۱۵ بررسی می‌شود.

## تست‌ها و شواهد
- `python3 -m unittest tests.test_media_image_reencode tests.test_media_http_adapter tests.test_media_api`: موفق.
- تست‌ها: حفظ دقیق پیکسل‌ها، حذف tEXt/eXIf/iCCP/Polyglot، رد CRC/zlib/چانک بحرانی ناشناس/PNG پالت/ابعاد بزرگ/حجم بیش از حد، و رفتار صریح فقدان کدک برای JPEG/WebP/AVIF. همه بدون سرویس واقعی و بدون Secret/داده شخصی اجرا می‌شوند.
- در محیط تست فعلی Pillow نصب نیست؛ مسیر مثبت JPEG/WebP/AVIF و پاک‌سازی EXIF آن‌ها با کتابخانه واقعی در CI با نصب Pillow باید اجرا شود و در این گزارش ادعای اجرای آن نمی‌شود.

## محدودیت‌ها
- PNG پالت‌دار (color type 3) و interlaced به‌صورت صریح fail-closed رد می‌شوند (در صورت نیاز آینده باید PLTE/Adam7 پیاده شود).
- تغییر تصویر (resize/چرخش) انجام نمی‌شود؛ فقط پیکسل‌های Decodeشده دوباره کد می‌شوند.
- وابسته به Task `builder-media-http-r2-adapter` برای اتصال R2/صف است؛ این تسک فقط ماژول بازکدگذاری، اتصال HTTP محلی و تست/مستندات را تغییر داد و هیچ Secret/DNS/سرویس پولی لمس نشد.
