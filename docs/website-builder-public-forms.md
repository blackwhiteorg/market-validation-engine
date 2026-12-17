# فرم‌های عمومی Builder

کلاینت `website-builder/renderer/public-form-client.js` فرم‌های `data-wb-form="order"` و `lead` را فقط به `POST /public/sites/:slug/orders` و `/leads` تابع `website-builder-api` با هدر `apikey` کلید عمومی `anon`/`sb_publishable_...` می‌فرستد. بدون Secret یا JWT کاربر (JWT فقط نقش `anon`). پیش‌نیاز زنده: Migration و Deploy تابع.

```html
<script src="/assets/public-form-client.js" data-wb-public-forms
 data-wb-api-base="https://<REF>.supabase.co/functions/v1/website-builder-api"
 data-wb-publishable-key="sb_publishable_<KEY>" data-wb-site-slug="my-site"
 data-wb-site-type="shop" defer></script>
```

`site-type`: `corporate/catalog/shop`. بدون پیکربندی معتبر دکمه غیرفعال و پیام امن است؛ خطای ۴۰۴/۵۰۳ (API غیرفعال)، ۴۲۲، شبکه و پاسخ نامعتبر با `role="alert"` و بدون موفقیت جعلی است. هر فرم `<button type="submit">` و `<p data-wb-status dir="rtl"></p>` دارد.

- `order`: `customer_name`، `customer_phone` اجباری؛ `customer_email`، `customer_note`، `currency=IRR`، `items` JSON.
- `lead`: `message` اجباری؛ `phone` یا `email` حداقل یکی؛ `name`، `source=site_form`.


## اتصال رندرر و site_store

`website-builder/renderer/templates.py` فرم تماس (`data-wb-form="lead"`) را برای سایت‌های واقعی corporate/catalog و فرم سفارش (`data-wb-form="order"`) را برای shop رندر می‌کند. `site_store.py` کلاینت را در `assets/public-form-client.js` کنار خروجی قرار می‌دهد و `src` را نسبی می‌کند.

پیکربندی عمومی اختیاری در snapshot زیر `public_config` (یا `build.public_config`) خوانده می‌شود؛ نام‌های camelCase و `anon_key` نیز پذیرفته می‌شوند:

```json
{"public_config": {
  "api_base": "https://<REF>.supabase.co/functions/v1/website-builder-api",
  "publishable_key": "sb_publishable_<KEY>",
  "site_slug": "my-site"
}}
```

- فقط `https` با مسیر دقیق `/functions/v1/website-builder-api`، کلید `sb_publishable_...` یا JWT با نقش `anon`، و slug معتبر پذیرفته می‌شود. کلید `service_role`/`secret` هرگز در خروجی نمی‌آید.
- اگر `site_slug` نباشد، `site_ref` در `site_store` جایگزین می‌شود؛ در نبود پیکربندی معتبر دکمه ارسال `disabled`، `data-wb-state="disabled"` و پیام فارسی «ارسال فرم فعال نیست؛ پیکربندی عمومی سایت کامل نیست.» نمایش داده می‌شود و هیچ اتصال واقعی یا موفقیت جعلی وجود ندارد.
- سایت‌های demo (حاوی نشان «غیرواقعی») همچنان بدون فرم تماس/سفارش و بدون اسکریپت و با `noindex,nofollow` می‌مانند. این اتصال تا Migration و Deploy تابع، فقط قرارداد آفلاین است.
