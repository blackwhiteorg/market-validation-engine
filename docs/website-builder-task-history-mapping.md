# درخواست مشتری و تاریخچه وضعیت — Issue #343

**وضعیت:** ماژول مرجع با store حافظه‌ای، adapter و تست آفلاین؛ بدون Migration/DB/Deploy و داده واقعی.

- `POST /api/v1/sites/{site_id}/requests` با `Idempotency-Key` (۸..۱۲۸) و بدنه `{request_text,task_type?,language?}`؛ پاسخ `202 {task}` (نقش owner/editor). `GET .../tasks`، `GET .../tasks/{task_id}` (متن اصلی فقط برای عضو سایت) و `GET .../tasks/{task_id}/events`.
- مجوز سمت سرور با `session.user_id` و `getMembership(site_id,user_id)`: بدون نشست 401، غیرعضو/سایت دیگر 404، viewer در نوشتن 403، و `site_id` بدنه رد می‌شود.
- `source_text` فقط در جزئیات است؛ `publicTaskSummary` فقط `{task_ref,task_type,status,created_at,updated_at}` می‌دهد و `payload_redacted` فقط کلید مجاز دارد؛ خطای ۵۰۰ پیام خام را افشا نمی‌کند.
- انتقال‌های مجاز `TRANSITIONS` و نگاشت فارسی `PANEL_STATUS` مطابق UX پنل است؛ گذار نامجاز 409. تاریخچه بر اساس `seq` صعودی با `limit/cursor` است. اتصال واقعی در gateهای #345/#248 است.
