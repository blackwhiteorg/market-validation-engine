# پیش‌بررسی فقط‌خواندنی DNS، TLS و مسیریابی میزبان دامنه‌های سایت‌ساز

**نوع سند:** خروجی BUILDER — Issue #375 — تسک `builder-production-domain-host-preflight`  
**زمان بررسی زنده:** 2026-12-16 حدود 05:44–05:54 UTC  
**وضعیت:** فقط‌خواندنی؛ هیچ DNS، حساب، سرویس، Secret، Deploy یا هزینه‌ای تغییر نکرد.  
**دامنه‌ها:** `ai.chabooksaz.ir` (پنل/لندینگ) و `sites.chabooksaz.ir` (میزبان مشترک سایت مشتریان)

## ۱. خلاصه اجرایی

DNS هر دو نام روی ArvanCloud قطعی است و هر دو به یک رکورد A مستقیم `46.249.107.224` با TTL 3600 اشاره می‌کنند. در Zone یک رکورد wildcard `*.chabooksaz.ir` نیز به همین IP دیده شد؛ بنابراین نام‌های ناموجود زیر این دامنه هم به همان مقصد می‌رسند.

از این Runtime و از نودهای عمومی چند کشور، اتصال TCP پورت‌های 80 و 443 هر دو نام و همین IP Timeout شد. در نتیجه **TLS زنده، ریدایرکت HTTP، هدرهای امنیتی و مسیریابی Host قابل تأیید نیستند**. در CT Logs یک گواهی wildcard از Let's Encrypt برای `*.chabooksaz.ir` دیده می‌شود، اما وجود گواهی در CT به معنی نصب یا سالم‌بودن آن روی سرویس زنده نیست.

میزبان پیشنهادی مستندات (Cloudflare Workers با D1/R2) با پیکربندی DNS فعلی **سازگار نیست**: Nameserverهای authoritative روی ArvanCloud هستند، مقصد A مستقیم و خارج از محدوده IPهای Cloudflare است، و wildcard فعلی با Custom Domain وایکرز سازگار نیست. تصمیم نهایی بستر هنوز در #339 باز است و هر تغییر DNS/میزبانی/هزینه به مجوز صریح مالک در #379 نیاز دارد.

## ۲. دامنه و روش

- بررسی authoritative با `dig` مستقیم از `b.ns.arvancdn.ir` و `v.ns.arvancdn.ir` و بررسی DNS عمومی با DoH کلادفلر.
- بررسی مقصد IP با RIPE RDAP و مقایسه با فهرست رسمی IPv4 کلادفلر.
- بررسی TCP/HTTP/HTTPS از Runtime با `curl`، `openssl s_client` و `/dev/tcp`؛ و بررسی مستقل از چند کشور با `check-host.net`.
- بررسی سابقه گواهی با API عمومی Cert Spotter (`crt.sh` در این نوبت پاسخ نداد).
- مرور اسناد مخزن و Issueهای #223، #226، #339، #374–#379 برای میزبان منتخب و دروازه‌های مجوز.
- همه درخواست‌ها GET/HEAD/خواندنی بودند؛ هیچ تغییری در DNS، حساب، سرویس، کد یا Secret انجام نشد.

## ۳. جدول جمع‌بندی

| موضوع | وضعیت | شاهد |
|---|---|---|
| Authoritative DNS و NS | **Confirmed** | پاسخ `aa` از `b.ns.arvancdn.ir` و `v.ns.arvancdn.ir`؛ NSها `b.ns.arvancdn.ir` و `v.ns.arvancdn.ir`؛ SOA با `hostmaster.arvancloud.ir` |
| رکورد A هر دو دامنه | **Confirmed** | هر دو: `3600 IN A 46.249.107.224`؛ پاسخ DoH کلادفلر و سه نود DNS خارجی یکسان |
| AAAA و CNAME هر دو نام | **Confirmed (خالی)** | پرس‌وجوی authoritative برای AAAA و CNAME پاسخی نداشت |
| رکورد Wildcard | **Confirmed** | `*.chabooksaz.ir. 3600 IN A 46.249.107.224`؛ نام‌های تصادفی مثل `random-not-real.sites.chabooksaz.ir` هم همین A را می‌گیرند |
| مقصد IP | **Confirmed (RDAP)** | شبکه `46.249.107.0/24` با نام `BitCommand` و کشور `DE`؛ ثبت‌کننده `Deployish Limited`؛ در ۱۵ محدوده IPv4 رسمی Cloudflare نیست |
| اتصال TCP 80/443 | **Blocked/Timeout** | Runtime: هر دو پورت و IP پس از ۶–۲۰ ثانیه Timeout؛ check-host: چند کشور در HTTP و TCP 443 و TCP 80 همگی `Connection timed out` |
| گواهی TLS نصب‌شده و SNI | **Unconfirmed** | به‌دلیل Timeout دست‌دهی TLS انجام نشد؛ `openssl s_client` خروجی نگرفت |
| ریدایرکت HTTP→HTTPS، HSTS، کد وضعیت و محتوا | **Unconfirmed** | هیچ پاسخ HTTP/HTTPS زنده‌ای دریافت نشد |
| مسیریابی host/shared/custom host و مقاومت Host header | **Unconfirmed** | سرویس از بیرون پاسخ نمی‌دهد؛ آزمون منفی Host header اجرا نشد |
| گواهی در CT Logs | **Confirmed (CT فقط)** | گواهی `*.chabooksaz.ir, chabooksaz.ir` از Let's Encrypt، معتبر 2026-11-17 تا 2027-02-15، `revoked=false` |
| CAA و DNSSEC | **Confirmed (خالی)** | CAA و DS پاسخی نداشت؛ DNSSEC امضا نشده است |

## ۴. DNS و مقصد واقعی

- Zone `chabooksaz.ir` روی ArvanCloud است. پاسخ authoritative برای هر دو نام دارای پرچم `aa` و TTL 3600 بود:
  - `ai.chabooksaz.ir. 3600 IN A 46.249.107.224`
  - `sites.chabooksaz.ir. 3600 IN A 46.249.107.224`
- رکورد A مستقیم است؛ CNAME و AAAA دیده نشد. ریشه `chabooksaz.ir` جداگانه به `185.199.108.153` (GitHub Pages) اشاره می‌کند و در بررسی زنده HTTP 200 از GitHub برگرداند.
- Wildcard `*.chabooksaz.ir` نیز به `46.249.107.224` اشاره می‌کند. این یعنی هر زیرنام دلخواه (از جمله زیرنام‌های چندسطحی مانند `foo.bar.sites.chabooksaz.ir`) به همین مقصد می‌رسد. این رفتار برای مسیریابی مبتنی بر Path لازم نیست و سطح حمله Host Routing را بزرگ‌تر می‌کند.
- RDAP برای `46.249.107.224`: شبکه `46.249.107.0/24`، نام `BitCommand`، کشور `DE`، ثبت‌کننده `Deployish Limited`. این IP در ۱۵ محدوده رسمی IPv4 کلادفلر نیست.
- CAA ثبت نشده و DNSSEC/DS فعال نیست. این موارد فعلاً مانع قطعی نیستند، اما برای سخت‌سازی پس از تصمیم مالک باید بررسی شوند.
- **تفکیک واقعیت از برداشت:** DNS فقط «وجود رکورد و مقصد» را ثابت می‌کند؛ مالکیت مقصد، سلامت سرور، نصب گواهی و نوع سرویس پشت IP از DNS اثبات نمی‌شود.

## ۵. TLS و اتصال زنده

- از Runtime، تست `/dev/tcp` برای پورت‌های 80 و 443 روی هر دو نام و روی IP مستقیم ناموفق بود؛ `curl` روی HTTP و HTTPS و `openssl s_client` همگی Timeout شدند.
- از نودهای عمومی `check-host.net` در کشورهای مختلف هم اتصال برقرار نشد:
  - HTTPS `ai.chabooksaz.ir`: سه نود (برزیل، ایران، بریتانیا) `Connection timed out` — گزارش `5ffe936dk4f`
  - HTTPS `sites.chabooksaz.ir`: سه نود (اتریش، اندونزی، قزاقستان) `Connection timed out` — گزارش `5ffe98b4k5f0`
  - TCP 443 روی `ai.chabooksaz.ir`: سه نود (فرانسه، ایران) `Connection timed out` — گزارش `5ffea2e3k90f`
  - TCP 80 روی `ai.chabooksaz.ir`: سه نود (برزیل، سنگاپور، ترکیه) `Connection timed out` — گزارش `5ffeabd1ka59`
- Cert Spotter یک گواهی wildcard از Let's Encrypt نشان می‌دهد: SANهای `*.chabooksaz.ir` و `chabooksaz.ir`، بازه 2026-11-17T04:49:03Z تا 2027-02-15T04:49:02Z، بدون Revocation. گواهی مجزا برای `ai` یا `sites` در فهرست برگشتی نبود؛ پوشش آن‌ها از طریق wildcard است.
- این شواهد «عدم پاسخ‌دهی از شبکه‌های عمومی متعدد» را ثبت می‌کند، نه الزاماً «خاموش‌بودن قطعی سرور». علت دقیق (خاموشی، فایروال، محدودیت منطقه‌ای یا اشتباه مقصد) بدون دسترسی مالک/پنل میزبان نامعلوم است.

## ۶. سازگاری با میزبان منتخب

- در اسناد مخزن، `docs/platform-cost-evaluation.md` برای MVP و پایلوت **Cloudflare Workers Paid** را انتخاب پیش‌فرض کرده و `docs/website-builder-auth-authorization.md` و قرارداد رسانه هم Workers+D1+R2 را مبنا گرفته‌اند. با این حال `docs/website-builder-plan.md` انتخاب نهایی را باز گذاشته و Issue #339 («تثبیت انتخاب نهایی میزبان، دیتابیس و سقف هزینه») هنوز باز است.
- مستندات رسمی Cloudflare می‌گوید Custom Domain و Route به **Zone فعال Cloudflare** نیاز دارند؛ Custom Domain رکورد DNS و گواهی را خودش می‌سازد و روی Zoneای که مالکش نیستید یا نامی که CNAME دارد کار نمی‌کند. Custom Domain از wildcard DNS پشتیبانی نمی‌کند.
- بنابراین با وضعیت فعلی:
  1. Nameserverها ArvanCloud هستند، نه Cloudflare؛ برای Custom Domain وایکرز باید Zone به Cloudflare منتقل شود (تغییر NS در رجیسترار، نیازمند مجوز مالک).
  2. رکوردهای A فعلی به `46.249.107.224` اشاره می‌کنند و در محدوده Cloudflare نیستند؛ Route وایکرز به رکورد proxied در Zone فعال نیاز دارد.
  3. wildcard فعلی `*.chabooksaz.ir` با Custom Domain وایکرز سازگار نیست. برای معماری Path-based فعلی فقط دو نام دقیق `ai.chabooksaz.ir` و `sites.chabooksaz.ir` کافی است؛ wildcard را نباید مبنای مسیریابی قرار داد.
  4. اگر بعداً هر سایت زیرنام اختصاصی بگیرد، به طراحی جدا (Route/Custom Domain مشخص یا Cloudflare for SaaS/dynamic dispatch) نیاز است؛ نه wildcard فعلی.
- اگر تیم مالک به‌جای Cloudflare، همین مقصد `46.249.107.224` یا میزبان دیگری را انتخاب کند، سازگاری آن فقط پس از پاسخ‌دادن پورت 443 و بررسی گواهی/مسیریابی زنده قابل تأیید است.

## ۷. مسیریابی Host و جلوگیری از Host header abuse

آزمون زنده ممکن نبود؛ بنابراین وضعیت امنیتی فعلی **Unconfirmed** است. حداقل الزامات برای پیاده‌سازی و آزمون پس از فعال‌شدن سرویس:

- Host مجاز فقط از فهرست دقیق و نرمال‌شده (`ai.chabooksaz.ir` برای پنل/API و `sites.chabooksaz.ir` برای سایت مشتریان) تعیین شود؛ نه از wildcard و نه از مقدار خام ورودی.
- هدرهای `Host`، `X-Forwarded-Host`، `Forwarded` و `X-Original-Host` مبنای انتخاب مستاجر یا ریدایرکت نشوند؛ فقط هدر Host معتبر پس از نرمال‌سازی (حروف کوچک، حذف port، حذف نقطه انتهایی، رد IDN/کاراکتر غیرمجاز) و با allowlist دقیق پذیرفته شود.
- Host ناشناس، Host با پسوند جعلی مانند `sites.chabooksaz.ir.evil.example`، Host تکراری یا مطلق باید با `404`/`421` رد شود و هرگز به پنل یا سایت مشتری پیش‌فرض نرود.
- در حالت Cloudflare، فقط Custom Domainهای دقیق به Worker متصل شوند و دامنه/Zone دیگری روی مسیر `*/*` بدون کنترل Host باز نشود. رکوردهای wildcard غیرلازم حذف یا محدود شوند.
- Origin اگر خارج از Cloudflare است باید دسترسی مستقیم به IP را با فایروال/Cloudflare IP allowlist یا Authenticated Origin Pulls ببندد تا Host header abuse و دورزدن لبه ممکن نباشد.
- HTTP باید به HTTPS ریدایرکت شود؛ HSTS، TLS 1.2/1.3 و تطابق SNI/SAN با هر دو نام بررسی و ثبت شود.

## ۸. موارد نیازمند مجوز مالک

همه موارد زیر **انجام نشده‌اند** و به تأیید صریح در #379 (و تصمیم بستر #339) نیاز دارند:

- تغییر Nameserver یا هر رکورد DNS در ArvanCloud/رجیسترار، حذف wildcard یا تغییر رکورد ریشه GitHub Pages.
- انتقال Zone به Cloudflare، ساخت Worker/Route/Custom Domain، صدور یا نصب گواهی TLS و هر Deploy عمومی.
- هر سرویس، پلن یا هزینه جدید (شامل Workers Paid) و تعیین سقف هزینه.
- تغییر Secret، دسترسی پنل ArvanCloud/Cloudflare یا فعال‌سازی دسترسی مدیریتی برای خواندن Zone.
- قبل از هر تغییر باید از Zone فعلی نسخه پشتیبان/خروجی گرفته شود و رکوردهای نامرتبط (از جمله ریشه و `www`) حفظ شوند.

## ۹. چک‌لیست عملیات پس از Approval

1. **ثبت مجوز و پشتیبان:** تأیید مکتوب #379 و #339؛ خروجی کامل Zone فعلی و پایین‌آوردن TTL رکوردهای A به ۳۰۰ ثانیه یا کمتر، حداقل یک TTL قبل از تغییر.
2. **آماده‌سازی تغییر:** اگر Cloudflare انتخاب شد، Zone کامل Cloudflare با همه رکوردها بسازید؛ رکوردهای `ai` و `sites` را برای Custom Domain/Route آماده کنید و wildcard را فقط با تصمیم صریح مالک حذف یا محدود کنید. اگر میزبان دیگری انتخاب شد، IP/مقصد و پورت‌های 80/443 را از پنل میزبان تأیید کنید.
3. **اعمال تغییر:** NS یا رکوردها را طبق تصمیم مالک تغییر دهید؛ Custom Domain/Route را فقط برای دو نام دقیق متصل کنید؛ صدور گواهی را تا فعال‌شدن کامل بررسی کنید.
4. **راستی‌آزمایی DNS:** از authoritative و چند Resolver عمومی، A/AAAA/CNAME/NS را طبق طرح تأیید کنید؛ wildcard ناخواسته نباید باقی بماند.
5. **راستی‌آزمایی TLS/HTTP:** `openssl s_client -servername ai.chabooksaz.ir` و `sites.chabooksaz.ir` زنجیره و SAN معتبر بدهند؛ HTTP باید 301/308 به HTTPS باشد؛ پاسخ صفحه/API باید 200/204/405 منطقی باشد؛ HSTS و TLS حداقل 1.2 بررسی شوند.
6. **آزمون منفی Host و مسیریابی:** درخواست به IP با `Host` معتبر، `Host` نامعتبر، `Host: evil.example`، `X-Forwarded-Host: evil.example`، Host تکراری و Host دیگر دامنه ارسال شود؛ پاسخ نامعتبر باید رد شود و سایت/پنل پیش‌فرض افشا نشود. دسترسی مستقیم به IP Origin باید بسته باشد.
7. **پایش و Rollback:** 24–48 ساعت لاگ DNS/TLS/4xx/5xx را پایش کنید. در خرابی، رکوردهای قبلی با TTL پایین بازگردانده شوند و دروازه‌های انتشار بسته بماند. هر تغییر باید تست و مسیر بازگشت مستند داشته باشد.

## ۱۰. پیگیری‌های وابسته به provider

- **Cloudflare Workers:** پس از #339 و #379، انتقال Zone به Cloudflare، ساخت رکورد proxied/Custom Domain برای دو نام دقیق، حذف یا مهار wildcard، بررسی Workers Paid/سقف هزینه و آزمون Host header.
- **میزبان فعلی `46.249.107.224` یا میزبان دیگر:** روشن‌کردن/بررسی پورت 443 و 80، تأیید گواهی نصب‌شده برای `ai` و `sites`، تأیید Host Routing صریح، فایروال Origin و حذف نیاز به wildcard.
- **مشترک:** ثبت CAA و DNSSEC فقط پس از تأیید مالک؛ فعلاً هیچ‌کدام فعال نیستند و هیچ تغییری انجام نشد.

## ۱۱. وضعیت معیارهای پذیرش

| معیار | وضعیت | شاهد |
|---|---|---|
| نتیجه با شواهد زنده ثبت شود | برآورده | پاسخ authoritative/DoH/RDAP/CT و گزارش‌های چندکشوری check-host با زمان UTC ثبت شد؛ محدودیت عدم پاسخ‌دهی صریح ثبت شد |
| هیچ رکورد یا تنظیم حساب تغییر نکند | برآورده | فقط `dig`، `curl`، `openssl` خواندنی و APIهای عمومی؛ هیچ تغییری اعمال نشد |
| هیچ سرویس یا هزینه‌ای ایجاد نشود | برآورده | هیچ حساب، Worker، Zone، گواهی یا سرویس جدیدی ساخته نشد |
| گزارش DNS/TLS و routing تحویل شود | برآورده | همین سند و گزارش ارسالی؛ بخش‌های TLS/routing زنده به‌صراحت Unconfirmed و علت آن ثبت شد |
| چک‌لیست عملیات پس از approval تحویل شود | برآورده | بخش ۹ و پیگیری‌های provider در بخش ۱۰ |

## ۱۲. شواهد و منابع مستقیم

- RIPE RDAP برای `46.249.107.224`: https://rdap.db.ripe.net/ip/46.249.107.224
- فهرست رسمی IPv4 کلادفلر: https://www.cloudflare.com/ips-v4
- گواهی‌های CT از Cert Spotter: `https://api.certspotter.com/v1/issuances?domain=chabooksaz.ir&include_subdomains=true&expand=dns_names&expand=issuer`
- مستندات Custom Domain وایکرز: https://developers.cloudflare.com/workers/configuration/routing/custom-domains/
- مستندات Route وایکرز: https://developers.cloudflare.com/workers/configuration/routing/routes/
- مستندات DNS و Zone کلادفلر: https://developers.cloudflare.com/dns/get-started/
- گزارش‌های زنده check-host: `5ffe936dk4f`، `5ffe98b4k5f0`، `5ffea2e3k90f`، `5ffea406k8f0`، `5ffeabd1ka59` (لینک‌ها در بخش ۵)
- اسناد مخزن: `docs/website-builder-plan.md`، `docs/platform-cost-evaluation.md`، `docs/website-builder-phase-0-audit.md`، `docs/website-builder-release-protocol.md`، `docs/website-builder-backlog.md`؛ Issueهای #223، #226، #339، #375، #379
