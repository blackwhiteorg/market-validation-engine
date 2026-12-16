# Smoke و Regression آزمون پل ایجنت سایت‌ساز

- **تسک:** `builder-bridge-status-progress-regression-tests` — Issue #361
- **نوع:** آزمون آفلاین و integration با آداپتورهای حافظه‌ای؛ بدون تماس زنده Gateway یا GitHub
- **فایل‌های آزمون:** `tests/builder-bridge-regression.test.mjs`، `tests/test_bridge_regression.py`

## آنچه واقعاً اجرا و مشاهده شد

| حوزه | شاهد اجرا | نتیجه |
|---|---|---|
| ثبت درخواست BUILDER و ساخت Issue | ۴ تست Node در `builder-bridge-regression.test.mjs` | پاس: نقش aim، `project_type=BUILDER`، `task_key`، `site_ref`، `correlation_id` و `depends_on` در Issue می‌آیند؛ متن خام مشتری، ایمیل، تلفن، Secret و شناسه مالک در Issue و رویداد نمی‌آیند. |
| Retry، reservation هم‌زمان و idempotency | همان فایل | پاس: درخواست هم‌زمان دوم 409 `conflict`؛ replay همان task؛ payload متفاوت 409 `idempotency_conflict`؛ خطای موقت ناشر 502 و آزادسازی کلید برای retry موفق. |
| جداسازی site و مرز MARKET/BUILDER | همان فایل | پاس: site/owner دیگر 404؛ ورودی `MARKET`، نقش `market-*` و کلید وابستگی `market-*` در آداپتور محصول 422 رد می‌شوند؛ مسیر MARKET جدا از این آداپتور است و نام‌هاpaces قاطی نمی‌شوند. |
| وضعیت گزارش و follow-up | ۶ تست Python در `test_bridge_regression.py` | پاس: `completed`/`partial`/`blocked` تشخیص داده می‌شوند؛ گزارش ناقص یا متوقف بدون تسک پیگیری رد می‌شود؛ گزارش کامل با لیست خالی معتبر است؛ بیش از دو تسک، کلید تکراری و خودوابستگی رد می‌شوند؛ P0 فقط با `pilot`/`paid` و شاهد پذیرفته می‌شود. |
| MARKET و BUILDER در بلوک مشترک | همان فایل | پاس: هر دو نوع تسک با همان `schema_version=3` پذیرفته می‌شوند و نقش/مرحله درآمدی خود را نگه می‌دارند. |
| مسیر `no_task` | همان فایل | پاس: `backlog_tasks` فقط تسک‌های صریح را برمی‌گرداند؛ آرایه خالی معتبر و بدون ساخت Issue است؛ نبود بلوک `AGENT_TASKS` رد می‌شود. رفتار refresh-only و صفرتسک در تست‌های موجود `tests/test_agent_backlog.py` نیز پوشش دارد. |

## نقص واقعی پیدا و رفع‌شده

در آزمون `depends_on` معلوم شد `task-adapter.mjs` کلیدهای وابستگی را از `publicList` (redaction متن آزاد) عبور می‌داد. کلیدهای معتبر بلندتر از ۳۲ کاراکتر مثل `builder-release-customer-approval-atomic-publish` به `[redacted-token]` تبدیل و سپس به‌خاطر نامعتبر شدن حذف می‌شدند؛ یعنی وابستگی در Issue ثبت نمی‌شد. اکنون کلیدهای `depends_on` که قبلاً با `KEY_RE` اعتبارسنجی شده‌اند بدون redaction متن آزاد و با حذف تکراری‌ها در Issue می‌آیند. تست جدید این کلید بلند را در بدنه Issue بررسی می‌کند.

## آنچه قابل مشاهده نبود

- **Gateway و GitHub زنده:** برای جلوگیری از ساخت Claim/Issue ساختگی، آزمون زنده به Gateway واقعی انجام نشد. رفتار Claim، checkpoint، submit و `no_task_request` فقط از قرارداد Skill و تست‌های آفلاین موجود بررسی شد، نه از یک چرخه زنده.
- **Capability token و rate limit محصول:** طبق `docs/website-builder-agent-site-contract.md` (بخش ۱۱) مسیر تحویل Capability و عدد سقف نرخ هنوز در API محصول پیاده نشده‌اند؛ بنابراین آزمون انقضای Capability و rate limit روی کد واقعی ممکن نبود و در این فایل به‌عنوان شکاف ثبت می‌شود، نه پاس‌شده.
- **نمایش وضعیت در پنل:** نگاشت وضعیت‌های فنی به متن پنل در API محصول وجود ندارد؛ این آزمون فقط وضعیت‌های گزارش و ناشر (completed/partial/blocked) را پوشش می‌دهد و ادعای آزمون UI پنل نمی‌کند.
