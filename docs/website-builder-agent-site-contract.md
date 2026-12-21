# قرارداد اجرای درخواست سایت توسط ایجنت (API محصول ↔ Gateway و Skill فعلی)

**نوع سند:** طراحی فاز ۴ (BUILDER) — Issue #236 — تسک `builder-agent-site-contract`
**تاریخ:** 2026-12-15
**مبنا:** `docs/website-builder-plan.md` (بخش ۱۰، ۱۱)، `docs/multitenant-data-model.md` (بخش ۳ و ۴)، `docs/website-builder-panel-ux.md`، `.github/workflows/agent-report.yml`
**وضعیت:** طراحی و قرارداد؛ هیچ Gateway دوم، Skill دوم، توکن یا API واقعی ساخته نشد و هیچ داده مشتری وارد Issue یا گزارش نشد.

**به‌روزرسانی 2026-12-21 (#917، پیاده‌سازی #902):** endpointهای ایجنت‌محور و مسیر صدور Capability اکنون در `website-builder-api` پیاده‌سازی و مستقر شده‌اند؛ جزئیات قرارداد پیاده‌شده و شواهد زنده در بخش ۱۳ همین سند و بخش ۱۱ `docs/website-builder-api-contract.md` ثبت شده است.

## ۱. اصول سازگاری

- **یک Gateway، یک Skill:** از همان `agent-gateway` و همان `skills/agent-entrypoint/SKILL.md` استفاده می‌شود. Gateway فعلی بر اساس پیشوند `[AGENT-TASK]` در عنوان و بخش `Agent role` در بدنه کار می‌کند؛ بنابراین وظیفه BUILDER هم با همین قالب ساخته می‌شود و هیچ تغییر اجباری در Gateway یا Skill لازم نیست.
- **رفتار MARKET دست‌نخورده:** وظایف MARKET همان قالب و همان مسیر فعلی را دارند. تنها تفاوت، وجود نشانگرهای `[BUILDER]` و `MVE_SITE_REF` در وظایف سایت‌ساز است که برای وظایف MARKET غایب‌اند.
- **ایجنت مالک داده مشتری نیست:** متن اصلی مشتری، اطلاعات تماس، فایل‌های خصوصی و توکن‌ها از Issue، PR، Commit و گزارش بیرون می‌مانند و فقط در API محصول ذخیره می‌شوند.
- **دسترسی حداقلی:** ایجنت برای هر کار فقط یک Capability کوتاه‌عمر و محدود به همان `site_ref` و `task_key` دارد و به دیتابیس یا Secret دسترسی ندارد.

## ۲. فرمت Issue سازگار با Gateway فعلی

عنوان: `[AGENT-TASK] [BUILDER] <عنوان کوتاه و غیرحساس>`

نشانگرهای بدنه (ثابت و قابل جست‌وجو):

```text
## Agent role
builder-<role>
## Project type
BUILDER
## Task key
builder-<slug>
## Parent issue
#223
## Site reference
MVE_SITE_REF: site_<public_ref_غیرحساس>
## Depends on
- <task_key>
<!-- MVE_SITE_REF: site_<public_ref_غیرحساس> -->
<!-- MVE_TASK_KEY: builder-<slug> -->
```

قواعد محتوا:

- `site_ref` یک شناسه عمومی تصادفی و غیرقابل‌حدس (مثلاً `site_` + ۱۶ کاراکتر تصادفی) است که در API محصول به `site_id` داخلی نگاشت می‌شود؛ `site_id` داخلی، نام مشتری، ایمیل، دامنه اختصاصی و نشانی تماس در Issue نمی‌آید.
- متن اصلی درخواست مشتری در Issue نمی‌آید. فقط خلاصه فنی بازنویسی‌شده و بی‌نام (نوع تغییر، فایل‌ها یا محدوده) در Objective/Scope می‌آید. متن اصلی در API محصول با `task_id` نگه داشته می‌شود.
- `Scope`, `Deliverables`, `Acceptance criteria` و `Constraints` مثل وظایف فعلی و به زبان قابل فهم برای ایجنت نوشته می‌شوند، اما بدون هیچ داده شخصی یا Secret.
- `task_key` یکتا و با الگوی `builder-` شروع می‌شود؛ `depends_on` فقط `task_key`های معتبر را نام می‌برد.
- هیچ شماره تلفن، ایمیل، توکن، شناسه محرمانه یا محتوای آپلودی مشتری در عنوان یا بدنه Issue نیست.

## ۳. Capability محدود و قابل انقضا

ایجنت به‌جای توکن GitHub یا دسترسی دیتابیس، یک Capability موقت از API محصول می‌گیرد (نه از Issue و نه از Gateway):

- صدور: API محصول توکن تصادفی ۲۵۶ بیتی (۶۴ کاراکتر hex) با `site_ref`, `task_id`, `scopes`, `expires_at` (پیش‌فرض ۲۰ دقیقه، هم‌حواله مهلت Claim) صادر می‌کند و فقط `token_hash` (SHA-256) را ذخیره می‌کند (همسو با `agent_tokens` در مدل داده). در پیاده‌سازی فعلی (#902) صدور هنگام ثبت کار خودکار نیست؛ مالک یا ویرایشگر سایت پس از ساخته‌شدن تسک و اتصال آن به Issue عمومی، با نشست کاربری خود `POST /sites/{site_id}/tasks/{task_id}/capability` را صدا می‌زند و توکن خام را یک بار در پاسخ می‌گیرد (بخش ۱۳).
- تحویل: توکن خام فقط از مسیر API با احراز هویت Runtime به ایجنت داده می‌شود؛ در Issue، PR، گزارش، لاگ یا مسیر URL ذخیره نمی‌شود.
- Scopeها: `site:read`, `content:write`, `preview:create`, `task:progress` (حداقل لازم هر کار). هیچ Scope برای انتشار عمومی، تغییر نقش‌ها، حذف سایت، خواندن سایت دیگر یا مدیریت دامنه وجود ندارد.
- مرز: هر درخواست API باید `site_ref` و `task_id` توکن را با منبع درخواست تطبیق دهد؛ دسترسی به منبع سایت دیگر `403`/`404` بدون افشای وجود منبع است.
- انقضا و ابطال: توکن در پایان کار، پس از گزارش، با لغو مالک یا پس از `expires_at` باطل می‌شود؛ ابطال در `audit_events` ثبت می‌شود.
- محدودیت نرخ: سقف درخواست هر توکن برای جلوگیری از سوءاستفاده؛ عدد واقعی تا ساخت API تعیین نمی‌شود.

## ۴. توالی اجرا

```mermaid
sequenceDiagram
  participant U as مشتری (پنل)
  participant A as API محصول
  participant G as GitHub Issue / Gateway فعلی
  participant R as ایجنت (Skill فعلی)
  participant P as پیش‌نمایش (Storage خصوصی)

  U->>A: ثبت درخواست (متن اصلی در API می‌ماند)
  A->>A: ساخت task_id و site_ref و Capability کوتاه‌عمر
  A->>G: ساخت Issue با [AGENT-TASK] [BUILDER] و MVE_SITE_REF
  G->>R: Claim با Ticket و مهلت ۲۰ دقیقه
  R->>A: خواندن Scope و خلاصه کار با Capability
  R->>A: ثبت progress (mapped به وضعیت پنل)
  R->>A: نوشتن تغییر محتوا (content:write محدود به site_ref)
  A->>P: ساخت نسخه پیش‌نمایش و توکن خصوصی منقضی‌شدنی
  R->>G: Submit گزارش با شاهد بدون داده خصوصی
  G->>A: رویداد گزارش (بدون محتوای حساس)
  A->>U: نمایش وضعیت «آماده پیش‌نمایش» + لینک خصوصی
  U->>A: تأیید و انتشار
  A->>A: فعال‌سازی اتمیک نسخه جدید (پروتکل انتشار)
```

## ۵. نگاشت Progress به وضعیت پنل

| رویداد API (از ایجنت یا سیستم) | وضعیت فنی | متن پنل (طبق سند UX) |
|---|---|---|
| ثبت کار و ساخت Issue | `queued` | ثبت شد |
| Claim موفق Gateway | `claimed` | در حال ساخت |
| ثبت progress نوع «شروع/ادامه» | `in-progress` | در حال ساخت |
| ثبت تغییر محتوا | `in-progress` | در حال ساخت |
| ساخت پیش‌نمایش | `ready-for-preview` | آماده پیش‌نمایش |
| گزارش `needs-customer` | `needs-customer` | نیاز به پاسخ شما |
| گزارش ناقص | `partial` | ناقص انجام شد |
| گزارش متوقف | `blocked` | متوقف شد |
| انقضای Claim بدون گزارش | `waiting` | در انتظار |
| تأیید مشتری و انتشار | `published` | منتشر شد |

ایجنت فقط رویدادهای مجاز را با Capability ثبت می‌کند؛ نگاشت به متن فارسی و نمایش در پنل وظیفه API است، نه ایجنت. هیچ‌یک از وضعیت‌های فنی خام به مشتری نشان داده نمی‌شود.

## ۶. گزارش، Preview Artifact و تأیید

- گزارش باید شامل TASK، AGENT_UID، AGENT_ROLE، STATUS (`completed`/`partial`/`blocked`)، شاهد، محدودیت‌ها و موارد نامعلوم باشد و حق ندارد داده شخصی، توکن یا محتوای مشتری داشته باشد.
- ایجنت نسخه پیش‌نمایش را فقط از طریق API و با Scope `preview:create` می‌سازد. شناسه پیش‌نمایش (`preview_artifact_id`) و توکن خصوصی فقط در API و پنل زنده‌اند؛ در گزارش عمومی فقط شناسه غیرحساس یا ارجاع بدون توکن ثبت می‌شود.
- ایجنت هرگز منتشر نمی‌کند. انتشار فقط پس از تأیید صریح صاحب سایت در پنل و با پروتکل انتشار (`docs/website-builder-release-protocol.md`) انجام می‌شود.
- گزارش Gateway رویداد را به GitHub می‌فرستد؛ گردش گزارش فعلی و PR فقط‌گزارش بدون تغییر می‌ماند. API محصول رویداد را با `task_id` تطبیق و وضعیت پنل را به‌روز می‌کند.

## ۷. تسک فرعی و وابستگی

- هر گزارش حداکثر **دو** تسک فرعی در بلوک `AGENT_TASKS` با `schema_version: 3` می‌سازد؛ تعداد بیش از دو رد می‌شود.
- هر تسک فرعی: `title` با `[BUILDER]` شروع می‌شود، `role` معتبر، `task_key` یکتا، و `objective` شامل `Project type: BUILDER` است.
- `depends_on` فقط کلیدهای موجود یا هم‌زمان‌ساخته‌شده را نام می‌برد؛ وابستگی حل‌نشده یعنی تسک در حالت `waiting` می‌ماند.
- برای کارهای MARKET این قرارداد اعمال نمی‌شود؛ کلیدهای `builder-` با کلیدهای MARKET مخلوط نمی‌شوند.

## ۸. شکست، Retry، Timeout و Idempotency

- **Timeout:** Claim حداکثر ۲۰ دقیقه اعتبار دارد؛ اگر گزارش تا آن زمان نرسد، Claim باطل و کار به صف بازمی‌گردد. ایجنت باید پیش از دقیقه ۱۸ گزارش را بفرستد.
- **Retry:** خطای موقت شبکه یا 5xx با همان Ticket و همان گزارش تکرار می‌شود؛ پس از انقضای Ticket، تلاش دوباره با Claim تازه انجام می‌شود. تکرار نباید کار تکراری بسازد.
- **Idempotency:** هر عملیات نوشتن ایجنت کلید `idempotency_key` (مثلاً `task_id` + نوع تغییر) دارد؛ درخواست تکراری با همان کلید همان نتیجه را برمی‌گرداند و با محتوای متفاوت `409` می‌گیرد (همسو با `idempotency_keys` در مدل داده).
- **شکست ساخت یا خطای ایجنت:** گزارش `blocked` یا `partial` با دلیل پاک‌شده ثبت می‌شود؛ نسخه عمومی و پیش‌نمایش فعال تغییر نمی‌کنند.
- **Claim تکراری:** اگر دو ایجنت یک کار را بردارند، فقط یک Capability فعال می‌ماند و درخواست دوم `409` می‌گیرد؛ مالکیت بر اساس `token_hash` و `task_id` بررسی می‌شود.

## ۹. مرز داده خصوصی

در Issue، PR، Commit و گزارش هرگز نمی‌آید: متن اصلی درخواست مشتری، نام و ایمیل و شماره تماس، آدرس، پیوست‌های مشتری، توکن‌ها، `token_hash`، شناسه‌های داخلی حساس، محتوای رسانه و پیام خام خطای سرور. این داده‌ها فقط در API محصول با `site_id` و کنترل مالکیت ذخیره می‌شوند. Issue فقط `site_ref` غیرحساس، `task_key`، خلاصه بازنویسی‌شده و معیارهای پذیرش دارد.

## ۱۰. سازگاری با MARKET و آزمون‌ها

1. **MK-01:** یک وظیفه MARKET موجود بدون `[BUILDER]` و بدون `MVE_SITE_REF` باید مانند قبل Claim و پردازش شود و رفتار Gateway تغییر نکند.
2. **BD-01:** وظیفه BUILDER با قالب بخش ۲ باید Claim شود و `site_ref` و `task_key` درست استخراج شوند.
3. **CP-01:** توکن Capability سایت A نباید به سایت B یا کار دیگر دسترسی بدهد (`403`/`404`).
4. **CP-02:** توکن منقضی یا باطل‌شده رد شود.
5. **PR-01:** بازرسی Issue و گزارش نباید داده شخصی یا توکن پیدا کند.
6. **ID-01:** ارسال دوباره همان گزارش یا همان نوشتن با همان کلید idempotency نباید رکورد تکراری بسازد.
7. **CH-01:** گزارش با سه تسک فرعی رد شود؛ با دو تسک پذیرفته شود.

آزمون‌های واقعی اجرا نشده‌اند چون API محصول وجود ندارد؛ این‌ها طرح‌اند.

## ۱۱. موارد نامعلوم

- مسیر دقیق تحویل Capability به Runtime ایجنت (متغیر محیطی، پاسخ API یا کانال امن دیگر) به قابلیت‌های Runtime موجود بستگی دارد و هنوز انتخاب نشده است.
- سیاست دقیق سقف نرخ و طول عمر Capability برای کارهای طولانی‌تر از ۲۰ دقیقه نیاز به تصمیم مالک دارد.
- سطح دقیق خلاصه‌سازی خودکار متن مشتری برای Issue (چه کسی و با چه ابزاری) هنوز طراحی نشده است.
- تغییر اجباری Gateway برای تشخیص `[BUILDER]` لازم نیست، اما فیلتر برچسب `project:builder` تا زمان تغییر Gateway فقط نظم انسانی است و ادعای اعمال امنیتی نمی‌شود.

## ۱۲. وضعیت معیارهای پذیرش

| معیار | وضعیت | شاهد |
|---|---|---|
| Gateway دوم یا Skill دوم لازم نباشد مگر شواهد ضرورت | برآورده در طرح | بخش ۱ و ۲؛ همان `[AGENT-TASK]` و `Agent role` و نشانگرهای بدنه |
| هیچ داده شخصی در Issue یا PR قرار نگیرد | برآورده در طرح | بخش ۲، ۶ و ۹؛ `site_ref` غیرحساس و مرز داده خصوصی |
| ایجنت فقط محدوده site/task مجاز را ببیند | برآورده در طرح | بخش ۳؛ Capability با Scope محدود، انقضا و ابطال |
| رفتار MARKET در تست سازگاری حفظ شود | برآورده در طرح | بخش ۱، ۸ و ۱۰؛ آزمون MK-01 و نبود وابستگی به نشانگرهای BUILDER |

## ۱۳. قرارداد پیاده‌سازی‌شدهٔ endpointها و صدور Capability (به‌روزرسانی #917)

این بخش خلاصهٔ عملیاتی پیاده‌سازی #902 در `supabase/functions/website-builder-api/index.ts` است؛ جزئیات کامل خطاها، اعتبارسنجی و شواهد زنده در بخش ۱۱ `docs/website-builder-api-contract.md` آمده است.

### ۱۳.۱ صدور Capability توسط مالک/ویرایشگر
- مسیر: `POST /sites/{site_id}/tasks/{task_id}/capability` با `Authorization: Bearer <access_token>` (Supabase Auth) و `apikey`؛ فقط `owner` یا `editor` مجاز است (`403 forbidden` برای بقیه؛ `404 not_found` برای سایت/تسک ناموجود).
- پیش‌شرط: تسک باید `site_ref` و `task_key` متصل به Issue عمومی داشته باشد؛ وگرنه `409 conflict`.
- بدنه اختیاری: `scopes` (پیش‌فرض هر چهار scope: `site:read`, `task:progress`, `content:write`, `preview:create`) و `ttl_seconds` (عدد صحیح ۱ تا ۱۲۰۰؛ پیش‌فرض ۱۲۰۰). خطای اعتبارسنجی → `422 validation_failed`.
- پاسخ `201 {"ok":true,"capability":{"token":"<redacted>","token_type":"Bearer","site_ref":...,"task_key":...,"scopes":[...],"expires_at":"..."}}`. فقط `sha256(token)` در RPC `wb_agent_issue_capability` ذخیره می‌شود؛ توکن خام فقط یک بار برگردانده می‌شود و نباید در Issue، PR، گزارش، Commit، URL یا لاگ قرار بگیرد.

### ۱۳.۲ چهار مسیر ایجنت‌محور
پایه: `/agent/sites/{site_ref}/tasks/{task_key}/request|progress|content|preview`؛ این شاخه پیش از دروازه توکن Supabase Auth اجرا می‌شود و فقط Capability می‌خواهد:
- `GET .../request` (scope `site:read`) → RPC `wb_agent_task_read`؛ پاسخ پیش‌فرض `200`.
- `POST .../progress` (scope `task:progress`، `Idempotency-Key` اجباری) با `{"status","summary"}`؛ وضعیت‌های مجاز: `in_progress`, `ready-for-preview`, `needs-customer`, `partial`, `blocked` (و `in-progress` که به `in_progress` نگاشت می‌شود)؛ RPC `wb_agent_task_progress`.
- `POST .../content` (scope `content:write`، `Idempotency-Key` اجباری) با `{"pages":[{slug,title,content_json}]}` (۱ تا ۲۰ صفحه) → RPC `wb_agent_task_write_content`؛ هرگز منتشر نمی‌کند (`published:false`).
- `POST .../preview` (scope `preview:create`، `Idempotency-Key` اجباری) با `ttl_seconds` اختیاری (حداکثر ۷ روز) → RPC `wb_agent_task_create_preview`؛ پاسخ پیش‌فرض `201` و پیش‌نمایش باید `noindex:true` و `published:false` باشد.

### ۱۳.۳ اعتبارسنجی و خطاهای کلیدی
- `site_ref` باید `^site_[a-z0-9]{16}$` و `task_key` باید `^builder-[a-z0-9-]{3,60}$` باشد؛ مسیر/متد/action نامعتبر → `404 not_found`.
- Capability باید ۶۴ کاراکتر hex کوچک در هدر `Authorization: Bearer` باشد؛ نبود/فرمت نامعتبر → `401 unauthenticated` (`invalid capability token`).
- نبود `Idempotency-Key` در سه مسیر نوشتن → `400 invalid_request`؛ بدنه نامعتبر → `400` یا `422 validation_failed`.
- خطاهای RPC نگاشت می‌شوند: `token_expired`/`token_revoked` → `401`؛ `forbidden`/`insufficient_scope` → `403`؛ `not_found` → `404`؛ `idempotency_conflict` → `409`؛ `validation_failed` → `422`؛ `rate_limited` → `429`؛ RPC مستقرنشده (`PGRST202`/404) → `503 agent_api_unavailable`.

### ۱۳.۴ وضعیت راستی‌آزمایی (2026-12-21)
- **تأییدشده زنده (بدون توکن واقعی):** `health=200`؛ مسیر/`site_ref` نامعتبر `404`؛ Capability نامعتبر (کوتاه یا 64-hex جعلی) `401`؛ نبود `Idempotency-Key` `400`؛ `ttl_seconds:0` → `400`؛ `pages:[]` → `422`؛ صدور Capability بدون نشست → `401 authentication required`.
- **تأییدنشده زنده:** صدور Capability با نشست واقعی کاربر و اجرای کامل `request→progress→content→preview` با Capability معتبر؛ این گام به مالک/ویرایشگر سایت نیاز دارد. آزمون‌های آفلاین مرتبط: `website-builder/tests/agent-task-endpoints.test.mjs` و سناریوی اختیاری `tests/website-builder-live-smoke.mjs`.
- **شکاف شناخته‌شده:** سند بخش ۳ (طراحی اولیه) صدور خودکار هنگام ثبت کار را توصیف می‌کرد؛ پیاده‌سازی فعلی صدور را از مسیر صریح مالک/ویرایشگر انجام می‌دهد (بند ۱۳.۱).
