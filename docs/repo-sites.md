# سایت‌های کاربران در ریپو و GitHub Pages (ADR 0003)

- ساختار: هر سایت یک پوشه `sites/<site_ref>/` دارد؛ `/` → `index.html`، `/404` → `404.html`، بقیه → `<path>/index.html`. `site_ref` فقط `^[a-z0-9][a-z0-9-]{0,62}$` است و مسیر خارج از پوشه سایت رد می‌شود.
- `website-builder/renderer/site_store.py`: `render_site_files` خروجی رندرر سه archetype را با لینک‌های نسبی برمی‌گرداند (لینک‌های مطلق رندرر برای زیرمسیر `/market-validation-engine/sites/<site_ref>/` نسبی می‌شوند). `write_site` فقط پوشه همان سایت را با staging/swap جایگزین می‌کند. CLI: `python3 website-builder/renderer/site_store.py <site_ref> <snapshot.json> <sites_root>`.
- پنل: `publicSitePath` و `publicSiteUrl` در `website-builder/panel/site-public-pages-url.js` مسیر `sites/<site_ref>/` و نشانی GitHub Pages را می‌دهند.
- سایت‌های نمونه `sites/demo-corporate/`، `sites/demo-catalog/` و `sites/demo-shop/` فقط `index.html` دارند تا Patch در سقف allowlist بماند. `assert_public_snapshot` و `assert_public_files` ایمیل، تلفن، کلید حساس و `order_request` را قبل و بعد از رندر رد می‌کنند.
- انتشار: `.github/workflows/publish-sites.yml` با push مسیر `sites/**` در `main` یا `workflow_dispatch`، `sites/` را به `gh-pages` همگام می‌کند. Agent مستقیم push نمی‌کند؛ smoke زنده HTTPS پس از ادغام بررسی می‌شود. Rollback: revert commit در `main` و اجرای دوباره workflow یا revert commit `gh-pages`.

## اجرای انتشار و ریشه اجرانشدن workflow (Issue #703)

- در بررسی 2026-12-17، workflow `publish-sites.yml` وضعیت `active` داشت اما `total_count=0` و شاخه `gh-pages` روی `a41a7462def23e0eaf29a1c2821d94e8cb13b879` بدون پوشه `sites/` بود؛ سه نشانی demo کد 404 و ریشه کد 200 داشت.
- علت: تنها Commit لمس‌کننده `sites/**` یعنی `96ae2ff` با `GITHUB_TOKEN` و توسط `github-actions[bot]` ساخته شد و طبق رفتار GitHub Actions، رویدادهای ناشی از `GITHUB_TOKEN` (به‌جز `workflow_dispatch`) اجرای workflow جدید ایجاد نمی‌کنند. `workflow_dispatch` نیز تا این بررسی اجرا نشده بود. اسکریپت همگام‌سازی workflow در شبیه‌سازی محلی با موفقیت `sites/demo-*` را به `gh-pages` منتقل کرد.
- اقدام فوری (نیازمند نگه‌دارنده با دسترسی نوشتن): اجرای دستی از Actions → Publish user sites to GitHub Pages → Run workflow، یا `gh workflow run publish-sites.yml --repo blackwhiteorg/market-validation-engine --ref main`؛ سپس بررسی زنده سه URL و ثبت SHA جدید `gh-pages`.
- پیشنهاد پایدار (نیازمند تأیید مالک؛ `.github/workflows` خارج از محدوده `AGENT_APPLY` است): افزودن `schedule: - cron: "*/15 * * * *"` به تریگرهای `publish-sites.yml` تا بدون اتکا به push ربات، اجرای دوره‌ای تفاوت `sites/` را منتشر کند، یا فراخوانی صریح `workflow_dispatch` پس از ادغام Patchهای `sites/**`.
- Baseline و rollback: SHA قبل از انتشار `a41a7462def23e0eaf29a1c2821d94e8cb13b879`؛ برای بازگشت، Commit انتشار در `gh-pages` revert شود یا Commit `main` revert و workflow دوباره اجرا شود.
