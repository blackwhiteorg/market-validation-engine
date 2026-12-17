# انتشار سایت آزمایشی غیرواقعی روی GitHub Pages (مسیر مجاز و بازگشت)

وضعیت: **آماده برای انتشار توسط مالک؛ ایجنت دسترسی نوشتن به شاخهٔ `gh-pages` ندارد** (طبق Skill، ایجنت نباید توکن GitHub بگیرد یا مستقیم Commit کند و Deploy فقط با مجوز مالک است).

## حقایق مشاهده‌شده (2026-12-17 16:52 UTC)

- صفحهٔ فعلی GitHub Pages: `https://blackwhiteorg.github.io/market-validation-engine/` → HTTP 200 با HTTPS (گواهی معتبر، `strict-transport-security`)، محتوای فعلی فقط Prototype رابط است (`index.html` و `previews/01..05`).
- زیرمسیر `sites/smoke-test/` هنوز وجود ندارد → HTTP 404.
- `CNAME` در شاخهٔ `gh-pages` وجود ندارد (`/CNAME` → 404).
- SHA مرجع قبل از انتشار (`gh-pages`): `a41a7462def23e0eaf29a1c2821d94e8cb13b879` («pages: align request center preview with no-chat product flow»).

## تولید خروجی غیرواقعی

```bash
python3 website-builder/scripts/render_pages_test_site.py --output sites/smoke-test
```

اسکریپت با Renderer سایت‌ساز یک سایت شرکتی نمایشی می‌سازد و در هر صفحه وجود بنر `role="note"`، متای `noindex,nofollow` و نشانگر «غیرواقعی» را الزامی می‌کند و در صورت یافتن ایمیل/شمارهٔ طولانی متوقف می‌شود. خروجی شامل `index.html`, `services/`, `about/`, `contact/`, `404.html` و `manifest.json` است. این مسیر عمداً `CNAME` نمی‌سازد.

## مسیر مجاز انتشار (مالک با دسترسی Write)

```bash
git clone --branch gh-pages --single-branch https://github.com/blackwhiteorg/market-validation-engine.git gh-pages
cd gh-pages
git rev-parse HEAD   # باید a41a7462def23e0eaf29a1c2821d94e8cb13b879 باشد
# خروجی تولیدشده را در زیرمسیر sites/smoke-test کپی کنید (یا اسکریپت را با --output sites/smoke-test اجرا کنید)
git add sites/smoke-test
git commit -m "pages: publish non-real rendered test site"
git push origin gh-pages
```

## Smoke test زنده (پس از انتشار)

```bash
curl -sSI https://blackwhiteorg.github.io/market-validation-engine/sites/smoke-test/ | head -5   # HTTP 200 + HTTPS
curl -sSI https://blackwhiteorg.github.io/market-validation-engine/sites/smoke-test/no-such-page/ | head -1  # HTTP 404
curl -sS  https://blackwhiteorg.github.io/market-validation-engine/sites/smoke-test/ | grep -E 'role="note"|noindex,nofollow|غیرواقعی'
test ! -e CNAME
```

## بازگشت (Rollback)

- SHA مرجع پیش از انتشار: `a41a7462def23e0eaf29a1c2821d94e8cb13b879`.
- اگر انتشار به‌صورت یک Commit جدا بود: `git revert <publish_commit_sha> && git push origin gh-pages`.
- یا بازگشت کامل: `git reset --hard a41a7462def23e0eaf29a1c2821d94e8cb13b879 && git push --force-with-lease origin gh-pages`.
- پس از بازگشت، `/sites/smoke-test/` باید دوباره 404 شود و SHA شاخه برابر مرجع باشد.
