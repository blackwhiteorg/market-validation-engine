# رانبوک مالک برای صدور Capability و اجرای زندهٔ smoke ایجنت BUILDER

**تسک:** #920 — `builder-agent-live-runbook-917` (پایدار از گزارش #917)
**تاریخ:** 2026-12-21
**مبنا:** `docs/website-builder-api-contract.md` بخش ۱۱، `docs/website-builder-agent-site-contract.md` بخش ۱۳، `tests/website-builder-live-smoke.mjs`
**برای:** مالک یا ویرایشگر سایت (owner/editor) و اپراتور Runtime ایجنت
**هزینه:** صفر — هیچ سرویس پولی، خرید، انتشار عمومی یا ساخت کاربر واقعی لازم نیست.

> این رانبوک فقط مسیرهای **پیاده‌شده و مستندشده** را توضیح می‌دهد. هیچ توکن واقعی، داده مشتری، ایمیل یا شماره تماس در این سند یا در Issue/گزارش ثبت نمی‌شود. اگر محصول آمادهٔ تحویل نهایی نیست، نتیجه را صریح «آزمایشی/دسترسی اولیه» معرفی کنید.

## ۰. خلاصهٔ مسیر

1. یک سایت داشته باشید و یک درخواست آزمایشی ثبت کنید تا تسک متصل به Issue ساخته شود.
2. `task_id`، `site_ref`، `task_key` را از پاسخ API/Issue بردارید.
3. با نشست owner/editor یک Capability کوتاه‌عمر (حداکثر ۲۰ دقیقه) صادر کنید.
4. سه متغیر محیطی smoke را فقط در محیط Runtime/ترمینال امن تنظیم کنید.
5. `tests/website-builder-live-smoke.mjs` را اجرا کنید و خروجی JSON بدون توکن را ثبت کنید.
6. توکن را در هیچ Issue، گزارش، Commit، URL یا لاگ ذخیره نکنید.

## ۱. پیش‌شرط‌ها (توقف امن اگر برقرار نیستند)

| پیش‌شرط | بررسی سریع | اگر برقرار نیست |
|---|---|---|
| Edge Function `website-builder-api` مستقر است | `GET <API_BASE>/health` → `200 {"ok":true,"service":"website-builder-api"}` | توقف؛ ابتدا Deploy توسط مالک |
| Migration توابع `wb_agent_*` اعمال شده است | درخواست agent بدون Capability معتبر نباید `503 agent_api_unavailable` بدهد؛ Capability جعلی باید `401 invalid capability token` بدهد | توقف و ثبت `blocked`؛ اعمال Migration توسط مالک |
| پل درخواست پنل به Issue فعال است | پاسخ `POST /sites/{site_id}/requests` شامل `bridge` یا `task.issue_number`/`site_ref`/`task_key` است | بدون پل، صدور Capability با `409` شکست می‌خورد؛ ابتدا پل فعال شود |
| نشست owner/editor در دسترس است | توکن دسترسی Supabase Auth کاربر + `apikey` عمومی | ورود از پنل/مسیر Supabase Auth؛ هرگز توکن را در Issue نگذارید |
| `WBS_AGENT_*` تنظیم نشده‌اند | اجرای اسکریپت بدون env فقط probeهای خواندنی را اجرا می‌کند و سناریوی agent را `skipped` می‌گوید | طبیعی است؛ برای اجرای کامل به بخش ۴ بروید |

نکته: مقدار `API_BASE` پیش‌فرض `https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/website-builder-api` است و با متغیر `WBS_API_BASE` قابل تغییر است. `health` و مسیرهای agent هر دو شکل مسیر میزبان‌شده و بدون پیشوند را می‌پذیرند.

## ۲. ساخت یا انتخاب تسک متصل به Issue

### الف) تسک تازه (درخواست آزمایشی)
1. با نشست owner/editor (هدرهای `Authorization: Bearer <access_token>` و `apikey: <anon_key>`) یک درخواست ثبت کنید:
   `POST /sites/{site_id}/requests` با هدر `Idempotency-Key` (۸ تا ۱۲۸ نویسه) و بدنهٔ شامل `request_text` (مثلاً «آزمایش smoke ایجنت؛ تغییر آزمایشی صفحهٔ آزمایشی»).
2. پاسخ موفق `202` است و شامل `task` (از جمله `id`, `site_ref`, `task_key`, `issue_number` در صورت اتصال) و در صورت فعال‌بودن پل، `bridge` است.
3. Issue عمومی با نشانگرهای `MVE_SITE_REF` و `MVE_TASK_KEY` ساخته می‌شود؛ متن خصوصی مشتری در Issue نمی‌آید.
4. `task_id` (UUID)، `site_ref` و `task_key` را یادداشت کنید.

### ب) تسک موجود
- از پنل یا `GET /sites/{site_id}/tasks` (فهرست تسک‌ها) ردیف موردنظر را پیدا کنید. فیلدهای متصل به Issue باید `site_ref`، `task_key` و `issue_number` داشته باشند.
- اگر پاسخ Capability `409 conflict` با پیام `task is not linked to a public issue yet` بود، این تسک هنوز به Issue متصل نیست؛ تسک دیگری انتخاب کنید یا ابتدا اتصال پل را بررسی کنید.

## ۳. صدور Capability (فقط owner/editor)

Endpoint:
`POST /sites/{site_id}/tasks/{task_id}/capability`

هدرها:
- `Authorization: Bearer <access_token>` (نشست Supabase Auth کاربر owner/editor)
- `apikey: <anon_key>`
- `Content-Type: application/json`

بدنه (اختیاری):
```json
{"scopes": ["site:read", "task:progress", "content:write", "preview:create"], "ttl_seconds": 1200}
```
- پیش‌فرض `scopes` همین چهار مقدار است؛ هر مقدار دیگر `422 validation_failed` می‌دهد.
- `ttl_seconds` عدد صحیح ۱ تا ۱۲۰۰ (پیش‌فرض و حداکثر ۱۲۰۰ ثانیه = ۲۰ دقیقه). مقدار خارج از بازه `422` می‌دهد.

پاسخ موفق `201`:
```json
{
  "ok": true,
  "capability": {
    "token": "<redacted>",
    "token_type": "Bearer",
    "site_ref": "site_...",
    "task_key": "builder-...",
    "scopes": ["site:read", "task:progress", "content:write", "preview:create"],
    "expires_at": "2026-12-21T10:00:00.000Z"
  }
}
```

قواعد امنیتی:
- توکن خام ۶۴ کاراکتر hex کوچک (`a-f0-9`) است و **فقط یک بار** در همین پاسخ برمی‌گردد؛ فقط `sha256(token)` در دیتابیس است.
- توکن را در Issue، PR، گزارش، Commit، فایل داخل مخزن، URL/Query یا لاگ نگذارید.
- آن را در یک متغیر محیطی امن یا Secret Runtime نگه دارید و پس از پایان اجرا حذف کنید.
- Capability منقضی یا باطل‌شده با `401 token_expired`/`token_revoked` رد می‌شود؛ در این صورت Capability تازه صادر کنید.
- ابطال/چرخش توکن در اختیار مالک است (مسیر مدیریتی/دیتابیس مالک). اگر ابطال زودتر لازم است، از همان مسیر اقدام کنید و توکن را در چت/Issue نفرستید.

## ۴. اجرای اسکریپت smoke

### الف) ابتدا بدون env (بدون تماس مخرب)
```bash
node tests/website-builder-live-smoke.mjs
```
- probeهای خواندنی اجرا می‌شوند و سناریوی agent با `status: "skipped"` و دلیل `WBS_AGENT_CAPABILITY/SITE_REF/TASK_KEY not set` ثبت می‌شود. این اجرا خروج پایان صفر می‌دهد فقط اگر همهٔ probeها پاس شوند.

### ب) اجرای سناریوی agent با Capability واقعی
در یک ترمینال/Runtime امن (بدون echo یا `set -x`):
```bash
export WBS_AGENT_CAPABILITY="<capability_token_64_lowercase_hex>"
export WBS_AGENT_SITE_REF="site_<16_chars>"
export WBS_AGENT_TASK_KEY="builder-<slug>"
node tests/website-builder-live-smoke.mjs
```
اختیاری:
```bash
export WBS_API_BASE="https://hypvkvewzzbwnqoqokdx.supabase.co/functions/v1/website-builder-api"
```

نکات مهم:
- `WBS_AGENT_CAPABILITY` باید دقیقاً ۶۴ کاراکتر hex **کوچک** (`a-f0-9`) باشد (مطابق `AGENT_TOKEN_RE` در Edge)؛ حروف بزرگ hex یا طول نامعتبر باعث می‌شود اسکریپت پیش از هر تماس، سناریو را با `skipped` و دلیل `WBS_AGENT_CAPABILITY must be 64 hex chars (lowercase a-f0-9)` متوقف کند. `WBS_AGENT_SITE_REF` باید با `^site_[a-z0-9]{16}$` و `WBS_AGENT_TASK_KEY` با `^builder-[a-z0-9-]{3,60}$` بخواند.
- اسکریپت توکن Capability، توکن‌های JWT (`eyJ...`)، کلید `WBS_SUPABASE_ANON_KEY` و هر رشتهٔ ۶۴ hex را در خروجی/evidence با `[REDACTED]` یا `[REDACTED_HEX64]` جایگزین می‌کند. با این حال خودتان هم توکن را جایی کپی یا log نکنید.
- برای پاک‌سازی/تنظیم نشست، از `unset WBS_AGENT_CAPABILITY` بعد از اجرا استفاده کنید و فایل history/لاگ ترمینال را از توکن پاک نگه دارید.

سناریوی اجراشده:
1. `GET /agent/sites/{site_ref}/tasks/{task_key}/request` با هدر `Authorization: Bearer <capability>` — انتظار `200` و `ok:true`.
2. `POST .../progress` با `Idempotency-Key: smoke-progress-0001` و `{"status":"in_progress"}` — انتظار `200` و `ok:true`.
3. `POST .../content` با `Idempotency-Key: smoke-content-0001` و صفحهٔ ساختگی `slug:"smoke"`، `title:"Smoke Test Only"` — انتظار `200`، `ok:true` و انتشارندادن؛ اسکریپت اکنون `published === false` را هم assert می‌کند و پاسخ `published:true` یا بدون فیلد `published` باعث fail شدن check `agent_content_200` (با detail `published=...`) می‌شود.
4. `POST .../preview` با `Idempotency-Key: smoke-preview-0001` و `{"ttl_seconds":120}` — انتظار `201`، `ok:true`، `published:false` و `noindex:true`.

هشدارها:
- محتوای نوشته‌شده ساختگی و آزمایشی است؛ این مسیر عمومی منتشر نمی‌کند. پیش‌نمایش خصوصی با `ttl_seconds` کوتاه (۱۲۰ ثانیه در اسکریپت) ساخته می‌شود.
- کلیدهای Idempotency در اسکریپت ثابت‌اند؛ اجرای دوباره روی همان تسک ممکن است همان پاسخ اول را replay کند (طبیعی است) یا در صورت تغییر بدنه `409 idempotency_conflict` بدهد. برای آزمون کامل تازه، تسک تازه یا Idempotency-Key تازه لازم است.

## ۵. تفسیر خروجی و ثبت شواهد

خروجی JSON شامل `evidence` و `checks` است. معیار موفقیت:
- همهٔ `checks` مقدار `pass: true` داشته باشند؛
- `evidence.agent.status` یکی از `passed` باشد (در اجرای بدون env، `skipped` با دلیل؛ در نبود RPC، `blocked` با شاهد `503 agent_api_unavailable` پذیرفته و به‌عنوان skip/blocked شفاف ثبت می‌شود، نه موفقیت)؛
- `evidence.blocked` خالی باشد (اگر `--full` استفاده شده است).

برای ثبت شواهد در Issue/گزارش این موارد را بنویسید (بدون توکن خام):
- تاریخ/ساعت UTC اجرا؛
- خلاصهٔ `evidence.agent.status` و `reason` و نام checks و `pass`ها؛
- `WBS_API_BASE` (نشانی عمومی) و `expires_at` Capability (نه خود توکن)؛
- خروجی خام را فقط پس از اطمینان از نبود توکن/دادهٔ واقعی به‌صورت excerpt ثبت کنید. اسکریپت redact می‌کند، اما مسئولیت نهایی با اپراتور است.

## ۶. جدول خطا و اقدام

| پاسخ | معنا | اقدام |
|---|---|---|
| `401 unauthenticated` با `invalid capability token` | Capability اشتباه/جعلی/فرمت نامعتبر (یا از تسک/سایت دیگری)؛ اگر حروف بزرگ hex باشد اسکریپت پیش از ارسال، `skipped` با دلیل `lowercase` می‌دهد | مقدار env را بررسی (hex کوچک ۶۴ کاراکتری) و Capability درست را دوباره صادر کنید؛ هرگز توکن را در گزارش ننویسید |
| `401 token_expired` / `401 token_revoked` | Capability منقضی یا باطل شده است | Capability تازه صادر کنید (حداکثر ۲۰ دقیقه) |
| `403 forbidden` | Capability برای این action scope لازم را ندارد | با scopeهای درست (بخش ۳) Capability تازه صادر کنید |
| `404 not_found` | مسیر/`site_ref`/`task_key`/تسک نامعتبر یا ناموجود | شناسه‌ها را بررسی کنید؛ اگر `site_ref`/`task_key` از Issue است، تطابق با تسک را چک کنید |
| `409 idempotency_conflict` | همان Idempotency-Key با بدنهٔ متفاوت | بدنه را با اجرای قبلی یکسان کنید یا برای آزمون تازه از تسک/کلید تازه استفاده کنید |
| `409 conflict` (مسیر capability) | تسک هنوز به Issue عمومی متصل نیست | صبر تا اتصال پل یا انتخاب تسک متصل‌شده |
| `422 validation_failed` | `scopes`، `ttl_seconds`، `pages`، `status` یا `slug` نامعتبر | ورودی را با بخش‌های ۳ و قرارداد API اصلاح کنید |
| `400 invalid_request` | نبود `Idempotency-Key`، بدنهٔ نامعتبر یا `ttl_seconds` نامعتبر | هدر/بدنه را اصلاح کنید |
| `503 agent_api_unavailable` | RPCهای `wb_agent_*` در دیتابیس مستقر نیستند | توقف، ثبت `blocked` و درخواست اعمال Migration از مالک |
| `503`/`NOT_FOUND` در probeها | Edge Function مستقر نیست | توقف و اطلاع به مالک؛ هیچ بار دیگری ارسال نکنید |

## ۷. ثبت نتیجه و گام بعدی

- نتیجهٔ smoke را در گزارش/Issue مرتبط ثبت کنید: `passed` فقط با خروج صفر و همهٔ checkهای پاس؛ در غیر این صورت `failed` با `reason` یا `blocked`/`skipped` با دلیل.
- اگر `passed` شد، شاهد عینی پایان‌به‌پایان Capability → request → progress → content → preview خصوصی ثبت شده است؛ گام بعدی، بازبینی و تأیید مالک برای انتشار یا پایلوت است و ایجنت هرگز خودش منتشر نمی‌کند.
- اگر `blocked` بود، علت بیرونی (مثلاً Migration یا پل) را دقیق ثبت کنید و طبق `docs/website-builder-backlog.md` ادامه دهید؛ موفقیت اعلام نکنید.
- هیچ اطلاعات تماس مشتری، توکن خام، Secret یا URL امضاشده در گزارش عمومی ثبت نمی‌شود.
