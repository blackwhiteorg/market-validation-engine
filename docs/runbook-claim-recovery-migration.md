# Runbook: بازیابی Claim برای Issueهای بازگشته به صف

این سند پیشنهاد تغییر محافظت‌شده برای Issue #609 است. هیچ Migration، Gateway یا اسکریپتی از این سند به‌صورت خودکار اعمال نشده و باید از طریق Pull Request مستقل و تأیید مالک انجام شود.

## علت ریشه‌ای (شواهد واقعی)

1. در `supabase/migrations/20261216170546_claim_uid_collision_guard.sql` تابع `public.agent_try_claim_any` روی `on conflict (issue_number) do update` فقط ردیف‌هایی را مجاز می‌داند که `status in ('claimed', 'delivering', 'expired')` باشند. ردیف `submitted` هرگز قابل بازنویسی نیست.
2. `scripts/apply_agent_change.py` (تابع `recover_failed_issue`) پس از شکست Apply، همان Issue را با `status:ready` و `open` به صف برمی‌گرداند؛ اما هیچ تابع یا اسکریپتی ردیف `agent_gateway.claims` را از `submitted` خارج نمی‌کند.
3. `supabase/functions/agent-gateway/index.ts` در Claim فقط Issueهای باز را به RPC می‌دهد. وقتی همهٔ کاندیدها ردیف `submitted` داشته باشند، RPC صفر ردیف برمی‌گرداند و Gateway پاسخ `no_task` می‌دهد.
4. مشاهدهٔ مستقیم در 2026-12-17T07:12:54Z: Issue #572 با `status:ready` و `open` وجود داشت و Claim با همان `agent_uid` پاسخ `no_task` داد. پس از ساخت تسک تازه #608 (بدون ردیف قبلی)، Claim در 07:16Z موفق شد؛ این با قفل ماندن ردیف `submitted` سازگار است. ردیف‌های دیتابیس مستقیماً قابل مشاهده نیستند و این استنباط از رفتار Gateway است، نه کوئری Production.

## تغییر پیشنهادی (PR مستقل)

- فایل جدید: `supabase/migrations/20261217073000_claim_recovery_for_requeued_issues.sql`
- فایل جدید: `tests/test_claim_recovery_migration.py`
- بدون تغییر Gateway یا Publisher. تابع با `create or replace function` جایگزین می‌شود و Gateway فعلی بدون Deploy دوباره از همان RPC استفاده می‌کند.

### قاعدهٔ امنیتی

- `claimed` فقط وقتی آزاد می‌شود که Lease منقضی شده باشد (مثل قبل).
- `delivering` فقط وقتی آزاد می‌شود که Lease منقضی شده باشد؛ تحویل فعال محفوظ است.
- `expired` مثل قبل قابل Claim است.
- `submitted` فقط وقتی قابل Claim است که `submitted_at` از ۱۵ دقیقه قدیمی‌تر باشد. این مهلت از سرقت گزارش تازه‌ارسال‌شده پیش از تغییر برچسب Issue به `status:in-progress` توسط `publish_agent_report.py` جلوگیری می‌کند. هزینهٔ آن تأخیر حداکثر ۱۵ دقیقه‌ای در بازیابی تسک پس از Apply ناموفق است.
- ایندکس یکتای `claims_agent_active_uid_idx` و هندلر `unique_violation` بدون تغییر حفظ می‌شوند.

### Migration

```sql
-- Allow a task whose report apply failed and whose Issue returned to status:ready
-- to be claimed again. A successful report submission leaves claims.status =
-- 'submitted'; apply_agent_change.py requeues the Issue on failure but does not
-- reset that row, so agent_try_claim_any previously skipped it forever.
--
-- Safety rules preserved:
--   * active claimed leases remain locked;
--   * active delivering rows remain protected until their lease expires;
--   * a submitted row is only reusable after a 15-minute grace period so the
--     just-submitted report cannot be stolen while publish_agent_report.py is
--     still switching the Issue to status:in-progress.
--   * one active claim per agent is still enforced by the partial unique index
--     claims_agent_active_uid_idx and the existing unique_violation handler.

create or replace function public.agent_try_claim_any(
  p_issue_numbers integer[],
  p_agent_uid uuid,
  p_ticket_hash text,
  p_lease_expires_at timestamptz
)
returns table (claimed_issue_number integer, claim_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_issue_number integer;
  v_claim_id uuid;
  v_constraint_name text;
begin
  if p_issue_numbers is null
     or coalesce(pg_catalog.cardinality(p_issue_numbers), 0) < 1
     or pg_catalog.cardinality(p_issue_numbers) > 100
     or p_agent_uid is null
     or p_ticket_hash is null or length(p_ticket_hash) <> 64
     or p_lease_expires_at <= pg_catalog.clock_timestamp()
     or p_lease_expires_at > pg_catalog.clock_timestamp() + interval '21 minutes' then
    raise exception 'invalid batch claim arguments';
  end if;

  -- A claimed row whose lease expired must no longer hold the agent UID lock,
  -- even when the next invocation is trying a different Issue.
  update agent_gateway.claims
  set status = 'expired',
      updated_at = pg_catalog.clock_timestamp()
  where status = 'claimed'
    and lease_expires_at <= pg_catalog.clock_timestamp();

  for v_issue_number in
    select candidate.issue_number
    from pg_catalog.unnest(p_issue_numbers) with ordinality as candidate(issue_number, ord)
    where candidate.issue_number is not null and candidate.issue_number > 0
    group by candidate.issue_number
    order by min(candidate.ord)
  loop
    v_claim_id := null;

    begin
      insert into agent_gateway.claims (
        issue_number, agent_uid, capability_hash, lease_expires_at,
        status, report_sha256, created_at, updated_at, submitted_at
      )
      values (
        v_issue_number, p_agent_uid, p_ticket_hash, p_lease_expires_at,
        'claimed', null, pg_catalog.now(), pg_catalog.now(), null
      )
      on conflict (issue_number) do update
        set claim_id = pg_catalog.gen_random_uuid(),
            agent_uid = excluded.agent_uid,
            capability_hash = excluded.capability_hash,
            lease_expires_at = excluded.lease_expires_at,
            status = 'claimed',
            report_sha256 = null,
            created_at = pg_catalog.now(),
            updated_at = pg_catalog.now(),
            submitted_at = null
        where agent_gateway.claims.status = 'expired'
           or (
             agent_gateway.claims.status in ('claimed', 'delivering')
             and agent_gateway.claims.lease_expires_at <= pg_catalog.clock_timestamp()
           )
           or (
             agent_gateway.claims.status = 'submitted'
             and agent_gateway.claims.submitted_at is not null
             and agent_gateway.claims.submitted_at
                 <= pg_catalog.clock_timestamp() - interval '15 minutes'
           )
      returning agent_gateway.claims.claim_id into v_claim_id;
    exception
      when unique_violation then
        get stacked diagnostics v_constraint_name = constraint_name;
        if v_constraint_name = 'claims_agent_active_uid_idx' then
          -- Another concurrent request for this same agent already won a claim.
          -- Returning no row makes the Gateway respond with its normal no_task.
          return;
        end if;
        raise;
    end;

    if v_claim_id is not null then
      return query select v_issue_number, v_claim_id;
      return;
    end if;
  end loop;

  return;
end;
$$;

revoke all on function public.agent_try_claim_any(integer[], uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.agent_try_claim_any(integer[], uuid, text, timestamptz)
  to service_role;
```

### تست Regression

فایل `tests/test_claim_recovery_migration.py` در گزارش Issue #609 به‌طور کامل آمده است. این تست contract ساختاری Migration را می‌سنجد و تضمین می‌کند:

- ردیف `submitted` فقط با شرط `submitted_at <= clock_timestamp() - interval '15 minutes'` قابل Claim باشد؛
- `claimed` و `delivering` فقط با Lease منقضی قابل بازنویسی باشند؛
- هندلر `unique_violation` برای `claims_agent_active_uid_idx` و مجوز فقط `service_role` حفظ شوند؛
- `submitted` هرگز به‌صورت بدون شرط در فهرست statusهای مجاز نیاید.

اجرای محلی پیشنهادی: `python3 -m unittest tests.test_claim_recovery_migration -v` (در محیط آفلاین این اجرا PostgreSQL در دسترس نبود؛ تست SQL واقعی باید در تراکنش روی دیتابیس اجرا شود).

تست‌ها contract آماری/ساختاری SQL را می‌سنجند زیرا در محیط آفلاین این اجرا PostgreSQL در دسترس نبود. پیش از اعمال Production، موارد SQL زیر را حتماً در یک تراکنش اجرا و سپس Rollback کنید.

### راستی‌آزمایی SQL روی دیتابیس (در تراکنش)

```sql
begin;
insert into agent_gateway.claims
  (issue_number, agent_uid, capability_hash, lease_expires_at, status, report_sha256, created_at, updated_at, submitted_at)
values
  (2147483001, '11111111-1111-4111-8111-111111111111', repeat('a', 64), now() + interval '15 minutes', 'delivering', null, now(), now(), null),
  (2147483002, '22222222-2222-4222-8222-222222222222', repeat('b', 64), now() + interval '15 minutes', 'submitted', repeat('c', 64), now(), now(), now()),
  (2147483003, '33333333-3333-4333-8333-333333333333', repeat('c', 64), now() + interval '15 minutes', 'submitted', repeat('d', 64), now(), now(), now() - interval '16 minutes');
select count(*) from public.agent_try_claim_any(array[2147483001], '44444444-4444-4444-8444-444444444444'::uuid, repeat('d', 64), now() + interval '15 minutes'); -- expected 0 (active delivering)
select count(*) from public.agent_try_claim_any(array[2147483002], '55555555-5555-4555-8555-555555555555'::uuid, repeat('e', 64), now() + interval '15 minutes'); -- expected 0 (fresh submitted)
select count(*) from public.agent_try_claim_any(array[2147483003], '66666666-6666-4666-8666-666666666666'::uuid, repeat('f', 64), now() + interval '15 minutes'); -- expected 1 (old submitted reclaimed)
select status, agent_uid from agent_gateway.claims where issue_number = 2147483003; -- expected claimed by new agent
rollback;
```

### مراحل اعمال توسط مالک

1. شاخهٔ جدید از `main` بسازید و دو فایل بالا را اضافه کنید.
2. `python3 -m py_compile tests/test_claim_recovery_migration.py` و `python3 -m unittest tests.test_claim_recovery_migration -v` را اجرا کنید.
3. Pull Request مستقل با تحلیل امنیتی و Rollback باز کنید و تأیید مالک بگیرید.
4. پس از Merge، Migration را با ابزار Migration مجاز Supabase اعمال کنید و بلوک SQL بالا را قبل از ترافیک واقعی تست کنید.
5. سپس روی یک Issue تازه که Apply آن قبلاً شکست خورده (حداقل ۱۵ دقیقه از `submitted_at` گذشته) Claim واقعی بگیرید و نتیجه را ثبت کنید.

### Rollback

فقط بدنهٔ قبلی تابع را از `supabase/migrations/20261216170546_claim_uid_collision_guard.sql` دوباره با `create or replace function` اعمال کنید. هیچ داده‌ای حذف نمی‌شود و مجوزهای `revoke`/`grant` همان Migration فعلی باقی می‌مانند. Rollback باعث می‌شود ردیف‌های `submitted` بازگشته به صف دوباره قفل شوند؛ بنابراین فقط در صورت بروز مشکل امنیتی استفاده شود.

## تحلیل امنیتی و محدودیت‌ها

- تابع `security definer` با `set search_path = ''` و تمام ارجاعات schema-qualified باقی می‌ماند؛ مجوز اجرا فقط برای `service_role` است.
- مهاجم بدون `service_role` نمی‌تواند تابع را صدا بزند. ورودی‌ها همان اعتبارسنجی قبلی (طول آرایه، UUID، هش ۶۴ کاراکتری و سقف Lease 21 دقیقه) را دارند.
- مهلت ۱۵ دقیقه‌ای یک محافظ زمانی است، نه سیگنال قطعی از Workflow. اگر می‌خواهید آزادسازی فوری باشد، گام بعدی افزودن RPC صریح آزادسازی در مسیر `recover_failed_issue` است که در تسک پیگیری تعریف شده است.
- ردیف‌های `submitted` تازه در صورت وجود ردیف فعال دیگر برای همان `agent_uid` باعث `unique_violation` و پاسخ امن `no_task` می‌شوند.

## وضعیت GitHub Actions (شواهد عمومی)

- آخرین اجرای پیش از وقفه: `49964785983` در `2026-12-17T03:06:15Z` (Pull Request برای PR تسک #592) با نتیجه `failure` و بدون Job ثبت‌شده؛ دو اجرای مشابه `49964519261` در 03:04:24Z و `49964336444` در 03:03:06Z.
- اولین اجرای بعدی: `49996484262` در `2026-12-17T06:58:17Z` با `repository_dispatch` و نتیجه `success`؛ اجراهای 07:06، 07:08، 07:12، 07:13، 07:16 و 07:17 نیز موفق‌اند. بنابراین Actions در زمان تهیهٔ این گزارش فعال است و «توقف کامل» مشاهده نمی‌شود.
- اجرای زمان‌بندی‌شدهٔ `49961871020` در 02:45:01Z موفق بود، ولی بین 03:06Z و 06:58Z هیچ اجرای زمان‌بندی‌شده‌ای در API عمومی دیده نمی‌شود؛ این با محدودیت/تعویق Cron گیت‌هاب یا نبود Trigger سازگار است و از داخل مخزن قابل رفع نیست.
- اجراهای `pull_request` مربوط به PRهای `[AGENT-APPLY]` با نتیجه `failure` و `total_count=0` ثبت شده‌اند، در حالی که Apply محلی همان تغییرات موفق و Merge شده است. این ناسازگاری باید توسط مالک در تنظیمات Actions بررسی شود؛ عامل آن از API عمومی قابل اثبات نیست.

## وضعیت برچسب‌های متناقض (Snapshot)

| Issue | وضعیت باز/بسته | برچسب‌ها | مسیر بازیابی |
|---|---|---|---|
| #574 | open | `status:in-progress`, `status:ready` | حذف `status:in-progress` توسط Workflow/مالک؛ Gateway به‌خاطر برچسب in-progress آن را رد می‌کند |
| #578 | open | `status:in-progress`, `status:ready` | همان |
| #581 | open | `status:in-progress`, `status:ready` | همان |
| #531 | open | `status:in-progress` | بررسی مالک؛ بدون `status:ready` کاندید نیست |
| #546 | open | `status:in-progress` | همان |
| #598 | closed | `status:done`, `status:ready` | بسته است و کاندید نمی‌شود؛ برچسب کهنه پاک شود |
| #572 | open | `status:ready` | پس از اعمال Migration و گذشت مهلت، Claim مجدد ممکن می‌شود |
