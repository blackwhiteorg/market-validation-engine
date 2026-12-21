# وضعیت اجرایی سایت‌ساز

آخرین به‌روزرسانی: 2026-12-21 (#916؛ همگام‌سازی سند بک‌لاگ و وضعیت پیاده‌سازی با وضعیت واقعی Issueها و probeهای زنده؛ GitHub Issues مرجع نهایی وضعیت است)

## وضعیت کلان واقعی

| حوزه | وضعیت | شاهد / محدودیت |
|---|---|---|
| طراحی محصول و مرزبندی | تکمیل‌شده | طرح جامع در `docs/website-builder-plan.md`؛ فازهای ممیزی و قراردادها در Issueهای بسته‌شده |
| مسیر توسعه کد BUILDER | خودادغام پس از تست | `.github/agent-apply-allowlist.json` مسیر `website-builder/**` را در `auto` قرار داده است؛ تغییرات فقط پس از اعتبارسنجی فایل‌ها و تست‌ها خودکار Merge می‌شوند. مسیرهای Gateway، Migration، Skill و Workflow همچنان محافظت‌شده‌اند. |
| UI Prototype | موجود؛ چند بخش بازطراحی شده | پنج صفحه ایستا در `docs/website-builder-ui/`; Prototypeهای ایستا موجودند؛ وضعیت هر بهبود بصری فقط بر اساس Issue مربوط بررسی شود |
| API اولیه | ادغام‌شده؛ هنوز ناقص | PR #320 در 2026-12-16 ساعت 09:42 UTC در `main` ادغام شد؛ این فقط برش اولیه API است و به معنی تکمیل کل API یا اتصال Production نیست. |
| وضعیت PR #320 | ادغام‌شده | تغییرات اولیه API در `main` موجود است؛ `src/store.mjs` پیاده‌سازی حافظه‌ای برای تست/دمو است و مسیر D1 در Worker از `src/d1-hybrid-store.mjs` استفاده می‌کند. |
| ذخیره‌سازی پایدار سایت‌ها | کد D1 موجود؛ استقرار واقعی انجام‌نشده | Issue #340 بسته شده (`status:done`)؛ adapterهای `website-builder/src/d1-store.mjs`، `d1-hybrid-store.mjs` و `d1-release-store.mjs` و Migrationهای `website-builder/migrations/` در `main` هستند و تست‌های `d1-store.test.mjs`، `d1-release-pipeline.test.mjs` و `worker-d1-serving.test.mjs` پاس می‌شوند. دیتابیس D1 واقعی در Cloudflare ساخته/متصل نشده است. |
| Auth و ownership واقعی | کد adapter موجود؛ پذیرش واقعی تأییدنشده | Issue #413 بسته شده با `status:unverified`؛ `website-builder/src/auth-http-adapter.mjs` و تست‌های آن موجودند، اما اتصال Worker اجرایی و آزمون چندمستاجری واقعی تأیید نشده است. |
| Renderer و سه قالب | کد هر سه archetype موجود؛ پذیرش زنده انجام‌نشده | Issue #348 بسته شده (`status:done`)؛ `website-builder/renderer/templates.py` هر سه archetype شرکتی، کاتالوگ و فروشگاه را پشتیبانی می‌کند و تست `renderer-multi-site-acceptance.test.mjs` پاس می‌شود؛ پذیرش روی محیط مستقر انجام نشده است. |
| پنل واقعی متصل به API | کد پنل روی GitHub Pages منتشرشده؛ اتصال زنده به API فقط تا حد سلامت/احراز هویت تأییدشده | پنل زنده در 2026-12-21 کد 200 داد؛ `health` تابع برابر 200 است و مسیرهای محافظت‌شده بدون توکن 401 می‌دهند؛ `deploy-config.js` فقط کلید anon عمومی دارد. نسخه مستقر Edge و پذیرش زنده با حساب کاربری هنوز نامشهود است. |
| Gateway/Skill bridge | مسیر «درخواست پنل ← Issue» تأیید شد؛ endpointهای ایجنت‌محور پیاده‌سازی و مستقر شدند؛ اجرای کامل با Capability واقعی تأییدنشده | Issue #887 در 2026-12-21T05:39:26Z از پل درخواست پنل با `MVE_SITE_REF` و `MVE_TASK_KEY` ساخته شد. پیاده‌سازی #902 مسیرهای `/agent/sites/{site_ref}/tasks/{task_key}/{request|progress|content|preview}` و مسیر صدور Capability توسط owner/editor را به `website-builder-api` افزود و مستندات آن در #917 (بخش ۱۱ قرارداد API و بخش ۱۳ قرارداد ایجنت) ثبت شد. probe زنده 2026-12-21: `health=200`؛ Capability نامعتبر `401`؛ نبود `Idempotency-Key` `400`؛ `ttl_seconds:0` `400`؛ `pages:[]` `422`؛ صدور Capability بدون نشست `401`. اجرای زندهٔ کامل با Capability معتبر نیازمند صدور توسط owner/editor است و تأییدنشده است. پوشهٔ `sites/site_286afb522a538f9c` در `main` وجود ندارد. |
| Preview، approval، publish و rollback | کد سرویس‌ها و تست آفلاین موجود؛ اجرای واقعی تأییدنشده | سرویس‌های `release-service.mjs`، `publish-service.mjs` و `rollback-service.mjs` و تست‌های آفلاین مانند `d1-release-pipeline.test.mjs` پاس می‌شوند؛ تست واقعی release روی محیط مستقر انجام نشده است. |
| Export، backup و restore | کد و تست آفلاین موجود؛ بازیابی واقعی تأییدنشده | اسکریپت‌های `website-builder/export/` و `website-builder/backup/` و تست‌های `test_site_export.py`، `test_backup*.py` موجودند؛ اجرای round-trip و restore روی داده واقعی انجام نشده است. |
| E2E و pilot واقعی | انجام‌نشده | نیازمند تکمیل فازها و رضایت داوطلب |
| Worker اجرایی و پیکربندی Deploy | کد Worker موجود؛ Deploy انجام‌نشده | `website-builder/src/worker.mjs` و `website-builder/wrangler.toml.example` در `main` موجودند و تست `worker-entrypoint.test.mjs` پاس می‌شود؛ `wrangler.toml` واقعی، D1 ساخته‌شده و Workflow استقرار وجود ندارند و API به runtime واقعی متصل نیست. |
| Cloudflare | فقط دسترسی خواندنی قبلی تأیید شده | Workers Scripts و D1 Metadata در preflight قبلی HTTP 200؛ این دسترسی مجوز ساخت منابع یا DNS نیست |
| هزینه و زیرساخت | بدون هزینه/منبع جدید | Worker، D1، Storage، DNS، سرویس پولی یا production deployment جدید در این عملیات ساخته/تغییر نشده است |

## بک‌لاگ اجرای کامل

GitHub Issues مرجع یگانه وضعیت و اجرای کار است. Supabase فقط Claim/lease/progress و درخواست‌های `no_task` را نگه می‌دارد. این سند نقشه راه است؛ وضعیت جاری همیشه از Issueهای زنده خوانده می‌شود.

### snapshot وضعیت واقعی صف — 2026-12-21 (#916)

- **Issueهای باز در snapshot 2026-12-21T09:40Z:** #378 (`OWNER ACTION`، `status:waiting`)، #373 (`[AGENT-TASK] [BUILDER]`، `status:waiting`)، #223 و #18 (برنامه)؛ تسک‌های تازه‌منتشرشدهٔ #916 (همین تسک) و #920 (رانبوک)؛ و #917 که پس از ارسال گزارش بسته شد. صف آماده پیش از این گزارش خالی بود.
- **۲۱ تسک فهرست‌شده در بخش «اجرای موازی» `docs/website-builder-backlog.md` همگی بسته‌اند:** ۱۸ مورد `status:done` (#339، #341، #343، #344، #346، #347، #350، #353، #354، #355، #356، #358، #360، #362، #366، #368، #374، #375) و ۳ مورد `status:unverified` (#342، #352، #369). آن فهرست به‌عنوان snapshot تاریخی با تاریخ‌گذاری مشخص شده است.
- **Issueهای اخیراً بسته با `status:unverified` (نتیجهٔ مستقل تأییدنشده):** #342، #349، #351، #352، #357، #369، #875، #885، #887، #896، #905، #910. این وضعیت به معنی موفقیت نیست و مسیر ادامهٔ آن‌ها باید از Issueهای مرتبط خوانده شود.
- **شواهد زندهٔ 2026-12-21 (بدون Capability واقعی):** `GET /health` → `200`؛ Capability نامعتبر کوتاه یا 64-hex جعلی روی `request`/`progress` → `401 invalid capability token`؛ نبود `Idempotency-Key` → `400`؛ `ttl_seconds:0` → `400`؛ `pages:[]` → `422`؛ مسیر/`site_ref` نامعتبر → `404`؛ `POST /sites/{id}/tasks/{id}/capability` بدون نشست → `401 authentication required`.
- **پوشه‌های `sites/` در `main`:** فقط `demo-catalog`، `demo-corporate` و `demo-shop`؛ `sites/site_286afb522a538f9c` وجود ندارد. `publish-sites.yml` در زمان مشاهده 0 اجرا داشت.
- **مسیر بعدی:** مالک/ویرایشگر باید با نشست خود Capability کوتاه‌عمر را برای تسک متصل به Issue صادر کند و اسکریپت `tests/website-builder-live-smoke.mjs` را با متغیرهای `WBS_AGENT_CAPABILITY`، `WBS_AGENT_SITE_REF` و `WBS_AGENT_TASK_KEY` اجرا کند؛ رانبوک این گام در تسک #920 دنبال می‌شود.

### اصلاح گردش صف — 2026-12-17

- `no_task` یعنی در همان لحظه Issue آماده‌ای برای Claim وجود ندارد، نه پایان پروژه؛ Gateway بلیت کوتاه‌عمر `no_task_request` می‌دهد و ایجنت بک‌لاگ/نقشه‌راه را بررسی و با `submit_no_task` حداکثر دو شکاف واقعی را ثبت می‌کند (آرایهٔ خالی هم مجاز است). اگر Gateway قدیمی هنوز بلیت ندهد، Skill بدون خطا متوقف می‌شود.
- Gateway دیگر برچسب `status:claimed` را فیلتر نمی‌کند؛ دیتابیس با Lease از Claim فعال محافظت می‌کند و Claimهای منقضی را بازمی‌گیرد. `status:in-progress` تازه محافظت می‌شود و پس از ۳۰ دقیقه بدون به‌روزرسانی به RPC می‌رسد.
- Migration `20261217120000_stale_delivering_claim_self_heal` ردیف‌های `delivering` با Lease منقضی را هم `expired` می‌کند تا ایندکس یکتای ایجنت برای همیشه قفل نشود.
- Cron ده‌دقیقه‌ای صف، برچسب‌های `status:in-progress` قدیمی‌تر از ۳۰ دقیقه و `status:claimed` قدیمی‌تر از ۲۰۰ دقیقه را به `status:ready` برمی‌گرداند.
- پیش‌نیاز ناموجود یا بسته‌شدهٔ ناتمام (`unverified`/`cancelled`) هنگام انتشار و آزادسازی waiting نادیده گرفته می‌شود تا یک `depends_on` خراب کل گزارش یا صف را قفل نکند.
- تسک جدید بدون پیش‌نیاز با `status:ready`، و تسک دارای پیش‌نیاز حل‌نشده با `status:waiting` ثبت می‌شود. هنگام بسته‌شدن آخرین پیش‌نیاز با `status:done`، برچسب `waiting` حذف و `ready` اضافه می‌شود.
- ناشر وابستگی‌ها بعد از اتمام Apply نیز اجرا می‌شود؛ Workflow صف علاوه بر Cron ده‌دقیقه‌ای، با بسته‌شدن یا بازشدن Issue هم اجرا می‌شود تا آزادسازی پیش‌نیازها به Cron تنها وابسته نباشد.
- تابع Claim اکنون ردیف `submitted` را فقط وقتی GitHub همان Issue را دوباره به‌عنوان کار باز و قابل Claim معرفی کند، قابل استفاده مجدد می‌کند؛ Claim و delivering فعال تا پایان Lease محافظت می‌شوند. Migration: `20261217074849_submitted_claim_reclaim`.
- ناشر گزارش و بازیاب Apply همهٔ برچسب‌های `status:*` قبلی را پیش از ثبت وضعیت جدید حذف می‌کنند؛ ناشر وابستگی نیز هنگام تبدیل waiting به ready وضعیت‌های متناقض را پاک می‌کند.
- ادغام گزارش با خطای موقت 405 ناشی از تغییر هم‌زمان شاخهٔ main حداکثر سه بار با دریافت مجدد وضعیت PR تلاش می‌شود. هیچ Gateway، Skill یا Runtime دوم اضافه نمی‌شود.

### اجرای موازی — اصلاح 2026-12-16

در snapshot زندهٔ پیش از این اصلاح (2026-12-16)، ۵۲ Issue باز از نوع `[AGENT-TASK]` وجود داشت: ۴۸ مورد `status:waiting`، سه مورد `status:ready` و یک تسک ممیزی بدون برچسب. چهار مورد #340، #348، #359 و #367 با وجود بسته‌شدن پیش‌نیازها در waiting مانده بودند؛ این چهار Issue در این اصلاح آزاد می‌شوند. تعدادهای جاری را از GitHub بخوانید، چون با Claim و Merge ایجنت‌ها تغییر می‌کنند.

این تسک‌ها بر اساس قراردادهای طراحی قبلی مستقل شده‌اند و نباید منتظر ادغام کد مسیر دیگر بمانند. هر تسک باید مرز فایل/ماژول خودش را نگه دارد و در صورت نبود backend از interface، adapter یا mock مطابق قرارداد استفاده کند.

تسک‌های پذیرش و یکپارچه‌سازی که هنوز پیش‌نیاز دارند در صف waiting می‌مانند: #345، #351، #357، #361 و #370 تا #373. در زنجیره‌های فنی، #347 ← #348/#349، #358 ← #359 و #366 ← #367 اکنون پیش‌نیازشان تکمیل شده و تسک‌های بعدی آماده اجرا هستند. #340 پس از تکمیل تصمیم نهایی بستر (#339) و مدل داده/API قبلی آزاد شده است.

طراحی‌های بسته‌شده #227 و #230 تا #243 و قراردادهای #231 تا #237 دوباره blocker نیستند. #244 و PR #320 برش اولیه API را تحویل داده‌اند؛ آن را با اتصال پایدار D1، Worker اجرایی یا تکمیل همه endpointها اشتباه نگیرید.


### 1. تصمیم نهایی بستر و اقتصاد
- [#339 — ارزیابی نهایی میزبان، دیتابیس و سقف هزینه](https://github.com/blackwhiteorg/market-validation-engine/issues/339) — آماده Claim؛ هم‌زمان با سایر مسیرها.

### 2. تکمیل API، داده و امنیت
- [#244 — API و داده پایه](https://github.com/blackwhiteorg/market-validation-engine/issues/244) — برش اولیه در PR #320 ادغام شده؛ ادامه تکمیل در Issueهای پیاده‌سازی مستقل
- [#340 — ذخیره‌سازی پایدار و schema](https://github.com/blackwhiteorg/market-validation-engine/issues/340) — آماده Claim
- [#341 — احراز هویت، نشست و نقش‌های اعضا](https://github.com/blackwhiteorg/market-validation-engine/issues/341)
- [#342 — API مدیریت سایت، صفحه و تنظیمات](https://github.com/blackwhiteorg/market-validation-engine/issues/342)
- [#343 — درخواست مشتری و تاریخچه تسک](https://github.com/blackwhiteorg/market-validation-engine/issues/343)
- [#344 — API امن رسانه و فایل](https://github.com/blackwhiteorg/market-validation-engine/issues/344)
- [#345 — آزمون API و جداسازی چندمستاجری](https://github.com/blackwhiteorg/market-validation-engine/issues/345)

### 3. موتور Renderer و سه نوع سایت MVP
- [#346 — resolver میزبان/مسیر](https://github.com/blackwhiteorg/market-validation-engine/issues/346)
- [#347 — schema محتوا و registry قالب/اجزا](https://github.com/blackwhiteorg/market-validation-engine/issues/347)
- [#348 — قالب تولیدی شرکتی و کاتالوگ](https://github.com/blackwhiteorg/market-validation-engine/issues/348)
- [#349 — فروشگاه ساده](https://github.com/blackwhiteorg/market-validation-engine/issues/349)
- [#350 — رسانه، SEO، cache و صفحات خطا](https://github.com/blackwhiteorg/market-validation-engine/issues/350)
- [#351 — آزمون نهایی Renderer و جداسازی سایت‌ها](https://github.com/blackwhiteorg/market-validation-engine/issues/351)
- [#247 — دروازه یکپارچه‌سازی و پذیرش Renderer](https://github.com/blackwhiteorg/market-validation-engine/issues/247)

### 4. پنل واقعی مشتری
- [#352 — Landing، ورود و onboarding متصل به API](https://github.com/blackwhiteorg/market-validation-engine/issues/352)
- [#353 — داشبورد و فهرست سایت‌ها](https://github.com/blackwhiteorg/market-validation-engine/issues/353)
- [#354 — فرایند ساخت سایت و انتخاب قالب](https://github.com/blackwhiteorg/market-validation-engine/issues/354)
- [#355 — مرکز درخواست و تاریخچه اجرا](https://github.com/blackwhiteorg/market-validation-engine/issues/355)
- [#356 — فضای سایت و پیش‌نمایش/نسخه‌ها](https://github.com/blackwhiteorg/market-validation-engine/issues/356)
- [#357 — تست responsive و دسترس‌پذیری](https://github.com/blackwhiteorg/market-validation-engine/issues/357)
- [#248 — دروازه یکپارچه‌سازی و پذیرش پنل](https://github.com/blackwhiteorg/market-validation-engine/issues/248)

### 5. اتصال به ایجنت‌های مشترک MARKET/BUILDER
- [#358 — آداپتور خصوصی درخواست مشتری به Task](https://github.com/blackwhiteorg/market-validation-engine/issues/358)
- [#359 — اتصال به همان Gateway و Skill مشترک](https://github.com/blackwhiteorg/market-validation-engine/issues/359)
- [#360 — جلوگیری اتمیک از تسک تکراری در submit هم‌زمان](https://github.com/blackwhiteorg/market-validation-engine/issues/360)
- [#361 — تست Claim، Submit، پیشرفت و رگرسیون MARKET](https://github.com/blackwhiteorg/market-validation-engine/issues/361)
- [#249 — دروازه یکپارچه‌سازی Agent bridge](https://github.com/blackwhiteorg/market-validation-engine/issues/249)

### 6. Preview، انتشار و Rollback
- [#362 — snapshot نسخه و build مستقل](https://github.com/blackwhiteorg/market-validation-engine/issues/362)
- [#363 — Preview خصوصی و دسترسی موقت](https://github.com/blackwhiteorg/market-validation-engine/issues/363)
- [#364 — تأیید مشتری و انتشار اتمیک](https://github.com/blackwhiteorg/market-validation-engine/issues/364)
- [#365 — Rollback، audit و تست شکست](https://github.com/blackwhiteorg/market-validation-engine/issues/365)
- [#250 — دروازه پذیرش Release pipeline](https://github.com/blackwhiteorg/market-validation-engine/issues/250)

### 7. خروجی، انتقال، پشتیبان‌گیری و پایش
- [#366 — Export manifest و بسته قابل انتقال](https://github.com/blackwhiteorg/market-validation-engine/issues/366)
- [#367 — Import امن و آزمون round-trip](https://github.com/blackwhiteorg/market-validation-engine/issues/367)
- [#368 — Backup، retention و Restore](https://github.com/blackwhiteorg/market-validation-engine/issues/368)
- [#369 — Monitoring و لاگ امن](https://github.com/blackwhiteorg/market-validation-engine/issues/369)
- [#251 — دروازه پذیرش Export و Operations](https://github.com/blackwhiteorg/market-validation-engine/issues/251)

### 8. راستی‌آزمایی MVP و پایلوت
- [#370 — آزمون سرتاسری ساخت تا انتشار](https://github.com/blackwhiteorg/market-validation-engine/issues/370)
- [#371 — آزمون امنیت و جداسازی دو مشتری](https://github.com/blackwhiteorg/market-validation-engine/issues/371)
- [#372 — آزمون مرورگر، موبایل/دسکتاپ و بازیابی](https://github.com/blackwhiteorg/market-validation-engine/issues/372)
- [#378 — اقدام مالک: تأیید داوطلبان پایلوت](https://github.com/blackwhiteorg/market-validation-engine/issues/378)
- [#373 — اجرای پایلوت رضایت‌محور](https://github.com/blackwhiteorg/market-validation-engine/issues/373)
- [#252 — دروازه نهایی Go/No-Go MVP](https://github.com/blackwhiteorg/market-validation-engine/issues/252)

### 9. آمادگی تجاری و Production
- [#374 — سنجش مصرف و اعمال سقف پلن](https://github.com/blackwhiteorg/market-validation-engine/issues/374)
- [#375 — ممیزی read-only دامنه، TLS و مسیریابی](https://github.com/blackwhiteorg/market-validation-engine/issues/375)
- [#376 — ممیزی امنیت، حریم خصوصی و آمادگی عملیاتی](https://github.com/blackwhiteorg/market-validation-engine/issues/376)
- [#379 — اقدام مالک: مجوز میزبان، DNS، سقف هزینه و انتشار](https://github.com/blackwhiteorg/market-validation-engine/issues/379)
- [#377 — اتصال میزبان و Smoke Test فقط پس از مجوز](https://github.com/blackwhiteorg/market-validation-engine/issues/377)
- [#253 — دروازه نهایی آمادگی تولید و تحویل تجاری](https://github.com/blackwhiteorg/market-validation-engine/issues/253)

## منطق صف و جلوگیری از تکرار

- GitHub Issues تنها منبع حقیقت برای backlog اجرایی است؛ Supabase فقط Claim/lease/progress مربوط به Gateway را نگه می‌دارد و نسخه دوم backlog نیست.
- تسک‌های دارای پیش‌نیاز حل‌نشده با `status:waiting` باقی می‌مانند؛ publisher پس از بسته‌شدن پیش‌نیاز با `status:done` آن‌ها را آزاد می‌کند.
- Task key یکتا با marker `MVE_TASK_KEY` هویت پایدار تسک است. تسک جدید باید خروجی مستقل داشته باشد؛ عنوان متفاوت به‌تنهایی مجوز تکرار نیست.
- ایجنت‌ها در حالت `no_task` بک‌لاگ و نقشه‌راه را بررسی می‌کنند و با `submit_no_task` حداکثر دو تسک واقعاً مفقود را پیشنهاد می‌دهند؛ آرایهٔ خالی نیز برای جلوگیری از کار تکراری مجاز است. این یعنی «الان کار آماده نیست»، نه «کل پروژه تمام شده».
- follow-up پس از اجرای یک تسک از مسیر `AGENT_TASKS` و پس از `no_task` از مسیر `submit_no_task` منتشر می‌شود؛ هر دو به همان ناشر مشترک و GitHub Issues ختم می‌شوند.
- #360 اصلاح idempotency ناشر را پوشش می‌دهد؛ PR #221 برای race هم‌زمان Claim و انقضای lease جداست و تا اعمال migration و آزمون هم‌زمانی واقعی، حل‌شده تلقی نمی‌شود.
- تسک‌های MARKET و BUILDER در همان repo و Gateway باقی می‌مانند، ولی عنوان/Objective آن‌ها نوع پروژه را مشخص می‌کند.

## تعریف تکمیل کامل سایت‌ساز

تا زمانی که همه موارد زیر با evidence پاس نشده‌اند، سایت‌ساز «کامل» یا «آماده فروش» نیست:
1. API و ذخیره‌سازی پایدار، احراز هویت و کنترل نقش/مالکیت.
2. تست منفی cross-tenant برای تمام داده‌ها، فایل‌ها، درخواست‌ها، preview، export و cache.
3. یک Renderer مشترک با سه archetype تولیدی: شرکتی، کاتالوگ و فروشگاه ساده.
4. پنل فارسی واقعی، ثبت‌نام، ایجاد سایت، ثبت درخواست و پیگیری.
5. چرخه واقعی BUILDER از طریق Gateway/Skill مشترک، با حفظ مسیر MARKET و بدون نشت داده خصوصی.
6. نسخه‌بندی، preview خصوصی، approval، publish اتمیک و rollback.
7. Export/Import، backup/restore و پایش/لاگ امن.
8. E2E روی سه نوع سایت، تست مرورگر و بازیابی.
9. پایلوت واقعی فقط با داوطلبان دارای رضایت صریح.
10. کنترل مصرف/هزینه، بررسی دامنه/TLS و ممیزی امنیتی.
11. اتصال Production و انتشار فقط پس از Owner Approval، سقف هزینه و تأیید جداگانه.
12. گزارش نهایی GO فقط با evidence؛ موارد نامعلوم یا blocker باید NO-GO بمانند.

## تصمیم‌های ثابت و محدودیت‌ها

- یک مخزن، یک Gateway و یک Skill مشترک؛ MARKET و BUILDER دو نوع پروژه مستقل‌اند.
- مشتری GitHub، Supabase، Branch، PR و جزئیات فنی را نمی‌بیند.
- Runtime بیرونی ایجنت‌ها خارج از محصول است؛ Runtime جدید یا scheduler نساز.
- پرداخت آنلاین در MVP خارج از محدوده است مگر تصمیم و مجوز جداگانه.
- بودجه پیش‌فرض صفر؛ هیچ خرید یا منبع هزینه‌دار بدون تأیید.
- هیچ DNS، Worker، D1، Storage، Secret یا Deploy عمومی بدون تأیید صریح تغییر نکند.


## فاز پس از MVP: تجاری‌سازی SaaS

محدوده تجاری کامل پس از gate #253 در Issues #381 تا #388 تفکیک شده و سه اقدام مالک #389 تا #391 دارد. این مرحله شامل مدیریت دامنه اختصاصی مشتری، ارزیابی قانونی/فنی پرداخت، پلن و اشتراک، درگاه و webhook، صورت‌حساب/لغو/بازپرداخت، چرخه حریم خصوصی و حذف داده، اعلان و پشتیبانی و gate نهایی عرضه تجاری است. هیچ‌یک از پرداخت production یا دامنه اختصاصی بدون Owner Approval و سقف هزینه روشن فعال نمی‌شود.

## شمار بک‌لاگ جدید

- ۴۷ تسک اجرایی افزایشی برای تکمیل MVP، Production و تجاری‌سازی.
- ۵ اقدام مالک جدید/مرتبط در این برنامه: #378، #379، #389، #390 و #391.
- GitHub Issues مرجع یگانه وضعیت است؛ برای تعداد و وضعیت فعلی، خود Issues را بررسی کنید.

## وضعیت زنده تأییدشده — 2026-12-21 (ممیزی #886)

- `main` مبنای بررسی: commit `9ea1b7b4`؛ `node --test tests/*.test.mjs` برابر 183/183 pass و `python3 -m unittest discover -s tests` برابر 243 OK (اجرای محلی 2026-12-21).
- پنل منتشرشده روی GitHub Pages (از اجرای `publish-panel.yml` روی commit `e119c7c` شامل #881) زنده و کد 200 است؛ پنل `deploy-config.js` فقط `supabaseUrl`، کلید anon عمومی و `websiteBuilderApiBase` دارد و Secret در آن نیست.
- تنظیمات زنده Auth در 2026-12-21: `external.email=true`، `external.phone=false`، `disable_signup=false`، `mailer_autoconfirm=true`، `phone_autoconfirm=false`. بنابراین ثبت‌نام ایمیل اکنون نشست فوری می‌دهد، اما پنل هنوز «ایمیل یا شماره موبایل» را پیشنهاد می‌دهد و مسیر موبایل با `external.phone=false` شکست می‌خورد؛ پیگیری در Issue #884.
- `website-builder-api` زنده `GET /health` کد 200 و مسیرهای محافظت‌شده بدون توکن 401 دادند. فعال‌بودن پل درخواست پنل با Issue #887 (ساخته‌شده در 2026-12-21T05:39:26Z با `MVE_SITE_REF: site_286afb522a538f9c`) تأیید شد؛ اما هیچ endpoint ایجنت‌محوری برای تحویل Capability، خواندن متن درخواست، ثبت progress یا ساخت preview در Edge API وجود ندارد و پوشه `sites/site_286afb522a538f9c/` در `main` نیست.
- `publish-sites.yml` همچنان 0 اجرا دارد؛ شاخه `gh-pages` (۸۳ فایل) هیچ مسیر `sites/` ندارد و نشانی‌های `sites/demo-corporate/` و `sites/demo-shop/` کد 404 می‌دهند. این مانع بیرونی (اجرای دستی Workflow توسط مالک) از #872/#880 باز است.
- هیچ Secret، Migration، Workflow یا تنظیمات Supabase در این به‌روزرسانی تغییر نکرد؛ این سند فقط وضعیت قابل مشاهده را ثبت می‌کند.

## ثبت عملیاتی زنده — 2026-12-16، پس از اصلاح Gateway

- Migration مربوط به رفع تداخل Claim (`claim_uid_collision_guard`) روی Supabase پروژه `hypvkvewzzbwnqoqokdx` اعمال و در migration history ثبت شد؛ RPC زنده اکنون شاخه `unique_violation` را دارد و هیچ Claim منقضی با وضعیت `claimed` باقی نمانده است.
- Edge Function مشترک `agent-gateway` از کد شاخه `main` به نسخه ۱۳ Deploy شد؛ وضعیت Supabase برابر `ACTIVE` است. این Deploy، Runtime یا Gateway دوم ایجاد نکرد.
- تست‌های عملیاتی Claim/Submit/No-task عمداً به ایجنت‌ها واگذار شده‌اند؛ این گزارش فقط migration history، تعریف RPC و نسخه/وضعیت Edge Function را راستی‌آزمایی می‌کند.
- PR #525 فقط گزارش اجرای Issue #250 و Patch پیشنهادی در بلوک `AGENT_APPLY` را دارد؛ هنوز Merge یا اعمال Patch در `main` اثبات نشده است. بنابراین Issue #250 تا اعمال Patch و راستی‌آزمایی مستقل بسته نمی‌شود.
- هم‌پوشانی برچسب‌های صف اصلاح شد: Issueهای #416 و #349 فقط `status:in-progress` دارند و از `status:ready` خارج شدند. #250 نیز برای جلوگیری از Claim تکراری به `status:in-progress` منتقل شد.
- snapshot زنده در این بررسی: ۲۹ Issue با `status:waiting`؛ ۲ Issue با `status:in-progress` در پاسخ جست‌وجوی GitHub (#416 و #349؛ تغییر #250 ممکن است تا به‌روزرسانی index در جست‌وجو منعکس شود)؛ ۱ PR باز (#525). جست‌وجوی `ready` به‌علت تأخیر index، Issue #250 را با وجود برچسب فعلی `in-progress` نیز برگرداند؛ برچسب واقعی Issue مرجع است.
- Owner Actionهای #378، #379، #389، #390 و #391 همچنان blocker تصمیم انسانی هستند؛ مجوز کلی اجرای فنی، جایگزین انتخاب کشور/ارز/قرارداد پرداخت، رضایت داوطلب پایلوت یا سقف هزینه/میزبانی نمی‌شود.

- وضعیت چهار تسک آزادشده قدیمی دوباره بررسی شد: #340، #348 و #359 اکنون بسته و `status:done` هستند؛ #367 هنوز باز و `status:ready` است. متن تاریخی بخش اجرای موازی را به‌عنوان snapshot قدیمی بخوانید، نه وضعیت امروز.

## پیگیری شکست Apply ایجنت‌ها — 2026-12-16

- بررسی GitHub Actions نشان داد ایجنت‌ها برای #250، #349 و #416 واقعاً گزارش و Patch تولید کرده‌اند؛ مسئله «تسک گفته نشده» نیست.
- #349: Job اعمال Patch با `corrupt patch at <stdin>:336` شکست خورد؛ Patch ساختاری خراب بود.
- #416: Job اعمال Patch با `patch does not apply` روی `website-builder/src/api.mjs` شکست خورد؛ Patch نسبت به main قدیمی/ناسازگار بود.
- #250: Job انتشار گزارش در Merge کردن PR #525 با HTTP 405 (`Base branch was modified`) شکست خورد؛ Job اعمال Patch اصلاً اجرا نشد.
- برای جلوگیری از Done کاذب، #250، #349 و #416 به `status:ready` بازگردانده شدند و روی هر Issue علت دقیق شکست و الزام تولید Patch تازه از آخرین main ثبت شد. PR گزارش قدیمی #525 بسته شد و به‌عنوان کد ادغام‌شده محسوب نمی‌شود.
- دو Issue دیگر (#531 و #546) که هم‌زمان `status:ready` و `status:in-progress` داشتند، به‌صورت انحصاری `status:in-progress` شدند تا Claim تکراری ممکن نباشد.
- نتیجه عملیاتی: ایجنت‌ها کار را دریافت کرده و تلاش کرده‌اند؛ گلوگاه فعلی کیفیت Patch و استحکام مسیر publish/apply است. تغییر اسکریپت‌های محافظت‌شده publisher/apply خارج از allowlist خودکار است و باید از مسیر نگهداری مستقل انجام شود.

## Worker entrypoint — 2026-12-16 (offline only)

- `src/worker.mjs` نقطه ورود Worker (`fetch`) و کارخانه `createWorker` را اضافه می‌کند و `/health`، `/api/v1/*`، `/s/<slug>/...` و `/p/<token>/...` را با ترکیب `createApp`، `createHostResolver`، `createPreviewAccessService` و `handleRender` dispatch می‌کند.
- اتصال D1 از `env.DB` با `createD1Store` و R2 اختیاری `env.MEDIA` فقط در صورت وجود binding است؛ نبود binding/آداپتور یا خطای داخلی پاسخ امن 503/500 بدون stack، env یا توکن می‌دهد.
- `wrangler.toml.example` فقط نمونه غیراسرارآمیز با placeholder است؛ هیچ deploy، route، DNS، Custom Domain، Secret یا منبع Cloudflare ساخته/فعال نشده است.
- تست آفلاین `tests/worker-entrypoint.test.mjs` موفق است؛ اتصال واقعی D1 برای release/routing/preview تا تکمیل آداپتورهای مربوط (#574 و تسک‌های وابسته) هنوز در runtime واقعی اثبات نشده و Worker برای این بخش‌ها fail-closed است.
