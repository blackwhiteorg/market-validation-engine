> **یادداشت تاریخ‌دار ۲۰۲۶-۱۲-۲۲:** این سند یک گزارش تاریخی Issue #940 — دوران R2 است و نتایج قدیمی آن حفظ شده‌اند. معماری فعلی از R2 به Supabase Storage منتقل شده است؛ برای وضعیت جدید `SUPABASE-STORAGE.md` را ببینید.

# گزارش اجرای Issue #940 — پیاده‌سازی MVP ChatGPT Static Publisher

- وضعیت: `completed` (برای پیاده‌سازی و تست محلی؛ Deploy زنده انجام نشده و خارج از محدوده این Issue بود)
- شاخه کاری: `agent/static-publisher-940` (از `experiment/chatgpt-static-publisher`)
- محدوده تغییرات: فقط `standalone-static-publisher/**`

## خلاصه تغییرات

- `src/worker.mjs`: Worker با دو نقش جدا بر اساس `Host`:
  - Origin پنل/API: `GET /` (صفحه فارسی)، `GET /api/config`، `POST /api/publish`.
  - Origin محتوا (`CONTENT_ORIGIN`): فقط `GET/HEAD /<slug>` برای سرو دقیق HTML ذخیره‌شده.
- اعتبارسنجی ورودی: فقط `application/json` یا `text/html`؛ سند کامل `<html>`؛ رد ZIP/NUL؛ حداکثر HTML 512 KiB و بدنه 528 KiB؛ بررسی هم `Content-Length` و هم stream؛ timeout ۱۵ ثانیه؛ اعتبارسنجی `slug` با regex؛ شناسه تصادفی ۱۲ نویسه‌ای در صورت نبود slug.
- کنترل سوءاستفاده: Fail closed بدون `TURNSTILE_SECRET` یا `PUBLISH_TOKEN`؛ بررسی Turnstile با fail-closed روی خطا/timeout؛ محدودیت نرخ درون‌حافظه‌ای بر اساس IP؛ بدون هدر CORS روی API انتشار.
- جلوگیری از overwrite: بررسی `head` قبل از `put`؛ پاسخ `409 slug_taken` و عدم تغییر محتوای قبلی.
- هدرهای امنیتی: CSP با `sandbox` بدون `allow-same-origin`، `nosniff`، `no-referrer`، `Cross-Origin-Resource-Policy: same-origin`، `Permissions-Policy`، بدون `Set-Cookie`.
- `src/panel.mjs`: صفحه فارسی RTL واکنش‌گرا با Paste، بارگذاری فایل، slug اختیاری، نمایش خطا، URL نتیجه و دکمه کپی؛ Turnstile در صورت تنظیم site key.
- `test/worker.test.mjs`: ۱۳ تست با `node:test` و R2 mock بدون هیچ credential.
- `wrangler.toml` (placeholder)، `.dev.vars.example`، `.gitignore`، `README.md`، `DEPLOYMENT.md`، `CHATGPT_PROMPT.md`.

## فایل‌های تغییرکرده/جدید (همه زیر `standalone-static-publisher/`)

- `src/worker.mjs` (جدید)
- `src/panel.mjs` (جدید)
- `test/worker.test.mjs` (جدید)
- `wrangler.toml` (جدید)
- `package.json` (جدید)
- `.gitignore` (جدید)
- `.dev.vars.example` (جدید)
- `README.md` (جدید)
- `DEPLOYMENT.md` (جدید)
- `CHATGPT_PROMPT.md` (جدید)
- `REPORT-940.md` (جدید)

هیچ فایل موجودی (از جمله `website-builder/**`، `sites/**`، `supabase/**`، `skills/**`، `.github/**`، `SKILL.md`) تغییر نکرده است.

## تست‌های اجراشده

دستور:

```bash
cd standalone-static-publisher
npm test
```

خروجی واقعی (خلاصه):

```text
> standalone-static-publisher@0.1.0 test
> node --test test/worker.test.mjs

✔ end-to-end: submit HTML -> stored in R2 mock -> returned URL returns exact HTML
✔ panel page is Persian and served with strict headers
✔ GET /api/config returns public config only
✔ malformed requests: wrong method, content type, invalid JSON, missing html
✔ oversized HTML is rejected by Content-Length and by streamed body limit
✔ invalid slug is rejected; valid custom slug is accepted
✔ anti-abuse: fails closed without credentials, rejects bad token and Turnstile failure
✔ rate limit blocks anonymous abuse after the configured maximum
✔ cross-site overwrite: existing slug is never overwritten and no CORS headers are exposed
✔ content origin: missing object -> 404, invalid slug -> 404, non-GET/HEAD -> 405
✔ published HTML response carries strict isolation/security headers and no cookies
✔ raw text/html publish works with token header and keeps exact bytes
✔ generateSlug produces unguessable lowercase slugs and contentHeaders builds safe headers
ℹ tests 13
ℹ pass 13
ℹ fail 0
```

- Node.js: v24.22.1. هیچ dependency نصب نشد.
- اجرا‌نشده: `wrangler dev`، `wrangler deploy`، تست مرورگر واقعی صفحه پنل، تست Turnstile واقعی و R2 واقعی (نیازمند حساب/credential و تأیید جداگانه مالک).

## ریسک‌ها و موانع

- **Deploy زنده انجام نشده** (عمدی طبق محدودیت‌های Issue و Skill). جداسازی دو Origin باید در محیط واقعی با دامنه/worker مجزا فراهم و تأیید شود؛ وگرنه Deploy باید `blocked` بماند.
- محدودیت نرخ درون‌حافظه‌ای به‌ازای isolate است؛ برای محیط زنده باید Cloudflare Rate Limiting در لبه اضافه شود.
- جلوگیری از overwrite با بررسی `head` سپس `put` است؛ در هم‌زمانی بسیار نادر دو درخواست با یک slug ممکن است آخرین نوشتن برنده شود. کلید تصادفی پیش‌فرض این ریسک را عملاً حذف می‌کند.
- صفحه پنل در مرورگر واقعی مشاهده/کلیک نشده است؛ فقط ساختار HTML و هدرهای آن با تست بررسی شد.
- Turnstile واقعی تست نشد؛ فقط منطق verify با mock تست شد.

---

## افزوده تاریخ‌دار ۲۰۲۶-۱۲-۲۲ — معماری جدید (تصمیم مالک)

این گزارش نتیجه اجرای تاریخی Issue #940 در دوران **Cloudflare R2** را حفظ می‌کند و نتیجه قدیمی R2 را به‌اشتباه موفقیت Supabase نشان نمی‌دهد. بر اساس تصمیم مالک در ۲۰۲۶-۱۲-۲۲، R2 کاملاً منتفی شد و ذخیره‌سازی به **Supabase Storage** در پروژه موجود `market-agent-gateway` و Bucket خصوصی `chatgpt-static-publisher-sites` منتقل شد. کد Worker و تست‌های محلی اکنون با mock Supabase Storage پاس می‌شوند؛ جزئیات، تست‌های واقعی اجراشده و وضعیت `blocked` آماده‌بودن Storage و انتشار زنده در `SUPABASE-STORAGE.md` آمده است.
