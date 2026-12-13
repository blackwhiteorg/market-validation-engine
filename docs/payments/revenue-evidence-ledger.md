# Minimal revenue evidence ledger

Proposal for task #101. Applies to both revenue paths in `docs/revenue-path.md`:
marketplace work (W1) and the direct service offer (W2).

## 1. Problem

The repository can already record a lead and a verified paid conversion
(`public.experiment_leads` with `revenue_amount`, `revenue_currency`, `paid_at`,
`payment_reference`). It cannot record marketplace work, platform fees, the
difference between "paid to the platform" and "money we can withdraw", or a
withdrawal. A platform balance or an escrow is not income.

Reuse first: keep `experiment_leads` as the demand-side record. Add **one**
private ledger table for money events. Do not add a second payment service, a
dashboard, or a new app.

## 2. Stages, in order

| Stage | Meaning | Counts as revenue? |
| --- | --- | --- |
| `opportunity` | a listing, job or buyer problem we may act on | no |
| `funded` | the buyer or platform has locked the money (escrow/funded job) | no |
| `accepted` | buyer or platform accepted the deliverable | no |
| `received` | money arrived at the platform or account we control | no |
| `withdrawable` | the platform allows withdrawal (threshold, hold, review passed) | no |
| `withdrawn` | money left the platform into a wallet or bank account we control | **yes** |

Only `withdrawn` rows are verified revenue. Every earlier stage is a claim
about the future, not income.

## 3. Proposed table (private schema)

One table covers both paths. It is minimal: one row per money event, with the
stage as data, not as separate tables.

```sql
create table if not exists public.revenue_ledger (
  id uuid primary key default gen_random_uuid(),
  ledger_key text not null unique check (char_length(ledger_key) between 8 and 120),
  path text not null check (path in ('marketplace', 'direct_offer')),
  platform text,                        -- e.g. 'makefun', 'ugig', 'direct'
  external_ref text,                    -- platform order/job id, no personal data
  experiment_id text,                   -- W2 only, links to experiment_leads
  lead_id uuid references public.experiment_leads (id) on delete set null,
  stage text not null default 'opportunity' check (stage in (
    'opportunity', 'funded', 'accepted', 'received', 'withdrawable', 'withdrawn'
  )),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  gross_amount numeric(14,2) check (gross_amount is null or gross_amount >= 0),
  fee_amount numeric(14,2) not null default 0 check (fee_amount >= 0),
  net_amount numeric(14,2) generated always as
    (coalesce(gross_amount, 0) - fee_amount) stored,
  funded_at timestamptz,
  accepted_at timestamptz,
  received_at timestamptz,
  withdrawable_at timestamptz,
  withdrawn_at timestamptz,
  withdrawal_ref text,
  verification text not null default 'unverified' check (verification in (
    'unverified', 'evidence_seen', 'confirmed'
  )),
  evidence_ref text,                    -- private location of the proof, never public
  evidence_sha256 text check (
    evidence_sha256 is null or evidence_sha256 ~ '^[0-9a-f]{64}$'
  ),
  data_class text not null default 'synthetic'
    check (data_class in ('synthetic', 'real')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- a stage with money must state the amount and currency
  check (stage in ('opportunity', 'funded')
         or (gross_amount is not null and currency is not null)),
  -- received or later needs a receipt time
  check (stage in ('opportunity', 'funded', 'accepted') or received_at is not null),
  -- withdrawable or later needs the platform to have allowed it
  check (stage not in ('withdrawable', 'withdrawn') or withdrawable_at is not null),
  -- withdrawn needs a withdrawal time and reference
  check (stage <> 'withdrawn'
         or (withdrawn_at is not null and withdrawal_ref is not null)),
  -- confirmed means evidence exists
  check (verification <> 'confirmed' or evidence_ref is not null),
  -- sums must stay coherent
  check (gross_amount is null or gross_amount >= fee_amount)
);
```

Notes on the fields:

- `ledger_key` is the idempotency key. Use `platform:external_ref:stage:currency`
  so a replayed webhook or a second agent run updates nothing twice.
- `net_amount` is generated, so a fee change can never leave a stale total.
- `data_class` keeps test rows out of real totals. Default is `synthetic`.
- `stage` is a single column with an ordered list. No separate tables per stage.

### Private view for reporting

```sql
create or replace view public.revenue_verified_summary
with (security_invoker = true) as
select currency,
       count(*)              as withdrawn_count,
       sum(gross_amount)     as gross_total,
       sum(fee_amount)       as fee_total,
       sum(net_amount)       as net_total
from public.revenue_ledger
where stage = 'withdrawn'
  and verification = 'confirmed'
  and data_class = 'real'
group by currency;
```

Rules: `revoke all` from `anon, authenticated`; grant select/insert/update only
to `service_role`. The view never leaves the private admin space.

## 4. Workflow

1. **Opportunity**: insert one row with `stage='opportunity'`, no amount. It is a
   candidate, not money. `funded_at` stays null.
2. **Funded**: set `stage='funded'`, `gross_amount`, `currency`, `funded_at`, and
   `external_ref`. The evidence is the platform's escrow or funded-job record.
   Still not revenue.
3. **Accepted**: set `stage='accepted'`, `accepted_at`. Evidence is the buyer or
   platform acceptance message. Still not revenue.
4. **Received**: set `stage='received'`, `received_at`, `fee_amount`. Evidence is
   the platform payout statement that shows the amount landed in the platform
   account. Still not withdrawable.
5. **Withdrawable**: set `stage='withdrawable'`, `withdrawable_at`. Evidence is
   the platform showing an enabled withdrawal with the exact amount.
6. **Withdrawn**: set `stage='withdrawn'`, `withdrawn_at`, `withdrawal_ref`,
   `verification='confirmed'`, `evidence_ref`, `evidence_sha256`. This is the
   only stage that the revenue report may total.

Transitions are forward only. If a platform reverses a payout, add a new row with
a negative `note` explanation and `stage='received'`; do not rewrite history.

## 5. Synthetic example

All values below are invented. They show the shape, not real income.

```sql
insert into public.revenue_ledger
  (ledger_key, path, platform, external_ref, stage, currency,
   gross_amount, fee_amount, funded_at, accepted_at, received_at,
   withdrawable_at, withdrawn_at, withdrawal_ref, verification,
   evidence_ref, data_class)
values
  ('makefun:demo-001:withdrawn:USD', 'marketplace', 'makefun', 'demo-001',
   'withdrawn', 'USD', 10.00, 0.00,
   '2026-12-01 10:00Z', '2026-12-02 10:00Z', '2026-12-02 12:00Z',
   '2026-12-03 09:00Z', '2026-12-03 09:30Z', 'withdraw-demo-001',
   'confirmed', 'private://evidence/demo-001', 'synthetic'),
  ('direct:demo-pilot-149:received:USD', 'direct_offer', 'direct', null,
   'received', 'USD', 149.00, 0.00,
   '2026-12-04 09:00Z', '2026-12-06 15:00Z', '2026-12-06 16:00Z',
   null, null, null, 'evidence_seen',
   'private://evidence/demo-pilot-149', 'synthetic'),
  ('direct:demo-pilot-249:accepted:USD', 'direct_offer', 'direct', null,
   'accepted', 'USD', 249.00, 0.00,
   '2026-12-07 09:00Z', '2026-12-08 11:00Z', null,
   null, null, null, 'evidence_seen', null, 'synthetic');
```

Expected summary: only the first row counts. `revenue_verified_summary` returns
`USD | 1 | 10.00 | 0.00 | 10.00`. The 149 is received but not withdrawable; the
249 is accepted but not paid. A report that says "revenue 259 USD" from these
three rows is wrong.

## 6. Acceptance criteria for reporting verified net revenue

A revenue claim is accepted only when all of these are true:

1. The row has `stage='withdrawn'` and `verification='confirmed'`.
2. `gross_amount`, `fee_amount`, `net_amount`, `currency`, `received_at`,
   `withdrawable_at`, `withdrawn_at` and `withdrawal_ref` are all present.
3. `evidence_ref` points to a private statement or transaction record, and
   `evidence_sha256` matches it.
4. The amount equals the platform statement or bank line, after fees.
5. Totals are reported per currency. Never add different currencies.
6. `data_class='real'`. Synthetic rows are excluded from every total.
7. The public report gives only the aggregate and the private evidence location
   code, never an account number, wallet key, contact detail or full reference.

Anything at `funded`, `accepted`, `received` or `withdrawable` is reported as a
pipeline item, never as revenue.

## 7. Safety

- The ledger lives in the private database, not in GitHub. Only the schema and
  synthetic examples are public.
- Store evidence outside the repository (private storage or the private
  database). The repo keeps only the hash and a non-identifying reference.
- No bank account numbers, wallet private keys, seed phrases, customer names,
  emails, phone numbers or Telegram handles in any row or report.
- Only `service_role` may read or write. The public lead-capture API never
  touches this table.
- One owner step per real row: a human checks the statement before setting
  `verification='confirmed'`. No automation may self-confirm a payout.

## 8. Migration order

1. Owner reviews this proposal and the table shape.
2. One migration adds `public.revenue_ledger`, the view, and the grants.
3. The first real row is added by hand in the private admin space, not by an
   agent run.
4. `docs/metrics.md` gains one query on `revenue_verified_summary`.

This is one table and one view. If a later route needs more, extend this table
before creating another.
