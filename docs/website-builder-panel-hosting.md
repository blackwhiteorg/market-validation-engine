# میزبانی عمومی پنل سایت‌ساز روی GitHub Pages

پنل `website-builder/panel/` با Workflow `Publish panel to GitHub Pages` (`.github/workflows/publish-panel.yml`) روی شاخه `gh-pages` منتشر می‌شود.

## نشانی عمومی

- ورود / سایت‌های من: `https://blackwhiteorg.github.io/market-validation-engine/website-builder/panel/index.html`
- داشبورد: `https://blackwhiteorg.github.io/market-validation-engine/website-builder/panel/dashboard.html`

پوشه `website-builder/panel/` به همان مسیر در `gh-pages` کپی می‌شود. برای درست‌کارکردن مسیرهای `../../docs/website-builder-ui/...` در صفحه‌ها، پوشه `docs/website-builder-ui/` هم در `gh-pages` کنار آن قرار می‌گیرد. فایل `website-builder/src/preview-access.mjs` نیز برای ماژول `workspace.mjs` کپی می‌شود.

## مقادیر عمومی هنگام استقرار

Workflow این سه مقدار را در زمان انتشار تزریق می‌کند و هیچ‌کدام در شاخه `main` ذخیره نمی‌شوند:

| نام | نوع | مقدار |
|---|---|---|
| `MVE_SUPABASE_URL` | Repository variable (یا پیش‌فرض Workflow) | `https://hypvkvewzzbwnqoqokdx.supabase.co` |
| `MVE_WEBSITE_BUILDER_API_BASE` | Repository variable (یا پیش‌فرض Workflow) | `https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/website-builder-api` |
| `MVE_SUPABASE_ANON_KEY` | Repository secret | فقط کلید publishable/anon از داشبورد Supabase (Settings → API Keys) |

قواعد ایمنی در Workflow:

- فقط کلید publishable/anon پذیرفته می‌شود؛ کلید `sb_secret_...` یا JWT با نقش `service_role` رد می‌شود.
- اگر یکی از سه مقدار خالی باشد، انتشار با خطای روشن متوقف می‌شود و صفحه پیکربندی‌نشده منتشر نمی‌شود.
- مقادیر در فایل `deploy-config.js` در کپی انتشار (`gh-pages`) نوشته می‌شوند و یک تگ `<script src="./deploy-config.js"></script>` بعد از `<head>` به همه صفحه‌های HTML پنل اضافه می‌شود؛ در نتیجه `window.MVE_CONFIG` پیش از اجرای ماژول‌ها آماده است و `config.js` همان مقادیر را می‌خواند.
- `MVE_WEBSITE_BUILDER_API_BASE` باید نشانی کامل Supabase باشد؛ مقدار نسبی پیش‌فرض پنل روی دامنه Pages به API نمی‌رسد.

## اجرای دستی

در GitHub → Actions → «Publish panel to GitHub Pages» → Run workflow (شاخه `main`) می‌توان انتشار را دستی اجرا کرد. اجرای خودکار با push روی `main` در مسیرهای `website-builder/panel/**`، `website-builder/src/preview-access.mjs`، `docs/website-builder-ui/**` یا خود فایل Workflow انجام می‌شود.

## محدودیت‌ها

- اگر Secret کلید anon تنظیم نشده باشد، Workflow شکست می‌خورد و تغییری روی `gh-pages` ثبت نمی‌شود.
- این Workflow فقط پنل را منتشر می‌کند؛ ساخت خودکار فایل‌های سایت از درخواست‌های پنل (`agent_tasks`) هنوز پیاده‌سازی نشده و بخش جداگانه‌ای است.
