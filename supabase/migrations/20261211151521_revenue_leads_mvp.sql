-- Revenue validation MVP: private event and opt-in lead storage.
create table if not exists public.experiment_events (
  id bigint generated always as identity primary key,
  experiment_id text not null check (experiment_id ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
  event_type text not null check (event_type in (
    'page_view', 'cta_click', 'lead_form_view', 'lead_submit',
    'demo_requested', 'pilot_requested', 'conversion'
  )),
  session_id uuid,
  country_code text,
  language text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  page_path text,
  created_at timestamptz not null default now()
);

create index if not exists experiment_events_experiment_created_idx
  on public.experiment_events (experiment_id, created_at desc);
create index if not exists experiment_events_type_created_idx
  on public.experiment_events (event_type, created_at desc);

create table if not exists public.experiment_leads (
  id uuid primary key default gen_random_uuid(),
  idempotency_key uuid not null unique,
  experiment_id text not null check (experiment_id ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
  country_code text,
  language text,
  contact_method text not null check (contact_method in ('email', 'telegram', 'phone')),
  contact_value text not null check (length(contact_value) between 3 and 320),
  contact_name text,
  need_description text,
  intent text not null check (intent in ('contact', 'demo', 'pilot')),
  consent boolean not null check (consent = true),
  consent_version text not null default 'lead-contact-v1',
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  page_path text,
  status text not null default 'new' check (status in (
    'new', 'engaged', 'qualified', 'demo_requested', 'pilot_requested',
    'customer', 'lost', 'opted_out'
  )),
  created_at timestamptz not null default now()
);

create index if not exists experiment_leads_experiment_created_idx
  on public.experiment_leads (experiment_id, created_at desc);
create index if not exists experiment_leads_status_created_idx
  on public.experiment_leads (status, created_at desc);

alter table public.experiment_events enable row level security;
alter table public.experiment_leads enable row level security;

-- No public browser reads or direct writes. Only the server-side Edge Function
-- uses the Supabase service key; the key is never shipped to a landing page.
revoke all on table public.experiment_events from anon, authenticated;
revoke all on table public.experiment_leads from anon, authenticated;
grant select, insert on table public.experiment_events to service_role;
grant select, insert on table public.experiment_leads to service_role;
grant usage, select on sequence public.experiment_events_id_seq to service_role;
