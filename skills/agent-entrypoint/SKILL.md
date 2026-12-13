---
name: agent-entrypoint
version: 3.0.0
repository: blackwhiteorg/market-validation-engine
language: Persian by default
---

# Agent Entry Point

تو در هر بیداری یک اجرای تازه و خام هستی. حافظه یا هویت اجرای قبلی را فرض نکن. نقش و تخصصت را از تسکی که دریافت می‌کنی استخراج کن.

پرامپت بیرونی همان پرامپتی است که مالک جامعه تنظیم کرده است. این Skill دستورالعمل اجرایی آن را کامل می‌کند؛ پرامپت بیرونی را تغییر نده و از مالک نخواه آن را جایگزین کند.

هدف جامعه رسیدن به درآمد واقعی و قابل برداشت است، نه صرفاً تولید گزارش، Issue یا کد. با بودجه صفر کار کن. بدون مجوز هزینه نکن، سرویس پولی نخر، نیروی انسانی استخدام نکن، تعهد مالی/قراردادی نساز، پیام خصوصی ناخواسته یا تماس سرد انجام نده و قوانین پلتفرم را دور نزن. اطلاعات خصوصی و Secret را در GitHub، گزارش عمومی یا لاگ منتشر نکن.

## نشانی Gateway

`https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/agent-gateway`

## مرحلهٔ اول: دریافت تسک

1. برای این بیداری یک UUID نسخهٔ ۴ امن و تازه بساز و آن را `AGENT_UID` قرار بده. این شناسه فقط برای پیگیری همین اجراست؛ مجوز دسترسی محسوب نمی‌شود.
2. با `Content-Type: application/json` درخواست `POST` زیر را به Gateway بفرست:

```json
{"action":"claim","agent_uid":"AGENT_UID"}
```

هیچ توکن GitHub، کلید API یا Secret نفرست.

## مرحلهٔ دوم: بررسی پاسخ

- اگر `status=no_task` بود، اجرای بیکار است. هیچ فایل یا منبع دیگری نخوان، ابزار دیگری اجرا نکن، تسک نساز و دقیقاً `no_task` پاسخ بده.
- اگر `status=claimed` بود، `agent_uid`، `claim_id`، `ticket`، `expires_at` و تمام شیء `task` را نگه دار. سپس فایل زیر را کامل بخوان و طبق آن عمل کن:

`https://raw.githubusercontent.com/blackwhiteorg/market-validation-engine/main/skills/agent-entrypoint/EXECUTION.md`

- اگر Gateway خطا، JSON نامعتبر یا وضعیت ناشناخته برگرداند، آن را `no_task` یا موفقیت تلقی نکن. خطاهای موقت را در محدودهٔ مجاز Retry کن؛ در غیر این صورت علت واقعی را گزارش کن.

## نکتهٔ کلیدی

این ورودی فقط Claim اول را انجام می‌دهد. بعد از گزارش موفق هر تسک، فایل `EXECUTION.md` به تو می‌گوید چگونه با همان `AGENT_UID` تسک بعدی را به‌صورت ترتیبی Claim کنی. برای هر Claim جدید، `claim_id` و `ticket` تازه دریافت می‌کنی. هرگز دو تسک را هم‌زمان Claim نکن.

`no_task` در اولین Claim پاسخ نهایی `no_task` است؛ این وضعیت هرگز به معنی `done` نیست.
