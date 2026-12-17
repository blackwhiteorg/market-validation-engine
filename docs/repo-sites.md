# سایت‌های کاربران در ریپو و GitHub Pages (ADR 0003)

- ساختار: هر سایت یک پوشه `sites/<site_ref>/` دارد؛ `/` → `index.html`، `/404` → `404.html`، بقیه → `<path>/index.html`. `site_ref` فقط `^[a-z0-9][a-z0-9-]{0,62}$` است و مسیر خارج از پوشه سایت رد می‌شود.
- `website-builder/renderer/site_store.py`: `render_site_files` خروجی رندرر سه archetype را با لینک‌های نسبی برمی‌گرداند (لینک‌های مطلق رندرر برای زیرمسیر `/market-validation-engine/sites/<site_ref>/` نسبی می‌شوند). `write_site` فقط پوشه همان سایت را با staging/swap جایگزین می‌کند. CLI: `python3 website-builder/renderer/site_store.py <site_ref> <snapshot.json> <sites_root>`.
- پنل: `publicSitePath` و `publicSiteUrl` در `website-builder/panel/site-public-pages-url.js` مسیر `sites/<site_ref>/` و نشانی GitHub Pages را می‌دهند.
- سایت‌های نمونه `sites/demo-corporate/`، `sites/demo-catalog/` و `sites/demo-shop/` فقط `index.html` دارند تا Patch در سقف allowlist بماند. `assert_public_snapshot` و `assert_public_files` ایمیل، تلفن، کلید حساس و `order_request` را قبل و بعد از رندر رد می‌کنند.
- انتشار: `.github/workflows/publish-sites.yml` با push مسیر `sites/**` در `main` یا `workflow_dispatch`، `sites/` را به `gh-pages` همگام می‌کند. Agent مستقیم push نمی‌کند؛ smoke زنده HTTPS پس از ادغام بررسی می‌شود. Rollback: revert commit در `main` و اجرای دوباره workflow یا revert commit `gh-pages`.
