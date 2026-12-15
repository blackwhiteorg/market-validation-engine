# قرارداد ذخیره‌سازی رسانه و فایل‌های هر سایت

**نوع سند:** قرارداد معماری فاز ۱ (BUILDER) — Issue #232  
**تاریخ:** 2026-12-15  
**مبنا:** `docs/platform-cost-evaluation.md` (#226)، `docs/multitenant-data-model.md` (#227)، `docs/security-threat-model.md` (#229)  
**وضعیت:** طراحی منطقی provider-neutral؛ هیچ bucket، فایل، credential، DNS یا Migration ساخته/اجرا نشده است.

## ۱. انتخاب و شواهد رسمی

گزینه منتخب مطابق #226: **Cloudflare R2** برای رسانه، در کنار Workers و D1. طبق صفحه رسمی قیمت (بازدید 2026-12-15):

- پلن رایگان فقط برای Standard: **۱۰ GB-month ذخیره‌سازی**، **۱ میلیون Class A**، **۱۰ میلیون Class B** در ماه؛ **Egress رایگان** و حذف شیء رایگان.
- نرخ پولی Standard از ۱ ژانویه ۲۰۲۷ برای اشتراک جدید **۰٫۰۱۸۵ دلار/GB-month** است (اشتراک موجود تا ۱۵ مارس ۲۰۲۷ نرخ ۰٫۰۱۵)، Class A **۴٫۵۰ دلار/میلیون**، Class B **۰٫۳۶ دلار/میلیون**؛ ۱۰۰٬۰۰۰ bucket اول رایگان.
- طبق مستند limits: سقف هر شیء ۵ TiB، کلید شیء حداکثر ۱٬۰۲۴ بایت، متادیتا ۸٬۱۹۲ بایت؛ `r2.dev` فقط توسعه و rate-limited است و برای تولید باید Custom Domain استفاده شود.
- طبق مستند presigned URLs: انقضا از ۱ ثانیه تا حداکثر ۷ روز؛ متدهای `GET/HEAD/PUT/DELETE`؛ URL امضاشده **bearer token** است.
- در بررسی 2026-12-15 صفحه رسمی «object versioning» R2 با خطای 404 یافت نشد؛ بنابراین قرارداد به Versioning داخلی bucket تکیه نمی‌کند و نسخه‌بندی در لایه کلید/متادیتا انجام می‌شود. این مورد نامطمئن و قابل بازبینی است.

هیچ سرویس، bucket یا هزینه‌ای ایجاد نمی‌شود؛ فعال‌سازی فقط پس از مجوز مالک و تأیید DNS طبق #224.

منابع رسمی:
- https://developers.cloudflare.com/r2/pricing/
- https://developers.cloudflare.com/r2/platform/limits/
- https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- https://developers.cloudflare.com/r2/buckets/public-buckets/

## ۲. تفکیک bucket عمومی و خصوصی

دو bucket منطقی جدا پیشنهاد می‌شود تا «عمومی بودن» در سطح bucket قابل کنترل باشد:

| bucket | کاربرد | دسترسی | توضیح |
|---|---|---|---|
| `mve-site-public` | تصاویر و فایل‌های منتشرشده برای نمایش عمومی سایت | فقط خواندن عمومی از طریق Custom Domain پس از تأیید DNS | بدون `r2.dev` در تولید؛ بدون List عمومی |
| `mve-site-private` | پیش‌نمایش، فایل‌های در انتظار تأیید، فایل‌های خصوصی مشتری | کاملاً خصوصی؛ فقط presigned URL کوتاه‌عمر یا Worker proxy | هیچ URL دائمی عمومی ندارد |

هویت DNS (`sites.chabooksaz.ir` / میزبان رسانه) فعلاً تأیید نشده؛ در این سند فقط نام منطقی می‌آید و هیچ رکورد DNS تغییر نمی‌کند.

## ۳. کلید ذخیره‌سازی و مرز مستأجر

الگوی اجباری کلید:

```text
sites/{site_id}/{visibility}/{asset_id}/{version}/v{variant}.{ext}
```

- `site_id` از نشست/مجوز سرور گرفته می‌شود؛ از بدنه، Query یا نام فایل کلاینت نه.
- `asset_id` تصادفی (UUID/ULID) و `version` عددی افزایشی است؛ نام اصلی فایل هرگز در کلید نیست.
- `visibility` فقط `public` یا `private` و باید با bucket مقصد بخواند.
- هر عملیات خواندن/نوشتن/حذف باید `site_id` مجاز را با Prefix کلید مقایسه کند؛ عدم تطابق = 403/404 (deny by default).
- `storage_key` در رکورد `media_assets` یکتا و غیرقابل تغییر است؛ تغییر محتوا = کلید/نسخه تازه.
- مسیرها با `..`، `/` اضافه، کاراکتر کنترلی یا backslash رد می‌شوند.

## ۴. فراداده (Media metadata)

بر پایه `media_assets` موجود در مدل داده، فیلدهای قرارداد:

| فیلد | نوع | قاعده |
|---|---|---|
| `id` | UUID/ULID | کلید اصلی؛ عمومی نمی‌شود |
| `site_id` | UUID | `NOT NULL`؛ FK به `sites`؛ ایندکس با پیشوند |
| `storage_key` | text | یکتا؛ غیرقابل تغییر؛ منطبق با الگوی بخش ۳ |
| `bucket_class` | `public`/`private` | باید با visibility بخواند |
| `original_name` | text | فقط نمایش، sanitize و محدود به ۲۵۵ نویسه؛ هرگز در کلید/هدر خام |
| `mime_type` | text | از sniff واقعی، نه پسوند |
| `size_bytes` | bigint | سقف‌دار |
| `checksum_sha256` | text | محاسبه سرور روی محتوای ذخیره‌شده |
| `width`/`height` | int | فقط تصویر؛ پس از Decode |
| `visibility` | `public`/`private` | پیش‌فرض `private` |
| `status` | `pending`/`active`/`quarantined`/`deleted` | تغییر فقط با سرویس سرور |
| `version` | int | افزایشی برای نسخه‌ها |
| `variant_of` | UUID nullable | FK ترکیبی `(site_id, variant_of)` به همین جدول |
| `created_by`, `created_at`, `deleted_at` | — | Audit و حذف نرم |

`media_assets` و همه ارجاع‌ها سایت‌محورند؛ FK ترکیبی مانع ارجاع بین دو سایت می‌شود. رکورد `pending` بدون فایل نهایی مجاز است و پس از تأیید به `active` می‌رود.

## ۵. آپلود امن

1. درخواست آپلود با `TenantContext(site_id, actor_id, role)` و `idempotency_key`؛ نقش `viewer` و توکن محدود بدون Scope آپلود رد می‌شود.
2. سقف‌ها: هر تصویر حداکثر **۵ MiB** و ابعاد حداکثر **۶۰۰۰×۶۰۰۰**؛ هر دسته حداکثر **۲۰ فایل**؛ حداکثر **۲۰۰۰ فایل/سایت** و سهمیه نرم **۵۰۰ MiB/سایت** در پلن رایگان (قابل تنظیم با پلن).
3. انواع مجاز: `image/jpeg`, `image/png`, `image/webp`, `image/avif`؛ فونت فقط `font/woff2`؛ **SVG، HTML، JS، PDF اجرایی و آرشیو آپلود نمی‌شوند** (SVG در صورت نیاز آینده فقط با Sanitize سخت‌گیرانه و در bucket جدا).
4. **MIME sniffing واقعی** روی امضای بایت (magic bytes) انجام می‌شود؛ پسوند و هدر `Content-Type` کلاینت به‌تنهایی پذیرفته نمی‌شود؛ اختلاف = رد.
5. تصاویر با کتابخانه سرور Decode و **Re-encode** می‌شوند تا EXIF/داده اضافی و Polyglot حذف شود؛ خروجی با نام و Content-Type سرور ذخیره می‌شود.
6. آپلود مستقیم با presigned `PUT` کوتاه‌عمر (حداکثر ۵ دقیقه) و محدود به یک کلید؛ پس از آپلود، Worker شیء را Head/Checksum/Decode می‌کند. در صورت شکست یا انقضا، شیء قرنطینه یا حذف و رکورد `quarantined/deleted` می‌شود. برای فایل‌های حساس می‌توان از proxy کامل Worker استفاده کرد.
7. هدرهای پاسخ دانلود: `Content-Type` مورد انتظار، `X-Content-Type-Options: nosniff`، `Content-Disposition: attachment` برای فایل‌های غیرتصویری و `Cache-Control` مناسب.

## ۶. Public/Private delivery و Signed URL

- **عمومی:** فقط `visibility=public` و `status=active` در bucket عمومی؛ سرو با Custom Domain و `Cache-Control: public, max-age=31536000, immutable` به‌خاطر کلید نسخه‌دار؛ `r2.dev` در تولید خاموش.
- **خصوصی:** bucket خصوصی بدون دسترسی عمومی. دسترسی فقط با presigned URL سمت سرور با انقضای **۳۰۰ ثانیه (قابل کاهش)** یا Worker proxy دارای بررسی عضویت/مالکیت. انقضای presigned هرگز بیش از ۱۵ دقیقه برای فایل خصوصی.
- URL امضاشده فقط برای یک شیء و یک عملیات صادر می‌شود؛ در HTML/لاگ/Audit کپی نمی‌شود؛ `Cache-Control: private, no-store`؛ در صورت لو رفتن تا انقضا اعتبار دارد و باید کوتاه بماند.
- Client هرگز Access Key/Secret R2 را نمی‌بیند؛ Worker با Binding یا Secret سمت سرور امضا/پروکسی می‌کند.
- CORS فقط برای Originهای پنل/دامنه‌های مجاز؛ `*` ممنوع؛ متدهای لازم محدود.

## ۷. حذف، نسخه‌بندی و پاک‌سازی

- حذف کاربر/سرویس = حذف نرم رکورد (`deleted_at`) و تغییر وضعیت؛ فایل فیزیکی پس از پنجره نگهداری (پیشنهادی ۷–۳۰ روز، قابل تنظیم با مالک) و پس از Export حذف می‌شود.
- نسخه‌بندی با کلید نسخه‌دار (`version` در مسیر) و `variant_of`؛ نسخه‌های Release منتشرشده تا پایان چرخه Release/بکاپ حفظ می‌شوند و هرگز با انتشار جدید رونویسی نمی‌شوند.
- شیء `pending` یا `quarantined` بیش از ۲۴ ساعت بدون تأیید، توسط Job پاک‌سازی (Idempotent، Auditدار) حذف می‌شود؛ Lifecycle Rule bucket فقط برای Prefix قرنطینه/موقت قابل استفاده است.
- بازگردانی نسخه یا حذف فیزیکی فقط با نقش `owner`/سرویس مجاز و ثبت Audit؛ حذف cross-tenant در سطح کلید و مجوز رد می‌شود.

## ۸. Export، Import، Backup و انتقال به میزبان دیگر

- **Export:** Manifest نسخه‌دار شامل `schema_version`, `site_id`, `exported_at` و فهرست رسانه‌ها با `id`, `storage_key`, `mime_type`, `size_bytes`, `checksum_sha256`, `visibility`, `version`, `variant_of`؛ فایل‌ها جدا و با Checksum ارائه می‌شوند. Secretها، presigned URLها و داده خصوصی غیرضروری Export نمی‌شوند.
- **Import/Restore:** اعتبارسنجی مجدد MIME/حجم/مرز `site_id`، نگاشت کلیدهای قدیم به `site_id` جدید، بررسی Checksum و بازسازی FKهای ترکیبی؛ آزمون Restore پیش از مشتری واقعی الزامی است.
- **Backup:** رسانه منبع اصلی R2 است؛ نسخه پشتیبان دوره‌ای Export/Manifest (و در صورت مجوز بودجه، کپی به bucket دوم یا Replication) نگه داشته می‌شود. R2 به‌تنهایی جای بکاپ سایت را نمی‌گیرد؛ D1 Time Travel فقط داده تراکنشی را پوشش می‌دهد.
- **انتقال:** قرارداد provider-neutral است؛ فایل‌ها + Manifest + فراداده برای انتقال به هر S3-compatible یا دیسک دیگر کافی است. هیچ قابلیت انحصاری (مثل Worker Binding) در طراحی داده اجباری نیست.

## ۹. محدودیت‌ها و موارد نامطمئن

- پلن و سقف حساب واقعی مالک تأیید نشده؛ همه اعداد به سند #226 و منابع رسمی بالا وابسته‌اند.
- DNS میزبان عمومی رسانه و دامنه پنل تأیید نشده و هیچ تغییری انجام نشده است.
- Versioning بومی R2 در بررسی 2026-12-15 تأیید نشد؛ طراحی با کلید نسخه‌دار مستقل از آن است.
- سقف دقیق هر سایت/پلن و سیاست نگهداری حذف باید در بازبینی مالک نهایی شود.

## ۱۰. نتیجه معیارهای پذیرش

- کلید فایل‌ها مرز tenant دارد: بله (بخش ۳ و ۴).
- فایل خصوصی URL دائمی عمومی ندارد: بله (بخش ۲ و ۶).
- نوع فایل از روی پسوند به‌تنهایی پذیرفته نمی‌شود: بله (بخش ۵، MIME sniff + Decode).
- مسیر خروج و بازیابی تعریف شد: بله (بخش ۸).
