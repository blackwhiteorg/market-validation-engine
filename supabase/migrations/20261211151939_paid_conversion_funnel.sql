-- Record verified paid conversions and expose private funnel aggregates.
alter table public.experiment_leads
  add column if not exists revenue_amount numeric(14,2),
  add column if not exists revenue_currency text,
  add column if not exists paid_at timestamptz,
  add column if not exists payment_reference text;

alter table public.experiment_leads
  drop constraint if exists experiment_leads_revenue_currency_check;
alter table public.experiment_leads
  add constraint experiment_leads_revenue_currency_check
  check (revenue_currency is null or revenue_currency ~ '^[A-Z]{3}$');

alter table public.experiment_leads
  drop constraint if exists experiment_leads_payment_reference_check;
alter table public.experiment_leads
  add constraint experiment_leads_payment_reference_check
  check (payment_reference is null or length(btrim(payment_reference)) between 3 and 200);

alter table public.experiment_leads
  drop constraint if exists experiment_leads_customer_requires_verified_payment_check;
alter table public.experiment_leads
  add constraint experiment_leads_customer_requires_verified_payment_check
  check (
    status <> 'customer'
    or (
      revenue_amount is not null and revenue_amount > 0
      and revenue_currency ~ '^[A-Z]{3}$'
      and paid_at is not null
      and payment_reference is not null
      and length(btrim(payment_reference)) between 3 and 200
    )
  );

alter table public.experiment_leads
  drop constraint if exists experiment_leads_contact_method_check;
alter table public.experiment_leads
  add constraint experiment_leads_contact_method_check
  check (contact_method in ('email', 'telegram'));

create or replace view public.experiment_funnel_summary
with (security_invoker = true)
as
with experiments as (
  select experiment_id from public.experiment_events
  union
  select experiment_id from public.experiment_leads
),
event_counts as (
  select
    experiment_id,
    count(*) filter (where event_type = 'page_view') as page_views,
    count(*) filter (where event_type = 'cta_click') as cta_clicks,
    count(*) filter (where event_type = 'lead_form_view') as lead_form_views,
    count(*) filter (where event_type = 'lead_submit') as lead_submits
  from public.experiment_events
  group by experiment_id
),
lead_counts as (
  select
    experiment_id,
    count(*) as total_leads,
    count(*) filter (where status = 'qualified') as qualified_leads,
    count(*) filter (where intent = 'demo') as demo_requests,
    count(*) filter (where intent = 'pilot') as pilot_requests,
    count(*) filter (where status = 'customer') as paid_customers
  from public.experiment_leads
  group by experiment_id
),
revenue as (
  select experiment_id, jsonb_object_agg(revenue_currency, total_amount) as paid_revenue_by_currency
  from (
    select experiment_id, revenue_currency, sum(revenue_amount) as total_amount
    from public.experiment_leads
    where status = 'customer'
    group by experiment_id, revenue_currency
  ) grouped_revenue
  group by experiment_id
)
select
  experiments.experiment_id,
  coalesce(event_counts.page_views, 0) as page_views,
  coalesce(event_counts.cta_clicks, 0) as cta_clicks,
  coalesce(event_counts.lead_form_views, 0) as lead_form_views,
  coalesce(event_counts.lead_submits, 0) as lead_submits,
  coalesce(lead_counts.total_leads, 0) as total_leads,
  coalesce(lead_counts.qualified_leads, 0) as qualified_leads,
  coalesce(lead_counts.demo_requests, 0) as demo_requests,
  coalesce(lead_counts.pilot_requests, 0) as pilot_requests,
  coalesce(lead_counts.paid_customers, 0) as paid_customers,
  coalesce(revenue.paid_revenue_by_currency, '{}'::jsonb) as paid_revenue_by_currency
from experiments
left join event_counts using (experiment_id)
left join lead_counts using (experiment_id)
left join revenue using (experiment_id);

revoke all on public.experiment_funnel_summary from anon, authenticated;
grant select on public.experiment_funnel_summary to service_role;
