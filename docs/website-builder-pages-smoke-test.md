# گزارش smoke test انتشار آزمایشی GitHub Pages و rollback

**نوع سند:** خروجی BUILDER — Issue #377 — تسک `builder-production-hosting-provision-and-smoke`
**زمان بررسی زنده:** 2026-12-17 حدود 16:43–16:48 UTC
**وضعیت:** جزئی (partial) — صفحه اصلی و پیش‌نمایش‌ها روی HTTPS سالم‌اند، اما هیچ «سایت آزمایشی تولیدشده توسط سایت‌ساز» روی GitHub Pages منتشر نشده و اتصال خودکار Pages به خروجی Renderer وجود ندارد.
**تغییر انجام‌شده:** فقط‌خواندنی؛ هیچ DNS، دامنه، Secret، تنظیم Pages، شاخه `gh-pages`، Deploy یا هزینه‌ای تغییر نکرد. تنها خروجی این تسک همین گزارش و شاهدهاست.

## ۱. خلاصه اجرایی

- طبق تصمیم مالک در Issue #379 (بسته‌شده در 2026-12-17T16:26:02Z)، میزبان GitHub Pages روی شاخه `gh-pages` با HTTPS تأیید شده و نشانی فعلی `https://blackwhiteorg.github.io/market-validation-engine/` است.
- صفحه اصلی با `HTTP 200`، `text/html; charset=utf-8`، حجم ۶۸۸۸ بایت و هدر HSTS پاسخ می‌دهد. درخواست HTTP روی پورت ۸۰ با `301` به HTTPS هدایت می‌شود و گواهی TLS معتبر `*.github.io` از Let's Encrypt است.
- هر پنج مسیر `previews/01-dashboard/` تا `previews/05-template-gallery/` و فایل‌های SVG آن‌ها `HTTP 200` هستند. مسیر ناشناخته `HTTP 404` می‌دهد.
- **شکاف اصلی:** محتوای شاخه `gh-pages` (آخرین Commit: `a41a7462def23e0eaf29a1c2821d94e8cb13b879`، 2026-12-15) فقط صفحه اصلی و پنج Prototype ایستای رابط کاربری است. هیچ خروجی Renderer سایت‌ساز، سایت آزمایشی با داده غیرواقعی، Workflow انتشار Pages یا اسکریپت اتصال `gh-pages` به خروجی سایت‌ساز در مخزن وجود ندارد.
- خروجی Renderer به‌صورت محلی آزموده شد: رندر شرکتی غیرواقعی، مسیرهای `/` و `/404` را ساخت و روی سرور محلی HTTP 200/404 داد؛ ۱۳ تست موجود Renderer نیز سبز است. این آزمون محلی جایگزین «سایت آزمایشی روی GitHub Pages» نیست.
- بنابراین معیار «سایت آزمایشی روی GitHub Pages با HTTPS باز شود» برآورده **نشده** است. علت، نبود امکان انتشار در `gh-pages` از مسیر Agent (بدون توکن/دسترسی نوشتن) و نبود خروجی سایت‌ساز در آن شاخه است.

## ۲. روش و محدوده

- بررسی فقط‌خواندنی با `curl` (HEAD/GET)، `openssl s_client` و مشاهده شاخه‌های مخزن از GitHub.
- دریافت شاخه `gh-pages` با Clone کم‌عمق و مقایسه فایل‌ها با درخت `main`.
- جست‌وجوی Workflowها و اسکریپت‌های مخزن برای ارجاع به `gh-pages` یا Pages.
- ساخت و سرو محلی یک سایت غیرواقعی با `website-builder/renderer/templates.py` و `content_schema.py`.
- اجرای تست‌های موجود: `python3 -m unittest tests.test_renderer_templates tests.test_renderer_acceptance` → ۱۳ تست، `OK`.
- هیچ درخواست نوشتنی به GitHub، DNS یا سرویس میزبان ارسال نشد.

## ۳. شاهدهای زنده صفحه اصلی و HTTPS

| مورد | نتیجه | شاهد |
|---|---|---|
| نشانی اصلی | **تأییدشده** | `GET https://blackwhiteorg.github.io/market-validation-engine/` → `HTTP/2 200`، `content-type: text/html; charset=utf-8`، `content-length: 6888`، `last-modified: Tue, 15 Dec 2026 18:29:55 GMT` |
| تغییر مسیر HTTP به HTTPS | **تأییدشده** | `HEAD http://blackwhiteorg.github.io/market-validation-engine/` → `301 Moved Permanently` با `Location: https://...` |
| HSTS | **تأییدشده** | `strict-transport-security: max-age=31556952` |
| گواهی TLS | **تأییدشده (گواهی عمومی GitHub)** | `subject=CN = *.github.io`، `issuer=Let's Encrypt YR2`، اعتبار `Nov 28 2026` تا `Feb 26 2027`، SAN شامل `*.github.io` و `github.io` |
| عنوان و زبان صفحه | **تأییدشده** | `<title>چابک‌ساز | پیش‌نمایش سایت‌ساز</title>`، `lang="fa" dir="rtl"` |
| پیوندهای داخلی صفحه اصلی | **تأییدشده** | `./`، `previews/01-dashboard/`، `previews/02-onboarding/`، `previews/03-agent-center/`، `previews/04-site-workspace/`، `previews/05-template-gallery/` |
| SHA-256 نمونه صفحه اصلی زنده | ثبت‌شده | `50614ff5e1b524fa40192bb9e4c214a82e38c695dfa546cf7e046288d15cba1d` |
| مسیر ناشناخته | **تأییدشده 404** | `/nonexistent-smoke-test-377/` → `404`، `text/html; charset=utf-8`، ۹۳۷۹ بایت |
| مسیر بدون اسلش انتهایی | **تأییدشده 301** | `/previews/01-dashboard` → `301` به `/previews/01-dashboard/` |
| هدرهای امنیتی اضافه | **مشاهده نشد** | فقط HSTS دیده شد؛ `X-Content-Type-Options`، `X-Frame-Options`، `Referrer-Policy` و CSP در پاسخ ۲۰۰ دیده نشد (خطای ۴۰۴ صفحه CSP خود GitHub را دارد) |

## ۴. نتیجه smoke test مسیرهای GitHub Pages

| مسیر | کد | Content-Type | حجم (بایت) | عنوان |
|---|---:|---|---:|---|
| `/` | 200 | `text/html; charset=utf-8` | 6888 | چابک‌ساز | پیش‌نمایش سایت‌ساز |
| `/previews/01-dashboard/` | 200 | `text/html; charset=utf-8` | 11177 | Prototype پنل چابک‌ساز — داشبورد و سایت‌ها |
| `/previews/02-onboarding/` | 200 | `text/html; charset=utf-8` | 8512 | ورود اولیه و ساخت سایت — نمونه طراحی |
| `/previews/03-agent-center/` | 200 | `text/html; charset=utf-8` | 9814 | مرکز درخواست‌ها — نمونه نمایشی |
| `/previews/04-site-workspace/` | 200 | `text/html; charset=utf-8` | 9933 | فضای مدیریت سایت — نمونه طراحی |
| `/previews/05-template-gallery/` | 200 | `text/html; charset=utf-8` | 10075 | گالری قالب‌ها — نمونه طراحی |
| `/previews/03-agent-center/desktop-main.svg` | 200 | `image/svg+xml` | 5049 | — |
| `/previews/03-agent-center/states.svg` | 200 | `image/svg+xml` | 3699 | — |
| `/previews/05-template-gallery/catalog.svg` | 200 | `image/svg+xml` | 2617 | — |
| `/previews/05-template-gallery/corporate.svg` | 200 | `image/svg+xml` | 2248 | — |
| `/previews/05-template-gallery/store.svg` | 200 | `image/svg+xml` | 2428 | — |
| `/previews/03-agent-center/README.md` | 200 | `text/markdown; charset=utf-8` | 1405 | — |
| `/previews/` | 404 | `text/html; charset=utf-8` | 9379 | صفحه 404 پیش‌فرض GitHub |
| `/nonexistent-smoke-test-377/` | 404 | `text/html; charset=utf-8` | 9379 | صفحه 404 پیش‌فرض GitHub |

نکته: صفحات پیش‌نمایش فقط Prototype هستند؛ در صفحه اصلی صریحاً نوشته شده «این نسخه فقط پیش‌نمایش رابط است... اتصال بک‌اند و انتشار سایت هنوز فعال نیستند». این صفحات خروجی Renderer سایت‌ساز یا سایت آزمایشی مشتری نیستند.

## ۵. بررسی اتصال GitHub Pages به خروجی سایت‌ساز

**نتیجه: اتصال برقرار نیست (Confirmed missing).**

- شاخه `gh-pages` در `a41a7462def23e0eaf29a1c2821d94e8cb13b879` فقط شامل `.nojekyll`، `index.html` و `previews/01..05` است. فایل `CNAME`، `404.html` سفارشی، `robots.txt` یا مسیر سایت‌ساز دیده نشد.
- آخرین Commitها روی `gh-pages` عبارت‌اند از `a41a746` («pages: align request center preview with no-chat product flow»)، `be81653` («pages: add request tracking UI preview») و `b78889a` («build(pages): publish isolated website-builder UI previews») به تاریخ 2026-12-15؛ نشانه انتشار دستی/جدا از مسیر فعلی Agent است.
- در `.github/workflows/` هیچ Workflow برای Build یا Deploy به `gh-pages` وجود ندارد و در `scripts/` و `website-builder/` هیچ اسکریپت یا آداپتور انتشار Pages دیده نشد (جست‌وجوی `gh-pages` فقط ارجاع مستندات و گزارش‌ها را برگرداند).
- در درخت `main`، پوشه `docs/website-builder-ui/` صفحه‌های Prototype با ساختار متفاوت (`01-dashboard/index.html` و ...) دارد که با `previews/01-dashboard/index.html` شاخه `gh-pages` یکسان نیست؛ پس حتی انتشار خودکار از `main` به `gh-pages` برقرار نیست.
- **آزمون تکمیلی Renderer (محلی، نه GitHub Pages):** با `tpl.render_site` یک سند شرکتی دارای نشانه «غیرواقعی» رندر شد؛ مسیرهای `/`، `/about`، `/contact`، `/services` و `/404` تولید شدند. صفحه `/` برابر ۵۵۳۸ بایت، بدون `<script>`، بدون ارجاع `https://`، دارای `role="note"` و `noindex,nofollow` بود. سرور محلی برای `/` کد ۲۰۰ و برای `/nope` کد ۴۰۴ داد. ۱۳ تست Renderer نیز `OK` شدند. این نشان می‌دهد خروجی سایت‌ساز آماده است، اما هنوز روی GitHub Pages منتشر نشده است.

## ۶. DNS، دامنه اختصاصی و هزینه

- هیچ رکورد DNS یا دامنه اختصاصی بررسی‌نشده تغییر نکرد و هیچ `CNAME` در `gh-pages` وجود ندارد؛ نشانی روی دامنه پیش‌فرض `github.io` است.
- گواهی TLS مربوط به `*.github.io` است، نه دامنه اختصاصی.
- طبق تصمیم مالک در #379 هزینه صفر است و در این اجرا هیچ حساب، سرویس، پلن، Worker، دیتابیس یا منبع هزینه‌داری ساخته نشد. وضعیت صورتحساب GitHub قابل مشاهده نبود؛ این مورد از روی «هیچ منبع جدیدی ساخته نشد» و «مخزن عمومی با Pages موجود» استنتاج می‌شود، نه مشاهده مستقیم صورتحساب.

## ۷. Rollback

**وضعیت فعلی: اجرای نشده/لازم نیست.** این اجرا هیچ تغییری روی `gh-pages`، تنظیمات Pages، DNS یا محتوای سایت نداد.

اگر در گام بعد یک سایت آزمایشی روی `gh-pages` منتشر شد، روش بازگشت:

1. پیش از انتشار، SHA فعلی `gh-pages` را ثبت کنید: `a41a7462def23e0eaf29a1c2821d94e8cb13b879`.
2. برای بازگشت، Commit انتشار آزمایشی را روی `gh-pages` با `git revert <publish_commit>` برگردانید (یا در صورت انتشار مستقیم فایل‌ها، همان Commit را revert کنید) و Push کنید؛ تاریخچه را بازنویسی نکنید.
3. تأیید کنید صفحه اصلی همچنان `HTTP 200` است و مسیر سایت آزمایشی (مثلاً `/sites/smoke-test/`) به `404` برمی‌گردد و هیچ `CNAME` اضافه نشده است.
4. اگر نیاز به توقف کامل Pages بود، فقط با مجوز مالک تنظیمات Pages در GitHub غیرفعال شود؛ این کار پیش‌نمایش‌های فعلی را هم از دسترس خارج می‌کند و در این اجرا انجام نشد.

اثبات نبود تغییر: شاخه `gh-pages` روی همان Commit `a41a746` باقی است و صفحات زنده همان حجم/هش پیش از اجرا را دارند.

## ۸. نتیجه معیارهای پذیرش

| معیار پذیرش | وضعیت | توضیح و شاهد |
|---|---|---|
| سایت آزمایشی روی GitHub Pages با HTTPS باز شود | **برآورده نشد** | صفحه اصلی و پنج Prototype با HTTPS باز می‌شوند، اما هیچ سایت آزمایشی تولیدشده توسط سایت‌ساز روی `gh-pages` وجود ندارد و مسیر انتشار از Agent برای `gh-pages` در دسترس نیست |
| هیچ DNS یا دامنه اختصاصی تغییر نکند | **برآورده** | هیچ تغییر DNS/دامنه‌ای انجام نشد؛ `CNAME` در `gh-pages` نیست و گواهی روی `*.github.io` است |
| هزینه جدیدی ایجاد نشود | **برآورده (بر پایه نبود منبع جدید)** | هیچ سرویس/منبع جدیدی ساخته نشد؛ وضعیت صورتحساب مستقیماً مشاهده نشد |

## ۹. موارد نامطمئن و شکاف‌ها

- API عمومی `GET /repos/blackwhiteorg/market-validation-engine/pages` بدون احراز هویت `404` برگرداند؛ بنابراین تنظیمات Pages (منبع Build، وضعیت Enforce HTTPS، وجود دامنه اختصاصی در تنظیمات) مستقیماً دیده نشد. هدایت HTTP→HTTPS و گواهی زنده به‌طور غیرمستقیم تأیید شد.
- دسترسی نوشتن به `gh-pages` یا تنظیمات Pages در این Runtime وجود ندارد؛ انتشار سایت آزمایشی باید توسط مالک یا مسیر مجاز انجام شود.
- برای انتشار آزمایشی آینده باید مشخص شود سایت آزمایشی در چه زیرمسیری از `gh-pages` قرار گیرد (مثلاً `/sites/smoke-test/`)، چه کسی آن را منتشر می‌کند و آیا Workflow جدید Pages مجاز است (`.github/**` در فهرست ممنوع است و به مجوز جدا نیاز دارد).
- صفحات Prototype از اسکریپت درون‌خطی استفاده می‌کنند؛ این بخشی از خروجی سایت‌ساز نیست و در smoke test سایت‌ساز جدا ارزیابی شد.

## ۱۰. گام بعدی پیشنهادی

1. مالک یا اپراتور مجاز، خروجی رندرشده یک سایت غیرواقعی (با `role="note"` و `noindex,nofollow`) را در زیرمسیر مشخصی از `gh-pages` منتشر کند و SHA پیش از انتشار را ثبت کند.
2. همان smoke test این سند روی مسیر جدید تکرار شود: `200`، `text/html; charset=utf-8`، HTTPS، نبود `CNAME`، `404` برای مسیر ناموجود و بررسی نبود داده واقعی/PII.
3. در صورت نیاز به انتشار خودکار، تسک جدا برای Workflow مجاز Pages تعریف شود؛ بدون آن، انتشار دستی/کنترل‌شده بماند.
4. پس از تأیید مسیر زنده، معیار «سایت آزمایشی روی GitHub Pages» را از «برآورده نشد» به «برآورده» تغییر دهد.

## ۱۱. منابع و شاهدهای مستقیم

- صفحه اصلی زنده: https://blackwhiteorg.github.io/market-validation-engine/
- پیش‌نمایش‌ها: https://blackwhiteorg.github.io/market-validation-engine/previews/01-dashboard/ تا `.../05-template-gallery/`
- Issue #377: https://github.com/blackwhiteorg/market-validation-engine/issues/377
- تصمیم مالک و مجوز میزبانی: https://github.com/blackwhiteorg/market-validation-engine/issues/379
- پیش‌بررسی دامنه و میزبان: https://github.com/blackwhiteorg/market-validation-engine/issues/375 و `docs/website-builder-domain-host-preflight.md`
- تصمیم معماری Supabase + GitHub Pages: `website-builder/decisions/0002-supabase-stack.md`
- شاخه انتشار: `gh-pages` در Commit `a41a7462def23e0eaf29a1c2821d94e8cb13b879`
- Renderer و تست‌ها: `website-builder/renderer/templates.py`، `website-builder/renderer/content_schema.py`، `tests/test_renderer_templates.py`، `tests/test_renderer_acceptance.py`
