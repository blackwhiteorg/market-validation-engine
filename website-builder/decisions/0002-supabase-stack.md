# تصمیم معماری 0002: استفاده از Supabase و GitHub Pages

- وضعیت: **پذیرفته‌شده** (جایگزین بخش میزبان/دیتابیس/ورکر ADR 0001)
- تاریخ تصمیم: 2026-12-17
- تصمیم مالک: API، دیتابیس و ورکر از همان زیرساخت موجود Supabase استفاده کنند؛ میزبانی فایل‌های ایستا GitHub Pages است.

## تصمیم نهایی

- **API و ورکر:** Supabase Edge Functions در همان پروژهٔ `hypvkvewzzbwnqoqokdx` (همان پروژهٔ `agent-gateway` و `lead-capture`).
- **دیتابیس:** Supabase Postgres با Migrationهای همین مخزن.
- **فایل‌ها و رسانه:** Supabase Storage در صورت نیاز.
- **UI و سایت‌های ایستا:** GitHub Pages از شاخهٔ `gh-pages` که همین حالا فعال است.
- **زمان‌بندی و صف:** GitHub Actions و Cronهای موجود.
- **Cloudflare Workers/D1/R2:** برای MVP استفاده نمی‌شود و منبع جدید Cloudflare ساخته نمی‌شود.

## محدودیت‌ها

- بودجهٔ اضافه صفر است؛ هیچ سرویس پولی یا پلن جدید بدون تأیید جداگانه ساخته نمی‌شود.
- Secretها فقط در Supabase و Freebuff Settings می‌مانند و در مخزن، Issue یا گزارش نوشته نمی‌شوند.
- Migrationها و Edge Functions فقط از مسیر کنترل‌شده و با تست/PR تغییر می‌کنند.
- Gateway و Skill فعلی بدون تغییر و بدون Gateway/Skill دوم باقی می‌مانند.
