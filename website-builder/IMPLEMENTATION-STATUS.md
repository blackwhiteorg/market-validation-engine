# وضعیت اجرایی سایت‌ساز

آخرین به‌روزرسانی: 2026-12-16

## وضعیت کلان واقعی

| حوزه | وضعیت | شاهد / محدودیت |
|---|---|---|
| طراحی محصول و مرزبندی | تکمیل‌شده | طرح جامع در `docs/website-builder-plan.md`؛ فازهای ممیزی و قراردادها در Issueهای بسته‌شده |
| مسیر توسعه کد BUILDER | بازبینی‌محور | PR #296 مسیر `website-builder/**` را فقط در tier=review مجاز کرده؛ auto-apply نیست |
| UI Prototype | موجود؛ چند بخش بازطراحی شده | پنج صفحه ایستا در `docs/website-builder-ui/`; Prototypeهای ایستا موجودند؛ وضعیت هر بهبود بصری فقط بر اساس Issue مربوط بررسی شود |
| API اولیه | در بازبینی، ناقص | Issue #244 گزارش partial دارد؛ PR #320 باز و ادغام‌نشده است |
| وضعیت PR #320 | نیازمند بازبینی/CI | PR شامل API، Store حافظه‌ای و تست است؛ GitHub Actions run #49617113289 با conclusion=action_required و commit status=pending دیده شد؛ موفقیت CI تأیید نشده |
| ذخیره‌سازی پایدار | هنوز ساخته نشده/اثبات نشده | PR #320 فقط in-memory store دارد؛ D1 یا دیتابیس Production ایجاد نشده |
| Auth و ownership واقعی | در حال توسعه/تأییدنشده | کد اولیه در PR #320 هست؛ تا Merge، پیاده‌سازی پایدار و تست security تأیید نشود |
| Renderer و سه قالب | هنوز پیاده‌سازی و پذیرش نشده | تسک‌های جزئی و gate در صف ثبت شده‌اند |
| پنل واقعی متصل به API | هنوز پیاده‌سازی و پذیرش نشده | Prototype ایستا با پنل تولیدی متصل به API متفاوت است |
| Gateway/Skill bridge | قرارداد طراحی شده؛ چرخه واقعی BUILDER هنوز اثبات نشده | همان Gateway و Skill مشترک حفظ می‌شوند؛ هیچ Gateway/Skill دومی ساخته نشده |
| Preview، approval، publish و rollback | طراحی‌شده؛ پیاده‌سازی تأییدنشده | تست واقعی release هنوز لازم است |
| Export، backup و restore | قرارداد طراحی‌شده؛ اجرای واقعی تأییدنشده | تست round-trip و restore آزمایشگاهی لازم است |
| E2E و pilot واقعی | انجام‌نشده | نیازمند تکمیل فازها و رضایت داوطلب |
| دامنه و میزبانی Production | انجام‌نشده | `ai.chabooksaz.ir` و `sites.chabooksaz.ir` به سرویس سایت‌ساز متصل و TLS آن تأیید نشده‌اند |
| Cloudflare | فقط دسترسی خواندنی قبلی تأیید شده | Workers Scripts و D1 Metadata در preflight قبلی HTTP 200؛ این دسترسی مجوز ساخت منابع یا DNS نیست |
| هزینه و زیرساخت | بدون هزینه/منبع جدید | Worker، D1، Storage، DNS، سرویس پولی یا production deployment جدید در این عملیات ساخته/تغییر نشده است |

## بک‌لاگ اجرای کامل

GitHub Issues مرجع یگانه وضعیت و اجرای کار است. این سند فقط نقشه راه و راهنمای خواندن صف است؛ وضعیت تسک‌ها را از روی لینک‌های Issue و برچسب‌های واقعی بررسی کنید، نه از روی این فایل.

### اجرای موازی — اصلاح 2026-12-16

۲۱ تسک اجرایی از ۴۷ تسک اکنون آماده Claim هستند: #339، #341، #342، #343، #344، #346، #347، #350، #352، #353، #354، #355، #356، #358، #360، #362، #366، #368، #369، #374 و #375.

این تسک‌ها بر اساس قراردادهای طراحی قبلی مستقل شده‌اند و نباید منتظر ادغام کد مسیر دیگر بمانند. هر تسک باید مرز فایل/ماژول خودش را نگه دارد و در صورت نبود backend از interface، adapter یا mock مطابق قرارداد استفاده کند.

تسک‌های پذیرش و یکپارچه‌سازی عمداً منتظرند: #345، #351، #357، #361 و #370 تا #373. زنجیره‌هایی که واقعاً ترتیب فنی دارند نیز حفظ شده‌اند: #347 ← #348/#349، #358 ← #359، #362 ← #363 ← #364 ← #365 و #366 ← #367. #340 فقط به انتخاب نهایی بستر در #339 وابسته است؛ طراحی مدل داده و API قبلاً تکمیل شده‌اند.

طراحی‌های بسته‌شده #227 و #230 تا #243 و قراردادهای #231 تا #237 دوباره blocker نیستند. #244/PR #320 یک کد API در حال بازبینی است، نه یک پیش‌نیاز طراحی برای همه مسیرها.


### 1. تصمیم نهایی بستر و اقتصاد
- [#339 — ارزیابی نهایی میزبان، دیتابیس و سقف هزینه](https://github.com/blackwhiteorg/market-validation-engine/issues/339) — آماده Claim؛ هم‌زمان با سایر مسیرها.

### 2. تکمیل API، داده و امنیت
- [#244 — API و داده پایه](https://github.com/blackwhiteorg/market-validation-engine/issues/244) — بازبینی؛ وابسته به تصمیم/تأیید کد PR #320
- [#340 — ذخیره‌سازی پایدار و schema](https://github.com/blackwhiteorg/market-validation-engine/issues/340)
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
- ایجنت‌ها در حالت `no_task` دیگر backlog را اسکن یا task پیشنهاد نمی‌کنند. این یعنی «الان کار آماده نیست»، نه «کل پروژه تمام شده».
- follow-up فقط پس از اجرای واقعی یک تسک و با بلوک `AGENT_TASKS` ساخته می‌شود.
- اصلاح race هم‌زمان publisher در #360 ثبت شده؛ تا زمان تکمیل و تست آن، خطر race باید در نظر گرفته شود.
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
