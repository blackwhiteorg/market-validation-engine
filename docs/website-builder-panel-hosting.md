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
- این Workflow فقط پنل را منتشر می‌کند؛ ساخت فایل‌های سایت از درخواست‌های پنل کار ایجنت است و جدا از انتشار پنل انجام می‌شود.

## پل درخواست پنل تا Issue ایجنت

Edge Function `website-builder-api` در مسیر `POST /sites/{id}/requests` این کارها را انجام می‌دهد:

1. ردیف خصوصی `agent_tasks` را با متن اصلی مشتری ذخیره می‌کند.
2. یک Issue عمومی با عنوان `[AGENT-TASK] [BUILDER]` و نشانگرهای `MVE_SITE_REF` و `MVE_TASK_KEY` (کلید `builder-panel-*`) می‌سازد. در Issue فقط `site_ref`، `task_key`، `task_type`، نقش و خلاصه امن می‌رود؛ متن مشتری و اطلاعات تماس نمی‌رود.
3. `issue_number` و `issue_url` را روی همان ردیف `agent_tasks` ثبت می‌کند و رویداد `task.queued` می‌نویسد.
4. در `GET /sites/{id}/tasks` و `GET /sites/{id}/tasks/{task_id}` برچسب وضعیت Issue را می‌خواند و تغییر وضعیت را در `agent_tasks` و `task_events` (`task.status_changed`) ثبت می‌کند. تکرار خواندن رویداد تکراری نمی‌سازد.

نگاشت برچسب Issue به وضعیت پنل: `status:ready`/`status:queued` → `queued`، `status:waiting` → `waiting`، `status:claimed` → `claimed`، `status:in-progress` → `in_progress`، `status:review`/`status:unverified` → `awaiting_review`، `status:ready-for-preview` → `ready-for-preview`، `status:partial` → `partial`، `status:blocked` → `blocked`، `status:done` یا Issue بسته → `done`.

برای فعال بودن پل، این‌ها لازم است:

| نام | نوع | کاربرد |
|---|---|---|
| `WEBSITE_BUILDER_GITHUB_TOKEN` | Secret تابع Edge | ساخت و خواندن Issue؛ مجوز `Issues: Read and write` روی مخزن. اگر نباشد، `GITHUB_DISPATCH_TOKEN` به‌عنوان جایگزین خوانده می‌شود. |
| `WEBSITE_BUILDER_GITHUB_REPO` | متغیر اختیاری | پیش‌فرض `blackwhiteorg/market-validation-engine` |
| `20261220140000_website_builder_request_issue_bridge.sql` | Migration | ستون‌های `sites.site_ref` و `agent_tasks.issue_number/task_key/role/site_ref` و ایندکس یکتا |

اگر Secret تنظیم نشده باشد یا Migration اعمال نشده باشد، درخواست مثل قبل فقط ردیف `queued` می‌سازد و Issue نمی‌سازد؛ پنل خطا نمی‌دهد.
