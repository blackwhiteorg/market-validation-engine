# سنجش قیف درآمد

پس از استقرار Migrationها، می‌توان خلاصه هر آزمایش را از جدول خصوصی `public.experiment_funnel_summary` دید. این View فقط برای نقش سروری `service_role` قابل‌خواندن است؛ داده سرنخ و اطلاعات تماس را عمومی نکنید.

نمونه کوئری مدیریتی در SQL Editor:

```sql
select *
from public.experiment_funnel_summary
order by total_leads desc, page_views desc;
```

برای بررسی وضعیت هر سرنخ (فقط در فضای مدیریتی خصوصی):

```sql
select
  id, experiment_id, status, intent, created_at,
  contact_method, contact_value,
  revenue_amount, revenue_currency, paid_at, payment_reference
from public.experiment_leads
order by created_at desc;
```

**قانون ثبت مشتری:** فقط پس از دیدن مدرک پرداخت، وضعیت را به `customer` تغییر دهید و مبلغ، ارز، زمان و مرجع تراکنش را تکمیل کنید. قید دیتابیس مانع ثبت `customer` بدون این فیلدها می‌شود. هیچ API عمومی اجازه تغییر وضعیت پرداخت را نمی‌دهد.

واحد پول به کد سه‌حرفی مانند `USD`، `EUR` یا `IRR` ثبت می‌شود. مبالغ ارزهای مختلف را با هم جمع نکنید؛ View درآمد را به تفکیک ارز در JSON برمی‌گرداند.
