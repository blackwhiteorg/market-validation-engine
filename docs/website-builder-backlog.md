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

## اصول صف

- تسک‌های وابسته فقط پس از بسته‌شدن پیش‌نیاز با `status:done` آزاد می‌شوند.
- `status:no_task` از Gateway یعنی در همان لحظه Task آماده وجود ندارد؛ ایجنت نباید نقشه‌راه را اسکن یا تسک تازه بسازد.
- تسک ادامه فقط پس از کار واقعی، با بلوک `AGENT_TASKS` ثبت می‌شود.
- `task_key` شناسه پایدار است؛ تکرار همان خروجی با عنوان دیگر مجاز نیست.
- GitHub Issues تنها منبع حقیقت backlog است. Supabase فقط وضعیت Claim و progress را نگه می‌دارد.
- دو گیت انسانی مجزا هستند: رضایت داوطلب پایلوت (#378) و مجوز زیرساخت/DNS/سقف هزینه/انتشار (#379).
- همه تسک‌های جدید افزایشی‌اند؛ Runtime، Gateway و Skill دوم ایجاد نمی‌شود.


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
