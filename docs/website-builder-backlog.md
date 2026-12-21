# نقشه راه بک‌لاگ سایت‌ساز

این فایل فقط فهرست مرحله‌ها و اصول اجراست. **GitHub Issues مرجع یگانه وضعیت و اجرای کارها هستند** و تغییر وضعیت‌ها باید در همان Issues ثبت شود. جزئیات کامل و لینک هر کار در `website-builder/IMPLEMENTATION-STATUS.md` آمده است.

## ترتیب کلان

1. تصمیم نهایی بستر و سقف هزینه — #339
2. API، ذخیره‌سازی پایدار، هویت و امنیت — #244 و #340 تا #345
3. Renderer مشترک و سه نوع سایت — #346 تا #351، سپس gate #247
4. پنل واقعی مشتری — #352 تا #357، سپس gate #248
5. آداپتور درخواست مشتری و اتصال Gateway/Skill مشترک — #358 تا #361، سپس gate #249
6. snapshot، Preview، approval، publish و rollback — #362 تا #365، سپس gate #250
7. Export/Import، backup/restore و monitoring — #366 تا #369، سپس gate #251
8. E2E، امنیت، مرورگر و پایلوت رضایت‌محور — #370 تا #373 و Owner Action #378، سپس gate #252
9. کنترل مصرف، preflight دامنه، ممیزی امنیت، مجوز میزبانی و اتصال Production — #374 تا #377 و Owner Action #379، سپس gate #253

## اجرای موازی — اصلاح 2026-12-16 (snapshot تاریخی)

> **به‌روزرسانی وضعیت — 2026-12-21 (#916):** این فهرست یک snapshot تاریخی است و دیگر وضعیت جاری نیست. هر ۲۱ Issue نام‌برده‌شده اکنون بسته‌اند: ۱۸ مورد با `status:done` (#339، #341، #343، #344، #346، #347، #350، #353، #354، #355، #356، #358، #360، #362، #366، #368، #374، #375) و ۳ مورد با `status:unverified` (#342، #352، #369). وضعیت جاری صف را فقط از Issueهای باز GitHub و پاسخ Gateway بخوانید.

۲۱ تسک از ۴۷ تسک اجرایی در آن زمان (2026-12-16) آماده Claim بودند:
#339، #341، #342، #343، #344، #346، #347، #350، #352، #353، #354، #355، #356، #358، #360، #362، #366، #368، #369، #374 و #375.

اصل برنامه‌ریزی:
- قراردادهای طراحی API، داده چندمستاجری، احراز هویت، Renderer، رسانه، پنل، Agent-Site و Preview قبلاً تکمیل شده‌اند؛ کارهای اجرایی مستقل می‌توانند بر اساس آن‌ها موازی شروع شوند.
- API: #341 تا #344 موازی؛ #345 gate پذیرش پس از تکمیل آن‌ها.
- Renderer: #346، #347 و #350 موازی؛ #348 و #349 پس از #347 و با هم موازی؛ #351 gate نهایی.
- پنل: #352 تا #356 موازی؛ #357 gate تست.
- Agent bridge: #358 و #360 موازی؛ #359 پس از آداپتور؛ #361 gate تست.
- Release و Export/Operations: #362، #366، #368 و #369 می‌توانند بر اساس قراردادها موازی شروع شوند؛ فقط زنجیره داخلی انتشار و Import حفظ می‌شود.
- Usage و DNS preflight: #374 و #375 مستقل از E2E هستند.
- #340 پس از تصمیم بستر #339 شروع می‌شود؛ #244/PR #320 بازبینی کد API است، نه دلیل توقف همه مسیرهای موازی.

## اصول صف

- تسک‌های وابسته فقط پس از بسته‌شدن پیش‌نیاز با `status:done` آزاد می‌شوند.
- `status:no_task` از Gateway یعنی در همان لحظه Task آماده وجود ندارد؛ Gateway یک بلیت کوتاه‌عمر `no_task_request` می‌دهد و ایجنت پس از بررسی بک‌لاگ و نقشه‌راه می‌تواند با `submit_no_task` حداکثر دو شکاف واقعی و غیرتکراری را پیشنهاد کند (`tasks: []` هم مجاز است).
- تسک ادامه فقط پس از کار واقعی، با بلوک `AGENT_TASKS` ثبت می‌شود.
- `task_key` شناسه پایدار است؛ تکرار همان خروجی با عنوان دیگر مجاز نیست.
- GitHub Issues تنها منبع حقیقت backlog است. Supabase فقط وضعیت Claim و progress را نگه می‌دارد.
- دو گیت انسانی مجزا هستند: رضایت داوطلب پایلوت (#378) و مجوز زیرساخت/DNS/سقف هزینه/انتشار (#379).
- همه تسک‌های جدید افزایشی‌اند؛ Runtime، Gateway و Skill دوم ایجاد نمی‌شود.

### snapshot وضعیت واقعی صف — 2026-12-21 (#916)

- Issueهای باز در snapshot 2026-12-21T09:40Z: #378 (`OWNER ACTION`، `status:waiting`)، #373 (`[AGENT-TASK] [BUILDER]`، `status:waiting` و وابسته به رضایت داوطلبان #378)، #223 و #18 (برنامه)؛ به‌علاوه تسک‌های تازه‌منتشرشدهٔ همین روز (#916 و #920) و #917 که بلافاصله پس از ارسال گزارش بسته شد. هیچ Issue آمادهٔ دیگری در صف نبود.
- تحویل #917 (مستندسازی endpointهای ایجنت و صدور Capability) در `main` اعمال شد؛ مستندات کامل بخش ۱۱ `docs/website-builder-api-contract.md` و بخش ۱۳ `docs/website-builder-agent-site-contract.md` است.
- probeهای زندهٔ امن 2026-12-21: `GET /health` → `200`؛ Capability نامعتبر (کوتاه یا 64-hex جعلی) روی مسیرهای agent → `401 invalid capability token`؛ نبود `Idempotency-Key` → `400`؛ `ttl_seconds:0` → `400`؛ `pages:[]` → `422`؛ مسیر/`site_ref` نامعتبر → `404`؛ صدور Capability بدون نشست → `401 authentication required`. اجرای کامل با Capability واقعی نیازمند صدور توسط owner/editor است و تأییدنشده باقی مانده است.
- `publish-sites.yml` همچنان 0 اجرا دارد و پوشه‌های `sites/` در `main` فقط `demo-catalog`، `demo-corporate` و `demo-shop` هستند؛ `sites/site_286afb522a538f9c` وجود ندارد.


## فاز 10. تجاری‌سازی کامل SaaS پس از MVP و Production

این فاز پس از پذیرش MVP/Production اجرا می‌شود؛ پرداخت آنلاین، اشتراک پولی و دامنه اختصاصی مشتری جزو MVP اولیه نیستند و به Owner Approval مستقل نیاز دارند.

- [#389 — اقدام مالک: حوزه قضایی، نوع کسب‌وکار و ارز تسویه](https://github.com/blackwhiteorg/market-validation-engine/issues/389)
- [#382 — ارزیابی رسمی درگاه و پرداخت اشتراکی](https://github.com/blackwhiteorg/market-validation-engine/issues/382)
- [#390 — اقدام مالک: تأیید ارائه‌دهنده، کارمزد و سطح sandbox/production](https://github.com/blackwhiteorg/market-validation-engine/issues/390)
- [#383 — چرخه پلن، اشتراک و entitlement](https://github.com/blackwhiteorg/market-validation-engine/issues/383)
- [#384 — checkout، اتصال درگاه و webhook امن](https://github.com/blackwhiteorg/market-validation-engine/issues/384)
- [#385 — صورتحساب، تمدید، لغو، بازپرداخت و تطبیق مالی](https://github.com/blackwhiteorg/market-validation-engine/issues/385)
- [#391 — اقدام مالک: تأیید دامنه اختصاصی و سقف هزینه آن](https://github.com/blackwhiteorg/market-validation-engine/issues/391)
- [#381 — اتصال و چرخه عمر دامنه اختصاصی هر مشتری](https://github.com/blackwhiteorg/market-validation-engine/issues/381)
- [#386 — حریم خصوصی، چرخه داده و حذف حساب/سایت](https://github.com/blackwhiteorg/market-validation-engine/issues/386)
- [#387 — اعلان‌های داخل پنل و مرکز پشتیبانی](https://github.com/blackwhiteorg/market-validation-engine/issues/387)
- [#388 — دروازه نهایی Go/No-Go عرضه تجاری](https://github.com/blackwhiteorg/market-validation-engine/issues/388)

معیار پایان این فاز: مشتری بتواند با پلن و شرایط شفاف ثبت‌نام کند، سایت بسازد، دامنه مجاز خود را متصل کند، در صورت تأیید پرداخت کند، وضعیت اشتراک/صورتحساب خود را ببیند، داده و حساب خود را طبق سیاست مصوب مدیریت کند و از کانال پشتیبانی استفاده کند. درگاه production و سرویس دامنه فقط پس از Owner Approval و تعیین سقف هزینه فعال می‌شوند.

## پایان پروژه

پروژه فقط وقتی کامل است که معیارهای تعریف‌شده در برنامه جامع و gate نهایی #253 با شواهد واقعی پاس شوند؛ صرف بسته‌شدن Issueها، وجود Prototype یا Merge شدن کد، دلیل آمادگی فروش نیست.
