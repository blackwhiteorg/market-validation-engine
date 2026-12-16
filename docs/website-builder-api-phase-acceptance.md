# گزارش پذیرش فاز API و آزمون جداسازی مستأجر — Issue #345

نقش: `builder-api-qa-security` — Task key: `builder-api-tenant-isolation-contract-tests` — وضعیت: completed.

## ماتریس اجراشده روی API واقعی (`website-builder/src/api.mjs`)
| محور | آزمون | نتیجه |
|---|---|---|
| Cross-tenant / IDOR | کاربر A روی سایت B: `GET/PATCH/DELETE /sites/{B}`، `GET /sites/{B}/requests`، `GET /sites/{B}/tasks`، `GET /sites/{B}/tasks/{task}`، `GET .../events`، `POST /sites/{B}/requests`؛ و IDOR تسک B زیر مسیر سایت A | همه ۴۰۴ `not_found`، بدون افشای شناسه/متن/وجود منبع، داده B بدون تغییر |
| دستکاری `site_id` | `POST /sites/{A}/requests` با `site_id=B` | ۴۲۲ `validation_failed` روی فیلد `site_id`؛ هیچ تسکی در A یا B ساخته نشد |
| فیلد مالکیت در بدنه | ارسال `owner_id`/`user_id` کاربر دیگر در `POST /sites` | نادیده گرفته شد؛ مالک واقعی A ماند، B سایت را ۴۰۴ می‌بیند |
| نقش و دسترسی | viewer خواندن tasks را دارد ولی `POST /requests` او ۴۰۳ است؛ editor/owner مطابق تست قبلی نقش‌ها | بدون نوشتن غیرمجاز |
| CSRF | `POST /requests` و `PATCH /sites` بدون توکن یا توکن غلط | ۴۰۳ قبل از تغییر داده؛ داده ثابت ماند |
| انقضای نشست | ساعت تزریقی: ۱ ثانیه قبل از ۲۴ ساعت ۲۰۰، بعد از انقضا ۴۰۱ `unauthenticated` و `/auth/session` ناشناس | انجام شد |
| Concurrency + Idempotency | دو `POST /sites` هم‌زمان با یک `Idempotency-Key` و دو `POST /requests` هم‌زمان با یک کلید | هر دو یک شناسه/یک منبع برگرداندند؛ فقط یک سایت و یک تسک ساخته شد؛ استفاده مجدد کلید با بدنه متفاوت ۴۰۹ |
| نشست/توکن نامعتبر | درخواست بدون نشست به مسیرهای سایت/تسک | ۴۰۱ (تست‌های قبلی و جدید) |

## پوشش موجود و شواهد
- تست جدید `website-builder/tests/api-security.test.mjs`: ۴ تست، همه pass.
- تست‌های قبلی `website-builder/tests/api.test.mjs` (auth lifecycle/CSRF/401، نقش viewer/editor/owner، idempotency replay/conflict، اعتبارسنجی، unknown route) و `task-api-router-adapter.test.mjs` (مالکیت task adapter، idempotency و صفحه‌بندی) بدون regression سبز ماندند.
- مسیر رسانه در `website-builder/media/http_adapter.py` و `tests/test_media_http_adapter.py`/`test_media_api.py` جداسازی سایت/نقش/امضای URL/CSRF را پوشش می‌دهند و در اجرای کامل `python3 -m unittest discover -s tests` سبز است.
- `node --test website-builder/tests/*.test.mjs`: همه تست‌ها pass (گزارش عدد در پاسخ تسک).
- هیچ مسیر خصوصی بدون `needUser`/`needSite` یا بررسی نقش در router فعلی پیدا نشد؛ نیازی به تغییر کد نبود.

## شکاف‌ها/محدودیت‌ها (بدون نقص امنیتی مشاهده‌شده)
- API هسته در این snapshot فقط `auth`، `sites` و مسیرهای task request دارد؛ صفحات/محصولات/سفارش‌ها/نسخه‌ها در router وجود ندارند و آزمون آن‌ها روی پیاده‌سازی موجود ممکن نیست (خارج از دامنه این اسنپ‌شات).
- ذخیره‌ساز پیش‌فرض درون‌حافظه‌ای است؛ رفتار هم‌زمانی واقعی D1/چندنودی در این تست‌ها شبیه‌سازی نشده و باید در تست‌های adapter/D1 جداگانه سنجیده شود.
- هیچ Runtime/Gateway/Skill دوم، DNS، Secret، دیتابیس production یا داده واقعی مشتری لمس نشد.
