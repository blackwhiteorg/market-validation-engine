# پیوست Schema و نمونه‌های API پایه

**نوع سند:** قرارداد معادل و راهنمای Schema برای Issue #230 — مکمل `docs/website-builder-api-contract.md`  
**تاریخ:** 2026-12-15  
**وضعیت:** فقط مستندات؛ هیچ API، DB یا سرویس واقعی وجود ندارد. همه مقادیر مثال غیرواقعی‌اند (`example.test`, `site-demo-1`).

## ۱. پاکت خطا

```json
{"error":{"code":"not_found","message":"منبع یافت نشد","request_id":"req-demo-001"}}
```

`code` یکی از: `invalid_request` (400)، `unauthenticated` (401)، `forbidden` (403)، `not_found` (404)، `conflict` (409)، `idempotency_conflict` (409)، `validation_failed` (422 با `fields`)، `rate_limited` (429 + `Retry-After`)، `internal_error` (500). پاسخ 403/404 هرگز وجود یا داده سایت دیگر را تأیید نمی‌کند.

## ۲. Schemaها (خلاصه JSON Schema 2020-12)

- **User:** `{id: uuid, email: email, display_name: string≤80, created_at: date-time}` — بدون رمز/Secret.
- **Signup:** `{email: email≤254, password: string 12..128, display_name?: string≤80}` با `additionalProperties:false`.
- **Login:** `{email: email, password: string 1..128}`.
- **Site:** `{id: uuid, name: string 1..80, site_type: corporate|catalog|shop, public_slug?: string readOnly, status: draft|active|archived, created_at, updated_at}`.
- **SiteCreate:** `{name: string 1..80, site_type: corporate|catalog|shop}`.
- **SiteUpdate:** `{name?: string 1..80, status?: draft|active|archived}`.
- **Settings:** `{settings_json: object, version: int≥1, updated_at: date-time}`؛ **SettingsInput:** `{settings_json: object, expected_version?: int≥1}`.
- **Page:** `{id: uuid, slug: ^[a-z0-9-]{1,64}$, title: string 1..120, content_json: object, status: draft|published, version: int≥1, created_at, updated_at}`.
- **PageCreate:** `{slug, title, content_json}`؛ **PageUpdate:** `{title?, content_json?, status?, expected_version?}`.
- **TaskRequest:** `{request_text: string 5..8000, task_type?: site_change|content|publish_request, language?: fa}`.
- **Task:** `{id: uuid, task_type?, status: queued|claimed|in_progress|awaiting_review|done|failed, created_at, updated_at?}`.
- **TaskEvent:** `{id: uuid, event_type: string≤64, actor_type: user|agent|system, payload_redacted: object, created_at}`.
- **Preview:** `{release_id: uuid, version_no: int≥1, status: working|preview|published|archived, preview_url?: uri readOnly, expires_at?: date-time, noindex: true}` — `preview_url` فقط در پاسخ صدور توکن؛ Hash توکن هرگز برنمی‌گردد.
- **PageInfo:** `{next_cursor: string|null, has_more: boolean}`؛ پاکت لیست: `{data: T[], page: PageInfo}`.

## ۳. نمونه درخواست و پاسخ (غیرواقعی)

```json
POST /api/v1/sites
Idempotency-Key: demo-site-create-001
cookie: mve_session=<redacted>
X-CSRF-Token: <redacted>

{"name":"سایت نمونه","site_type":"corporate"}
```

```json
201 Created
{"site":{"id":"00000000-0000-4000-8000-000000000001","name":"سایت نمونه","site_type":"corporate","public_slug":"site-demo-1","status":"draft","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}}
```

```json
POST /api/v1/sites/{site_id}/requests
Idempotency-Key: demo-request-001

{"request_text":"متن نمونه غیرواقعی برای تغییر صفحه اصلی","task_type":"site_change","language":"fa"}
```

```json
202 Accepted
{"task":{"id":"00000000-0000-4000-8000-000000000002","task_type":"site_change","status":"queued","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}}
```

## ۴. قواعد امنیتی و انطباق

- ترتیب بررسی هر درخواست سایت‌محور: اعتبار نشست (401) → استخراج نقش از `site_members` برای `site_id` مسیر → بررسی نقش مجاز (403 برای عملیات غیرمجاز روی سایت مجاز، 404 برای نبود عضویت/منبع تا افشا نشود) → اعتبارسنجی ورودی (422) → Idempotency (409) → اجرا.
- `site_id` بدنه/Query هرگز جای مجوز نمی‌نشیند؛ IDOR با تغییر مسیر باید 404 بگیرد. توکن ایجنت یا کلید داخلی در این API پذیرفته نمی‌شود.
- `content_json` و `settings_json` فقط JSON ساختاریافته‌اند؛ HTML/JS خام مجاز نیست و خروجی با Escape پیش‌فرض و CSP سخت‌گیرانه ارائه می‌شود (T07).
- تمام تغییردهنده‌ها CSRF/Origin و کوکی `HttpOnly; Secure; SameSite=Lax` می‌خواهند؛ ورود نشست را rotate و خروج آن را باطل می‌کند (T06).
- پاسخ‌ها و لاگ‌ها داده حساس، شماره تماس، توکن خام یا Secret شامل نمی‌شوند؛ `payload_redacted` فقط داده پاک‌سازی‌شده است (T11).
