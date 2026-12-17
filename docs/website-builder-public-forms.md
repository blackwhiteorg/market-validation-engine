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
