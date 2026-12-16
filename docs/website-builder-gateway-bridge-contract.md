# قرارداد پل BUILDER با Gateway مشترک

## Gateway و Skill مشترک
- تنها Gateway: `https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/agent-gateway` با actionهای claim/renew/checkpoint/submit؛ Skill و Runtime دومی ساخته نمی‌شود.
- `createGatewayClient` تیکت را فقط در حافظه دارد و در پاسخ/خطا/رویداد برنمی‌گرداند؛ خطای شبکه یک بار retry می‌شود.

## قرارداد Issue
- `parseTaskIssue` عنوان `[AGENT-TASK] [BUILDER]`، `## Agent role`، `Project type: BUILDER`، `Task key` با پیشوند `builder-` و در صورت وجود `MVE_SITE_REF: site_[a-z0-9]{16}` را می‌خواند.
- تسک MARKET یا BUILDER بدون site_ref (مانند #359) با `matched:false` به مسیر قبلی می‌رود و رویدادی ثبت نمی‌کند.
- `registerTask` فقط تسک customer-bound را می‌پذیرد؛ متن خصوصی مشتری در issue عمومی بازنویسی و PII حذف می‌شود.

## Capability
- scopeها: `site:read`, `content:write`, `preview:create`, `task:progress`؛ مقید به site_ref/task_id/task_key.
- فقط `token_hash` (SHA-256) ذخیره می‌شود؛ TTL پیش‌فرض ۲۰ دقیقه، سقف درخواست، لغو تکی و لغو خودکار پس از گزارش.

## نگاشت وضعیت پنل
queued→ثبت شد؛ claimed و in_progress→در حال ساخت؛ ready_for_preview→آماده پیش‌نمایش؛ partial→ناقص؛ blocked→متوقف. گزارش کامل وضعیت را `ready-for-preview` می‌کند.

## گزارش، PII و پذیرش
- `validateReportHandoff` همان قواعد Gateway را دارد: `STATUS`، حداکثر ۴۵KB، دقیقاً یک بلوک AGENT_TASKS با schema_version=3 و حداکثر ۲ تسک؛ partial/blocked نیازمند تسک بعدی است.
- گزارش تکراری با همان هش `replayed:true` و بدون رویداد جدید است؛ عدم تطابق role/task یا PII رد می‌شود.
- تست‌ها: `website-builder/tests/gateway-bridge.test.mjs` (MK-01، BD-01، CP-01/02، PR-01، CH-01، ID-01، smoke با داده آزمایشی و mock fetch).
