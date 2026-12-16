# طراحی حداقلی صندوق خصوصی سرنخ و پاسخ مبتنی بر رضایت (#100)

وضعیت: طراحی و ممیزی مخزن؛ هیچ کد، Migration، Secret، پیام یا سرویس واقعی در این تسک تغییر یا ارسال نشد. هرجا رفتار «تأییدشده در اجرا» نیست، صریحاً به‌عنوان «مستند در مخزن» یا «نامعلوم» علامت خورده است.

## ۱. وضعیت فعلی (شواهد مخزن)

| جزء | شاهد | وضعیت |
| --- | --- | --- |
| ذخیره سرنخ | `supabase/migrations/20261211151521_revenue_leads_mvp.sql` جدول `public.experiment_leads` با `consent boolean not null check (consent = true)`، `consent_version default 'lead-contact-v1'`، `status` با مقادیر `new, engaged, qualified, demo_requested, pilot_requested, customer, lost, opted_out` | مستند در Migration؛ در این اجرا روی Supabase زنده بررسی نشد |
| رویدادها | همان Migration، جدول `public.experiment_events` | مستند در Migration؛ زنده بررسی نشد |
| RLS و دسترسی | `alter table ... enable row level security`؛ `revoke all ... from anon, authenticated`؛ `grant select, insert ... to service_role` برای هر دو جدول؛ `revoke all on public.experiment_funnel_summary from anon, authenticated` و `grant select ... to service_role` | مستند در Migration؛ زنده بررسی نشد |
| ورودی عمومی | `supabase/functions/lead-capture/index.ts`: فقط `POST` با `action=lead|event`، `consent=true` اجباری، honeypot `website`، rate limit با RPC `agent_check_rate_limit` (۸ سرنخ و ۴۵ رویداد در پنجره)، پاسخ موفق فقط `{ok:true,status:"received",lead_id}` | قرارداد در `docs/lead-capture-contract.md` و گزارش #171 «تأییدشده زنده» برای CORS/ورودی/خطاها؛ rate limit در گزارش #171 تست نشده |
| مجوز به‌روزرسانی وضعیت | Migration فقط `select, insert` به `service_role` داده است؛ `update` داده نشده | شکاف واقعی: تغییر `status`/`opted_out` با service_role بدون Migration ممکن نیست |
| صندوق/نمایش سرنخ | جست‌وجوی مخزن برای `experiment_leads` فقط Migration، `lead-capture` و View قیف را نشان می‌دهد؛ هیچ UI، API، CLI یا Function صندوق وجود ندارد | شکاف واقعی |
| اعلان | هیچ کد یا تنظیم Telegram/Email/SMTP/Resend در مخزن نیست؛ فقط `contact_method` مقدار `email` یا `telegram` می‌پذیرد | شکاف واقعی: اعلان خودکار پیکربندی نشده |
| پاسخ/رضایت | `contact_method` و `contact_value` ذخیره می‌شوند؛ هیچ مسیر پاسخ، ثبت تماس، لغو رضایت یا Audit وجود ندارد | شکاف واقعی |
| مالک/احراز هویت صندوق | مالکیت فعلی از طریق داشبورد Supabase و کلید service_role است؛ نقش owner در Supabase Auth برای این جدول تعریف نشده | شکاف واقعی |

نکته مهم: `lead-capture` کلید سرویس را فقط سمت سرور از `SUPABASE_SECRET_KEYS` یا `SUPABASE_SERVICE_ROLE_KEY` می‌خواند و در پاسخ یا صفحه عمومی قرار نمی‌دهد. هیچ مسیر عمومی خواندن `experiment_leads` وجود ندارد.

## ۲. جریان داده پیشنهادی (حداقل هزینه)

```
بازدیدکننده (مرورگر)
  │ POST /functions/v1/lead-capture  {action:"lead", consent:true, contact_method, contact_value, ...}
  ▼
lead-capture (Edge Function، کلید service_role فقط سمت سرور)
  ├─ اعتبارسنجی، honeypot، rate limit
  ├─ INSERT experiment_leads (status=new, consent=true, consent_version)
  ├─ INSERT experiment_events (lead_submit و در صورت intent: demo_requested/pilot_requested)
  ├─ (اختیاری، آینده) اعلان حداقلی به مالک: فقط lead_id + intent + experiment_id، بدون contact_value/name/need
  └─ پاسخ {ok:true,status:"received",lead_id}
  ▼
صندوق خصوصی مالک (داشبورد Supabase یا CLI محلی با service_role؛ بدون URL عمومی)
  ├─ مشاهده سرنخ‌ها فقط توسط مالک مجاز
  ├─ پاسخ دستی از همان contact_method انتخاب‌شده کاربر (email/telegram)
  ├─ ثبت وضعیت: engaged / qualified / demo_requested / pilot_requested / lost / opted_out
  └─ ثبت Audit: actor, action, at, lead_id (بدون کپی contact_value در لاگ عمومی)
  ▼
در صورت پرداخت تأییدشده: status=customer فقط با فیلدهای پرداخت معتبر (قید Migration)
```

### توالی حداقلی پاسخ

1. سرنخ با `consent=true` و `consent_version=lead-contact-v1` ذخیره می‌شود؛ `status=new`.
2. مالک از صندوق خصوصی، سرنخ را می‌بیند. هیچ داده تماسی در Issue، PR، گزارش عمومی، لاگ یا اعلان نوشته نمی‌شود.
3. مالک فقط از کانال انتخاب‌شده کاربر (`contact_method`: email یا telegram) پاسخ می‌دهد؛ هیچ پیام خودکار یا ارسال انبوه انجام نمی‌شود.
4. نتیجه پاسخ در `status` و Audit ثبت می‌شود. اگر کاربر درخواست توقف داد، `status=opted_out` و هیچ تماس بعدی انجام نمی‌شود.
5. تبدیل به مشتری فقط با شواهد پرداخت تأییدشده و طبق قید `experiment_leads_customer_requires_verified_payment_check` ممکن است؛ صندوق به‌تنهایی درآمد ایجاد نمی‌کند.

## ۳. ماتریس مجوز

| نقش/مسیر | خواندن `experiment_leads` | نوشتن/به‌روزرسانی | یادداشت |
| --- | --- | --- | --- |
| `anon` / `authenticated` (مرورگر) | ممنوع (`revoke all`) | ممنوع | فقط می‌تواند به `lead-capture` با `consent=true` POST کند؛ پاسخ فقط `lead_id` برمی‌گرداند |
| `lead-capture` (service_role سمت سرور) | فقط برای idempotency lookup | فقط `insert` در وضعیت فعلی | `update` برای status/opt-out ندارد؛ نیازمند Migration مالک‌محور |
| مالک سایت/پروژه | بله، از داشبورد Supabase یا CLI محلی با کلید service_role | فعلاً فقط insert؛ برای status/opt-out نیازمند `update` محدود یا Function مالک‌محور | کلید هرگز در مرورگر، مخزن یا گزارش قرار نگیرد |
| کاربر/سرنخ | ندارد | ندارد | لغو رضایت از همان کانال تماس اعلام می‌شود و مالک ثبت می‌کند |
| اعلان (اختیاری آینده) | ندارد | ندارد | فقط پیام حداقلی بدون PII به مالک؛ خطای اعلان نباید ذخیره سرنخ را خراب کند |

## ۴. گزینه‌های صندوق و اعلان با بودجه صفر

| گزینه | هزینه | امنیت | ارزیابی |
| --- | --- | --- | --- |
| A. داشبورد Supabase (Table Editor با حساب مالک) | صفر (پلن موجود) | بالا؛ بدون سطح حمله عمومی جدید، دسترسی با حساب مالک Supabase | **حداقل تغییر و توصیه‌شده برای شروع**؛ اما اعلان خودکار ندارد و برای status/opt-out به `update` نیاز دارد |
| B. Edge Function `lead-inbox` فقط‌خواندنی با کلید مالک | صفر | متوسط؛ نیازمند Secret پرآنتروپی و TLS، بدون CORS عمومی، لاگ بدون PII | برای CLI/اتوماسیون مالک مفید؛ باید با تست آفلاین و بدون Deploy واقعی ساخته شود |
| C. اعلان Telegram Bot API | صفر | متوسط؛ توکن ربات و chat_id مالک در Supabase Secrets | فقط پیام حداقلی بدون PII؛ نیازمند ساخت ربات توسط مالک و تأیید جداگانه؛ در این تسک پیکربندی نشد |
| D. ایمیل تراکنشی (Resend/SMTP) | ممکن است رایگان محدود یا پولی باشد | نیازمند دامنه تأییدشده و کلید | **توصیه نمی‌شود** تا مالک هزینه/دامنه را تأیید کند؛ فعلاً پیکربندی نشده |

پیشنهاد: شروع با گزینه A (بدون کد جدید و بدون Deploy)؛ سپس در صورت نیاز گزینه B برای خواندن امن و گزینه C برای اعلان حداقلی بدون PII. هیچ‌کدام نیاز به سرویس پولی جدید ندارد.

## ۵. اجزای گمشده دقیق

1. **صندوق:** هیچ UI/API/CLI برای دیدن سرنخ‌ها نیست؛ فقط جدول خصوصی و View تجمیعی قیف وجود دارد.
2. **اعلان:** هیچ کد یا Secret برای Telegram/Email وجود ندارد؛ `lead-capture` پس از ذخیره فقط پاسخ HTTP می‌دهد.
3. **به‌روزرسانی وضعیت:** `service_role` فقط `select, insert` دارد؛ `update` برای `status`، `opted_out` و فیلدهای پرداخت وجود ندارد.
4. **Audit:** جدول یا رویداد ثبت پاسخ/تماس/تغییر وضعیت وجود ندارد؛ فقط `experiment_events` رویدادهای صفحه/فرم را دارد.
5. **لغو رضایت:** مسیر یا Endpoint لغو رضایت و ثبت `opted_out` وجود ندارد.
6. **احراز هویت مالک:** نقش owner در Supabase Auth برای این جدول تعریف نشده؛ دسترسی فعلی به داشبورد/service_role وابسته است.
7. **سیاست نگهداری/حذف:** سیاست حذف یا نگهداری داده سرنخ‌ها مستند نشده است.
8. **راستی‌آزمایی زنده:** در این اجرا به Supabase دسترسی نداشتم؛ RLS، grants و وضعیت واقعی جداول فقط از متن Migration و گزارش‌های قبلی نقل شده‌اند، نه مشاهده زنده.

## ۶. تسک پیگیری پیشنهادی

`lead-private-inbox-readonly`: ساخت یک Edge Function فقط‌خواندنی `supabase/functions/lead-inbox/**` برای مالک با کلید پرآنتروپی (فقط Hash در Secret)، بدون CORS عمومی، بدون لاگ PII، با تست آفلاین mock و بدون Deploy یا ارسال پیام واقعی. تغییر `update`/Audit و اعلان Telegram در تسک‌های جداگانه و پس از تأیید مالک انجام شود؛ Migration در این مسیر مجاز نیست و باید توسط مالک اعمال شود.
