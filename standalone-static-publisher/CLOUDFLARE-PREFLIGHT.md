> **یادداشت تاریخ‌دار ۲۰۲۶-۱۲-۲۲:** این سند یک گزارش تاریخی پیش‌بررسی Cloudflare — Issue #942 — دوران R2 است و نتایج قدیمی آن حفظ شده‌اند. معماری فعلی از R2 به Supabase Storage منتقل شده است؛ برای وضعیت جدید `SUPABASE-STORAGE.md` را ببینید.

# پیش‌بررسی Cloudflare و راهنمای دسترسی حداقلی — Issue #942

سند فقط‌خواندنی برای استقرار MVP Issue #940 (ChatGPT Static Publisher).

- **تاریخ بررسی مستندات و DNS:** 2026-12-22 (UTC)
- **شاخه هدف:** `experiment/chatgpt-static-publisher`
- **وضعیت این تحویل:** `completed` برای مستندات، جدول مجوزها، runbook و اسکریپت preflight آزمایش‌شده؛ **بررسی زنده Cloudflare و Deploy: `blocked`** (توکن/دسترسی Cloudflare در اختیار ایجنت نیست و طبق Issue نباید درخواست یا استفاده شود).
- **هیچ منبع Cloudflare، Bucket، Worker، Route، Custom Domain، DNS، Secret یا پلن پولی ساخته/تغییر داده نشد.** هیچ Token یا Global API Key درخواست، دریافت یا چاپ نشد.

## ۱. خلاصه اجرایی

- برای نسخه اولیه MVP می‌توان بدون هیچ DNS یا دامنه اختصاصی روی `workers.dev` تست/Deploy کرد، به شرطی که **دو Origin جدا** همچنان رعایت شود: دو Worker مجزا با نام‌های متفاوت (`panel` و `content`) روی همان `workers.dev` subdomain، که دو hostname متفاوت می‌سازند.
- حداقل توکن برای Deploy دستی: `Workers Scripts:Edit` + `Workers R2 Storage:Read` (و `Workers R2 Storage:Edit` فقط اگر ساخت/تغییر Bucket هم به همان توکن سپرده شود)، محدود به همان حساب. برای Custom Domain/Route در آینده `Zone:Read` و `Workers Routes:Edit` روی Zone مشخص لازم است. هیچ‌کدام از `Billing`، `Account Settings:Edit` یا Global API Key لازم نیستند.
- بررسی DNS روز 2026-12-22 (فقط‌خواندنی از طریق DoH عمومی) همان یافته‌های تاریخ‌دار مخزن را تأیید کرد: Nameserverهای `chabooksaz.ir` هنوز ArvanCloud (`b.ns.arvancdn.ir` و `v.ns.arvancdn.ir`) هستند و `ai.chabooksaz.ir` و `sites.chabooksaz.ir` هنوز رکورد A مستقیم به `46.249.107.224` دارند. **فرض نکنید Zone روی Cloudflare فعال است.** انتقال Zone/DNS نیاز به تأیید صریح مالک دارد.
- اسکریپت `scripts/cloudflare-preflight.mjs` فقط `GET` می‌زند، توکن را هرگز چاپ نمی‌کند و نتیجه هر بررسی را PASS/FAIL/WARN/SKIP می‌دهد. ۹ تست آن با mock و بدون credential پاس شد.

## ۲. مستندات رسمی بررسی‌شده در 2026-12-22

| موضوع | لینک رسمی | نکته کلیدی مرتبط با این پروژه |
|---|---|---|
| فهرست مجوزهای API Token | https://developers.cloudflare.com/fundamentals/api/reference/permissions/ | نام گروه‌ها: `Workers Scripts Read`، `Workers R2 Storage Read/Edit`، `Workers Routes Read/Edit` (Zone)، `DNS Read/Write` (Zone)، `Zone Read`، `Turnstile Read/Edit` (Account) |
| ساخت API Token | https://developers.cloudflare.com/fundamentals/api/get-started/create-token/ | مسیر داشبورد، Start from scratch، سیاست Account/Zone، انقضا، نمایش فقط یک‌باره توکن، تست با `/user/tokens/verify` |
| یافتن Account ID و Zone ID | https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/ | Account Home → Search → Copy account ID؛ یا Workers & Pages → Account Details؛ Zone ID در Overview → API |
| workers.dev | https://developers.cloudflare.com/workers/configuration/routing/workers-dev/ | محدودیت نام Worker (≤۶۳ نویسه، حروف/عدد/خط تیره)، Browser Integrity Check غیرقابل‌خاموش‌شدن روی workers.dev، خطای 1010 برای User-Agentهای پیش‌فرض برخی کتابخانه‌ها، توصیه به Route/Custom Domain برای production |
| Custom Domains | https://developers.cloudflare.com/workers/configuration/routing/custom-domains/ | نیاز به Zone فعال Cloudflare و Worker؛ Cloudflare خودش DNS و گواهی را می‌سازد؛ روی CNAME موجود یا Zone غیرمالک ممکن نیست؛ از wildcard DNS پشتیبانی نمی‌کند |
| Routes | https://developers.cloudflare.com/workers/configuration/routing/routes/ | نیاز به Zone فعال و رکورد proxied؛ مجوز `Workers Routes Edit` روی Zone |
| احراز هویت R2 | https://developers.cloudflare.com/r2/api/tokens/ | توکن‌های S3 (`Object Read & Write` و ...) فقط برای API سازگار با S3 هستند؛ برای API/REST کلادفلر و Wrangler از `Workers R2 Storage Read/Edit` استفاده کنید |
| تأیید سمت سرور Turnstile | https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ | `POST https://challenges.cloudflare.com/turnstile/v0/siteverify` با `secret` ویجت و پاسخ کاربر؛ نیازی به API Token کلادفلر در Runtime نیست |
| نقش‌ها و مجوزهای Workers | https://developers.cloudflare.com/workers/authorization/ | انتشار Worker موجود نیاز به Editor/نوشتن Workers دارد؛ ساخت Worker جدید در سطح محصول Admin/نوشتن |
| Secrets در GitHub Actions | https://docs.github.com/en/actions/how-tos/security-for-github-actions/security-guides/using-secrets-in-github-actions | مسیر Repository secrets و Environment secrets، ماسک‌شدن در لاگ‌ها، عدم دسترسی forkها به Secretها |

> نام مجوزها ممکن است در داشبورد به شکل `Workers Scripts:Edit` و در API به شکل `Workers Scripts Write` نمایش داده شود؛ در زمان ساخت توکن، همان نام‌های داخل داشبورد را انتخاب کنید و با preflight تأیید بگیرید.

## ۳. جدول حداقل مجوزها (Permission × Operation)

| عملیات | نوع Scope | حداقل مجوز لازم | یادداشت |
|---|---|---|---|
| بررسی اعتبار توکن (`GET /user/tokens/verify`) | — | خود توکن فعال کافی است | برای Account API Token ممکن است `/accounts/{id}/tokens/verify` لازم باشد؛ اسکریپت preflight هر دو را امتحان می‌کند |
| خواندن Account ID از API (`GET /accounts`) | Account | Account membership/خواندن حساب | ساده‌تر: مالک Account ID را از داشبورد کپی و در متغیر محیطی بگذارد |
| بررسی فقط‌خواندنی Workers (`GET .../workers/scripts`, `.../workers/subdomains`) | Account | `Workers Scripts:Read` | فقط برای preflight؛ برای Deploy کافی نیست |
| بررسی فقط‌خواندنی R2 (`GET .../r2/buckets`) | Account | `Workers R2 Storage:Read` | فهرست Bucketها را برمی‌گرداند؛ اسکریپت فقط نام‌ها را نشان می‌دهد |
| بررسی فقط‌خواندنی Zone (`GET /zones?name=...`) | Zone (محدود به `chabooksaz.ir`) | `Zone:Read` | اختیاری؛ برای workers.dev لازم نیست. اگر Zone روی Cloudflare نباشد، WARN طبیعی است |
| بررسی فقط‌خواندنی Turnstile (`GET .../challenges/widgets`) | Account | `Turnstile:Read` | اختیاری؛ برای Deploy لازم نیست |
| آپلود/به‌روزرسانی کد Worker (`wrangler deploy`) | Account | `Workers Scripts:Edit` | برای Deploy اولیه و انتشار مجدد |
| تنظیم Secretهای Worker (`TURNSTILE_SECRET`, `PUBLISH_TOKEN`) | Account | `Workers Scripts:Edit` | `wrangler secret put`؛ مقدار Secret را مالک مستقیم وارد می‌کند |
| ساخت/فعال‌سازی `workers.dev` subdomain | Account | `Workers Scripts:Edit` | اگر حساب هنوز subdomain ندارد، ساخت اولیه از داشبورد توسط مالک مطمئن‌تر است |
| اتصال R2 binding هنگام Deploy | Account | `Workers Scripts:Edit` + `Workers R2 Storage:Read` | `Read` برای تأیید وجود Bucket در زمان Deploy توصیه می‌شود؛ خود Worker در Runtime از binding استفاده می‌کند نه API Token |
| ساخت R2 Bucket (یک‌بار) | Account | `Workers R2 Storage:Edit` | می‌توان این کار را یک‌بار در داشبورد توسط مالک انجام داد تا توکن Deploy فقط Read داشته باشد |
| نوشتن/خواندن Object در R2 توسط Worker | — | نیازی به API Token ندارد | از binding `SITES` در `wrangler.toml` استفاده می‌شود |
| اتصال Custom Domain (در صورت تأیید مالک) | Account + Zone | `Workers Scripts:Edit` + `Workers Routes:Edit` (روی همان Zone) | Cloudflare رکورد DNS و گواهی را خودش می‌سازد؛ خودِ Custom Domain به DNS Edit دستی نیاز ندارد |
| ساخت Route (در صورت تأیید مالک) | Zone | `Workers Routes:Edit` | رکورد DNS proxied باید وجود داشته باشد؛ ساخت دستی رکورد به `DNS:Edit` نیاز دارد |
| ساخت Widget واقعی Turnstile | Account | `Turnstile:Edit` | می‌توان یک‌بار در داشبورد انجام داد؛ Runtime فقط به `TURNSTILE_SECRET` نیاز دارد |
| قواعد Rate Limiting/WAF لبه (اختیاری، پس از دامنه اختصاصی) | Zone | مجوزهای WAF/Rate Limiting همان Zone | روی `workers.dev` قابل تنظیم برای Zone خودتان نیست |
| صورتحساب/پلن | Account | `Billing:Read/Edit` | **لازم نیست؛ در توکن قرار ندهید** |
| تنظیمات حساب/اعضا | Account | `Account Settings:Read/Edit` | **لازم نیست؛ در توکن قرار ندهید** |
| Global API Key | — | — | **هرگز استفاده نشود** |

### توکن‌های پیشنهادی (تفکیک وظیفه)

1. **توکن A — فقط‌خواندنی preflight (کوتاه‌مدت، مثلاً ۷ یا ۳۰ روز):**
   - Account scope (همان حساب): `Workers Scripts:Read`، `Workers R2 Storage:Read`
   - در صورت نیاز به بررسی Zone (اختیاری): Zone scope فقط `chabooksaz.ir`: `Zone:Read`
   - در صورت نیاز به بررسی Turnstile (اختیاری): `Turnstile:Read`
2. **توکن B — Deploy (فقط برای CI یا اپراتور، ۳۰/۹۰ روز):**
   - Account scope (همان حساب): `Workers Scripts:Edit`، `Workers R2 Storage:Read`
   - فقط اگر ساخت Bucket هم از طریق همین توکن انجام می‌شود: `Workers R2 Storage:Edit`
   - فقط در صورت تأیید Custom Domain/Route: Zone scope فقط `chabooksaz.ir`: `Workers Routes:Edit` (و در صورت نیاز `Zone:Read`)
3. هیچ‌کدام از توکن‌ها نباید `Billing`، `Account Settings:Edit` یا دسترسی همه Zoneها/همه حساب‌ها را داشته باشد. در صورت امکان Client IP filtering و تاریخ انقضا تنظیم شود.

## ۴. Runbook ایجاد توکن در داشبورد (بدون درخواست یا ارسال Secret)

1. مالک وارد داشبورد Cloudflare شود: https://dash.cloudflare.com/
2. مسیر توکن کاربر: **My Profile > API Tokens** (یا در نمای Settings جدید: profile icon > **Settings** > **User settings** > **API credentials** > **API tokens**). مسیر Account API Token: **Manage account > Account API tokens** (یا **Manage account > Settings > Account settings > Account API tokens**). لینک مستقیم: https://dash.cloudflare.com/profile/api-tokens/
3. **Create token** → **Start from scratch** (یا قالب **Edit Cloudflare Workers** را انتخاب و سپس مجوزهای اضافی را حذف کنید).
4. نام توکن را واضح بگذارید، مثلاً `static-publisher-preflight-readonly`.
5. Policy از نوع **Account** با resource **Include → حساب مشخص** بسازید و مجوزهای جدول بخش ۳ را اضافه کنید. برای Zone (در صورت نیاز) policy دوم از نوع **Zone** فقط برای `chabooksaz.ir` بسازید.
6. **Token expiration** را روی ۷/۳۰/۹۰ روز بگذارید. (Client IP filtering اختیاری است.)
7. **Continue to summary** → بررسی کنید هیچ مجوز اضافه‌ای مثل Billing یا Account Settings وجود نداشته باشد → **Create token**.
8. مقدار توکن فقط یک‌بار نمایش داده می‌شود. آن را **مستقیماً** در GitHub Actions Secrets (بخش ۷) یا فایل محیطی محلی خارج از مخزن ذخیره کنید. آن را در چت، Issue، PR، Commit، Screenshot یا لاگ نگذارید.
9. Account ID را از **Account Home → Search → Copy account ID** یا **Workers & Pages → Account Details** کپی کنید (یا بگذارید اسکریپت preflight در صورت تک‌حسابی بودن پیدا کند).
10. اعتبار را با اسکریپت preflight (بخش ۶) بررسی کنید. اگر لازم شد توکن را باطل کنید: داشبورد → API Tokens → **Roll/Revoke** یا Delete.

## ۵. Deploy اولیه روی `workers.dev` بدون DNS (و مقایسه با دامنه اختصاصی)

### آیا ممکن است؟ بله

Cloudflare برای هر حساب یک `workers.dev` subdomain دارد و هر Worker به‌صورت پیش‌فرض روی `https://<worker-name>.<subdomain>.workers.dev` در دسترس است. این کار به هیچ رکورد DNS یا دامنه اختصاصی نیاز ندارد.

### نکته حیاتی: جدایی دو Origin بدون DNS

Worker فعلی بر اساس `Host` تصمیم می‌گیرد (اگر host برابر hostِ `CONTENT_ORIGIN` باشد فقط `GET/HEAD /<slug>`، وگرنه پنل/API). بنابراین برای MVP دو Worker مجزا با **همان کد** روی همان `workers.dev` subdomain deploy کنید:

| Worker | نام نمونه | `CONTENT_ORIGIN` | Secretهای لازم | نقش |
|---|---|---|---|---|
| پنل/API | `static-publisher-panel` | `https://static-publisher-content.<subdomain>.workers.dev` | `TURNSTILE_SECRET` (و `TURNSTILE_SITE_KEY` در vars) | صفحه فارسی و `POST /api/publish` |
| محتوا | `static-publisher-content` | `https://static-publisher-content.<subdomain>.workers.dev` | ندارد | فقط سرو `GET/HEAD /<slug>`؛ چون host آن برابر `CONTENT_ORIGIN` است، پنل/API روی آن سرو نمی‌شود |

هر دو Worker به همان R2 Bucket (`SITES`) وصل می‌شوند. این دو hostname دو Origin متفاوت می‌سازند و پنل روی host محتوا سرو نمی‌شود.

نکته: اگر بخواهید هر دو Worker را با یک فایل `wrangler.toml` deploy کنید، دو config جدا (یا تغییر نام/متغیرها) لازم است؛ این کار در Issue بعدی و فقط با تأیید مالک انجام شود.

### محدودیت‌های `workers.dev`

- طبق مستندات کلادفلر، `workers.dev` «Free website» محسوب می‌شود و برای پروژه‌های شخصی/هابی است؛ برای production، Route یا Custom Domain توصیه شده است.
- **Browser Integrity Check** روی zone مدیریت‌شده `workers.dev` همیشه فعال است و قابل خاموش‌شدن نیست؛ برخی کلاینت‌های خودکار با User-Agent پیش‌فرض (مثلاً Python urllib) قبل از رسیدن به Worker خطای 1010 می‌گیرند. برای تست باید User-Agent توصیفی بفرستید.
- قواعد Rate Limiting/WAF سفارشی روی Zone شما اعمال نمی‌شود (چون Zone مال شما نیست). محدودیت نرخ درون‌حافظه‌ای Worker (per isolate) باقی است.
- نام Worker باید ≤۶۳ نویسه و فقط حروف/عدد/خط تیره باشد و با خط تیره شروع/تمام نشود.
- برای Custom Domain بعدی باید Zone فعال Cloudflare داشته باشید؛ `workers_dev = false` در `wrangler.toml` می‌تواند `workers.dev` را خاموش کند (توجه: اگر در داشبورد خاموش کنید ولی در config نگذارید، Deploy بعدی دوباره فعالش می‌کند).

### مقایسه `workers.dev` و دامنه اختصاصی

| موضوع | `workers.dev` | Custom Domain (مثلاً `ai.chabooksaz.ir`) |
|---|---|---|
| نیاز به DNS/Zone کلادفلر | ندارد | Zone فعال Cloudflare لازم است |
| گواهی TLS | خودکار | Cloudflare خودش می‌سازد |
| سرعت شروع | فوری | نیاز به تأیید مالک، انتقال NS/رکورد و انتظار انتشار |
| محدودیت wildcard | نام‌ها زیر `workers.dev` subdomain هستند | Custom Domain از wildcard DNS پشتیبانی نمی‌کند؛ فقط hostname دقیق |
| مناسب برای production | محدود (BIC، Free website، بدون WAF سفارشی) | مناسب‌تر |
| هزینه | در محدوده پلن فعلی حساب | ممکن است به پلن/Zone و Advanced Certificate نیاز شود (نیاز به تأیید هزینه) |
| نیاز به مجوز اضافه توکن | ندارد | `Zone:Read` + `Workers Routes:Edit` روی همان Zone |

## ۶. یافته‌های DNS دامنه `chabooksaz.ir` (تاریخ‌دار و نیازمند بازبینی زنده)

### سابقه ثبت‌شده در مخزن

- `docs/live-state-audit.md` (بررسی 2026-12-15):
  - Nameserverهای authoritative: `b.ns.arvancdn.ir` و `v.ns.arvancdn.ir`؛ SOA: `hostmaster.arvancloud.ir`.
  - رکورد A برای `ai.chabooksaz.ir` و `sites.chabooksaz.ir`: هر دو `3600 IN A 46.249.107.224`.
  - اتصال TCP پورت‌های 80 و 443 از Runtime آن زمان Timeout شد؛ TLS/HTTP نامعلوم ثبت شد.
- `docs/website-builder-domain-host-preflight.md` (بررسی 2026-12-16):
  - wildcard `*.chabooksaz.ir` هم به `46.249.107.224` اشاره می‌کرد؛ AAAA/CNAME خالی؛ CAA و DNSSEC خالی.
  - IP در محدوده‌های رسمی IPv4 کلادفلر نبود (RDAP: `BitCommand` / `Deployish Limited`).
  - گواهی wildcard در CT Logs از Let's Encrypt (فقط شاهد CT، نه اثبات نصب سالم).
  - نتیجه صریح سند: پیکربندی فعلی DNS با Custom Domain کلادفلر سازگار نیست و Zone روی Cloudflare فعال نیست.

### بازبینی فقط‌خواندنی در 2026-12-22 (از همین Runtime)

با درخواست خواندنی DoH عمومی کلادفلر (`https://cloudflare-dns.com/dns-query`، بدون تغییر DNS):

```text
NS chabooksaz.ir: b.ns.arvancdn.ir, v.ns.arvancdn.ir
A ai.chabooksaz.ir: 46.249.107.224
A sites.chabooksaz.ir: 46.249.107.224
```

این نتیجه **تاریخ‌دار (2026-12-22)** است و فقط نشان می‌دهد پاسخ DNS عمومی هنوز همان مقصد سابق را می‌دهد؛ نه مالکیت Zone، نه سلامت سرور و نه TLS زنده را اثبات نمی‌کند. **فرض نکنید Zone روی Cloudflare فعال است.** هرگونه تغییر Nameserver، رکورد DNS، حذف wildcard، یا اتصال Custom Domain پس از تصمیم مالک و اخذ مجوز جداگانه انجام می‌شود. قبل از هر تغییر باید از Zone فعلی نسخه پشتیبان/خروجی گرفته شود.

## ۷. اسکریپت Preflight فقط‌خواندنی

فایل: `scripts/cloudflare-preflight.mjs` (بدون هیچ dependency؛ Node.js 18+).

### ویژگی‌های امنیتی

- فقط درخواست‌های `GET` به `https://api.cloudflare.com/client/v4` می‌فرستد؛ هیچ endpoint نوشتنی ندارد.
- توکن را فقط از متغیر محیطی `CLOUDFLARE_API_TOKEN` می‌خواند (از آرگومان خط فرمان نمی‌گیرد تا در تاریخچه shell dumps/process list نیاید).
- توکن را هرگز چاپ نمی‌کند؛ در صورت بازگشت توکن در پیام خطای API هم آن را با `[REDACTED]` جایگزین می‌کند و هدرهای `Bearer` را پاک می‌کند.
- متن کامل پاسخ‌های API یا فهرست کامل منابع را چاپ نمی‌کند؛ فقط نام‌ها/شناسه‌های لازم برای گزارش.
- timeout هر درخواست ۱۵ ثانیه است و خطای شبکه/token را به‌صورت PASS/FAIL/WARN گزارش می‌کند.
- بررسی‌ها: اعتبار توکن، Account ID (از env یا کشف تک‌حسابی)، `Workers Scripts:Read`، `workers.dev` subdomain، `Workers R2 Storage:Read`، وجود Bucket اختیاری، Zone اختیاری (`CF_ZONE_NAME`)، Turnstile اختیاری (`CF_CHECK_TURNSTILE=1`).
- خروجی ۰ فقط وقتی است که توکن فعال، Workers read و R2 read پاس باشند؛ Zone ناموجود یا نبود `workers.dev` subdomain فقط WARN است.

### اجرا

```bash
cd standalone-static-publisher

# 1) حداقل متغیرها؛ توکن را در chat/فایل مخزن نگذارید:
export CLOUDFLARE_API_TOKEN='...'          # فقط در محیط امن خودتان
export CLOUDFLARE_ACCOUNT_ID='...'

# 2) بررسی فقط‌خواندنی (گزینه‌های اختیاری):
CF_ZONE_NAME=chabooksaz.ir CF_BUCKET_NAME=static-publisher-sites \
  node scripts/cloudflare-preflight.mjs

# 3) خروج از محیط یا بستن terminal بعد از کار
unset CLOUDFLARE_API_TOKEN
```

### اجرای آزمایشی بدون توکن (خروجی واقعی در همین تحویل)

```text
Cloudflare read-only preflight (GET only, token is never printed)
[FAIL] token: CLOUDFLARE_API_TOKEN is not set. Put it in the shell environment or GitHub Actions Secrets. Never paste it in chat, issues, or commits.
Preflight result: NOT READY (missing token).
EXIT=1
```

### تست‌های اسکریپت (بدون شبکه/credential)

```bash
node --test test/preflight.test.mjs
```

نتیجه واقعی: **9 pass / 0 fail** (Node v24.22.1). تست‌ها با `fetch` ساختگی بررسی می‌کنند: نبود توکن بدون هیچ درخواست شبکه، همه درخواست‌ها GET هستند، توکن چاپ نمی‌شود حتی وقتی API آن را در خطا برمی‌گرداند، fallback توکن Account-owned، کشف/ابهام Account، خطای دسترسی Workers/R2، WARN بودن Zone روی ArvanCloud، و خطای شبکه/timeout.

### بررسی زنده فعلی: `blocked`

در این محیط `CLOUDFLARE_API_TOKEN` و `CLOUDFLARE_ACCOUNT_ID` وجود ندارند و طبق محدودیت Issue هیچ توکنی درخواست نشد؛ بنابراین اجرای زنده preflight انجام نشد. مالک باید پس از ساخت توکن فقط‌خواندنی (بخش ۴) آن را در محیط امن خود اجرا کند و خروجی PASS/FAIL را بدون مقدار توکن ثبت کند.

## ۸. راهنمای کوتاه Secrets در GitHub Actions

1. در GitHub مخزن `blackwhiteorg/market-validation-engine` بروید: **Settings > Secrets and variables > Actions** (برای کنترل بیشتر: **Environments** → ساخت محیط مثلاً `production` با Required reviewers و قرار دادن Secretها در Environment secrets).
2. **New repository secret** (یا Environment secret) بزنید و این نام‌ها را جدا اضافه کنید:
   - `CLOUDFLARE_API_TOKEN` — توکن Deploy (توکن B، حداقل دسترسی بخش ۳)
   - `CLOUDFLARE_ACCOUNT_ID` — شناسه حساب (Secret نیست ولی نگه‌داشتنش در Secretها بهتر است)
   - `TURNSTILE_SECRET` — Secret ویجت Turnstile (برای `wrangler secret put` یا تزریق امن)
   - `PUBLISH_TOKEN` — فقط اگر برای محیط/اپراتور لازم است (اختیاری)
3. مقدار هر Secret را **فقط مالک** مستقیماً در فرم GitHub وارد می‌کند. هیچ مقدار Secret را در Issue، چت، PR، Commit، Screenshot یا فایل مخزن نفرستید. فایل `.dev.vars` در `.gitignore` است.
4. در Workflow آینده (توجه: `.github/**` در این Issue تغییر نمی‌کند و نیاز به Issue/تأیید جداگانه دارد) متغیرها را از `${{ secrets.NAME }}` به `env` همان step بدهید:

```yaml
env:
  CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
  CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

5. Wrangler هنگام `wrangler deploy` این دو متغیر محیطی را می‌خواند و نیازی به `wrangler login` در CI نیست. `wrangler secret put TURNSTILE_SECRET` مقدار را به‌صورت Secret Worker ذخیره می‌کند.
6. GitHub مقدار Secretها را در لاگ ماسک می‌کند، اما کدها/اسکریپت‌ها نباید آن‌ها را echo کنند (اسکریپت preflight خودش توکن را چاپ نمی‌کند).
7. Secretهای Repository در forkها در دسترس نیستند. برای چرخش توکن: توکن قدیمی را در Cloudflare باطل کنید، Secret جدید را در GitHub جایگزین کنید، و Deploy بعدی را با preflight جدید بررسی کنید. هیچ Secret را در PR تست نکنید.

## ۹. مواردی که هنوز نیازمند تأیید صریح مالک هستند (انجام‌نشده)

1. ساخت حساب/پلن یا هر هزینه (شامل Workers Paid، R2، Turnstile، Advanced Certificate) و سقف هزینه.
2. ساخت R2 Bucket واقعی و Workerهای واقعی (`static-publisher-panel`، `static-publisher-content`) و هر Deploy زنده.
3. فعال‌سازی `workers.dev` subdomain حساب (اگر هنوز فعال نیست) و انتشار عمومی روی آن.
4. ساخت Widget واقعی Turnstile و تنظیم `TURNSTILE_SECRET`/`TURNSTILE_SITE_KEY`.
5. ایجاد یا ذخیره هر API Token در GitHub Actions Secrets یا محیط اپراتور (مالک باید خودش بسازد؛ ایجنت فقط راهنما داده است).
6. تغییر Nameserver یا هر رکورد DNS دامنه `chabooksaz.ir` (ArvanCloud → Cloudflare یا هر مقصد دیگر)، حذف/محدودکردن wildcard `*.chabooksaz.ir`، یا تغییر رکورد ریشه GitHub Pages.
7. اتصال Custom Domain / Route و صدور گواهی TLS برای `ai.chabooksaz.ir` یا `sites.chabooksaz.ir` و هر نام دیگر.
8. افزودن Workflow به `.github/workflows/**` برای اجرای preflight/Deploy در CI.
9. ایجاد قواعد Rate Limiting/WAF لبه روی Zone اختصاصی و بررسی Rulesetهای حسابداری/حساب.

## ۱۰. مراحل پیشنهادی پس از تأیید مالک

1. مالک توکن فقط‌خواندنی (توکن A) را می‌سازد و در محیط امن اجرا می‌کند: `node scripts/cloudflare-preflight.mjs`. اگر Account ID لازم بود، همان را تنظیم می‌کند. خروجی PASS/FAIL بدون توکن ثبت می‌شود.
2. مالک R2 Bucket و Widget Turnstile را در داشبورد می‌سازد (یا توکن B با مجوز Edit لازم را می‌دهد)، سپس Secretها را در GitHub Actions Secrets یا محیط امن می‌گذارد.
3. Deploy آزمایشی دو Worker روی `workers.dev` (با تأیید مالک) و اجرای تست‌های post-deploy در `DEPLOYMENT.md` (CSP sandbox، عدم سرو محتوا روی origin پنل، 409 برای slug تکراری، نبود Set-Cookie).
4. تصمیم جداگانه درباره انتقال Zone به Cloudflare و Custom Domainها با پشتیبان‌گیری Zone فعلی و TTL پایین؛ در صورت انجام، `Zone:Read` و `Workers Routes:Edit` محدود به همان Zone و بازبینی زنده DNS/TLS/Host routing.

---

## افزوده تاریخ‌دار ۲۰۲۶-۱۲-۲۲ — معماری جدید (تصمیم مالک)

بخش‌های تاریخی این سند نتیجه پیش‌بررسی دوران **R2** را حفظ می‌کنند. در معماری جدید R2 استفاده نمی‌شود و بررسی/مجوز R2 از اسکریپت و تست‌های `scripts/cloudflare-preflight.mjs` حذف شده است؛ پیش‌بررسی اکنون فقط به توکن فعال و `Workers Scripts:Read` وابسته است. ذخیره‌سازی روی **Supabase Storage** در پروژه موجود `market-agent-gateway` و Bucket خصوصی `chatgpt-static-publisher-sites` انجام می‌شود و `SUPABASE_SERVICE_ROLE_KEY` فقط در Secret محیط امن Worker قرار می‌گیرد. پیش‌بررسی واقعی Cloudflare و Supabase در این مرحله انجام نشده و وضعیت `blocked` است؛ جزئیات در `SUPABASE-STORAGE.md`.
