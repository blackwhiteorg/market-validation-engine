-- Private website-builder schema on Supabase Auth (issue #719).
-- Public site content stays in the repo. No users/passwords/sessions tables:
-- identity is auth.users; profiles.id references auth.users(id).
create extension if not exists pgcrypto;

create or replace function public.wb_touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end; $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  public_slug text not null unique check (public_slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name text not null check (char_length(name) between 1 and 80),
  site_type text not null check (site_type in ('corporate','catalog','shop')),
  status text not null default 'draft' check (status in ('draft','active','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint sites_id_site_key unique (id)
);
create index if not exists sites_owner_idx on public.sites (owner_id);
create index if not exists sites_status_idx on public.sites (status) where deleted_at is null;

create table if not exists public.site_members (
  site_id uuid not null references public.sites(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner','editor','viewer')),
  status text not null default 'active' check (status in ('active','removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (site_id, user_id)
);
create index if not exists site_members_user_idx on public.site_members (user_id, site_id);

create table if not exists public.site_settings (
  site_id uuid primary key references public.sites(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  version integer not null default 1 check (version >= 1),
  updated_at timestamptz not null default now()
);

create table if not exists public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  request_text text not null check (char_length(request_text) between 5 and 8000),
  task_type text not null default 'site_change' check (task_type in ('site_change','content','publish_request')),
  status text not null default 'queued' check (status in ('queued','waiting','claimed','in_progress','awaiting_review','ready-for-preview','needs-customer','published','partial','blocked','failed','done')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint agent_tasks_id_site_key unique (id, site_id)
);
create index if not exists agent_tasks_site_idx on public.agent_tasks (site_id, created_at desc);

create table if not exists public.task_events (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  task_id uuid not null references public.agent_tasks(id) on delete cascade,
  event_type text not null,
  actor_type text not null default 'system',
  payload_redacted jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists task_events_task_idx on public.task_events (task_id, created_at);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  public_ref text not null,
  status text not null default 'pending' check (status in ('pending','confirmed','preparing','fulfilled','cancelled')),
  total_amount numeric(12,2) not null default 0 check (total_amount >= 0),
  currency text not null default 'IRR' check (char_length(currency) = 3),
  customer_name text,
  customer_contact text,
  note text,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_id_site_key unique (id, site_id),
  constraint orders_site_public_ref_key unique (site_id, public_ref),
  constraint orders_site_idempotency_key unique (site_id, idempotency_key)
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null,
  order_id uuid not null,
  product_id uuid,
  title_snapshot text not null check (char_length(title_snapshot) between 1 and 200),
  quantity integer not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  created_at timestamptz not null default now(),
  constraint order_items_order_fk foreign key (order_id, site_id) references public.orders(id, site_id) on delete cascade
);
create index if not exists order_items_order_idx on public.order_items (order_id, site_id);

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  name text,
  contact text,
  message text,
  status text not null default 'new' check (status in ('new','contacted','qualified','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists leads_site_idx on public.leads (site_id, created_at desc);

create or replace function public.wb_is_member(p_site uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.site_members m
    where m.site_id = p_site and m.user_id = auth.uid() and m.status = 'active'
  );
$$;

create or replace function public.wb_has_role(p_site uuid, p_roles text[]) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.site_members m
    where m.site_id = p_site and m.user_id = auth.uid() and m.status = 'active' and m.role = any (p_roles)
  );
$$;
revoke all on function public.wb_is_member(uuid) from public, anon;
revoke all on function public.wb_has_role(uuid, text[]) from public, anon;
grant execute on function public.wb_is_member(uuid) to authenticated, service_role;
grant execute on function public.wb_has_role(uuid, text[]) to authenticated, service_role;

create or replace function public.wb_handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'display_name', ''))
  on conflict (id) do nothing;
  return new;
end; $$;
revoke all on function public.wb_handle_new_user() from public, anon, authenticated;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.wb_handle_new_user();

do $$
declare t text;
begin
  foreach t in array array['profiles','sites','site_members','site_settings','agent_tasks','task_events','orders','order_items','leads'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array array['profiles','sites','site_members','site_settings','agent_tasks','orders','leads'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.wb_touch_updated_at()', t, t);
  end loop;
end $$;

-- profiles: only the signed-in user can read/update/insert their own row.
create policy profiles_select_own on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_insert_own on public.profiles for insert to authenticated with check (id = auth.uid());
create policy profiles_update_own on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- sites: members read; only owners create/own; editors edit; owners delete.
create policy sites_select_member on public.sites for select to authenticated using (public.wb_is_member(id));
create policy sites_insert_owner on public.sites for insert to authenticated with check (owner_id = auth.uid());
create policy sites_update_editor on public.sites for update to authenticated using (public.wb_has_role(id, array['owner','editor'])) with check (public.wb_has_role(id, array['owner','editor']));
create policy sites_delete_owner on public.sites for delete to authenticated using (public.wb_has_role(id, array['owner']));

create policy site_members_select on public.site_members for select to authenticated using (public.wb_is_member(site_id) or user_id = auth.uid());
create policy site_members_insert_owner on public.site_members for insert to authenticated with check (public.wb_has_role(site_id, array['owner']));
create policy site_members_update_owner on public.site_members for update to authenticated using (public.wb_has_role(site_id, array['owner'])) with check (public.wb_has_role(site_id, array['owner']));
create policy site_members_delete_owner on public.site_members for delete to authenticated using (public.wb_has_role(site_id, array['owner']));

create policy site_settings_select on public.site_settings for select to authenticated using (public.wb_is_member(site_id));
create policy site_settings_insert on public.site_settings for insert to authenticated with check (public.wb_has_role(site_id, array['owner','editor']));
create policy site_settings_update on public.site_settings for update to authenticated using (public.wb_has_role(site_id, array['owner','editor'])) with check (public.wb_has_role(site_id, array['owner','editor']));
create policy site_settings_delete on public.site_settings for delete to authenticated using (public.wb_has_role(site_id, array['owner']));

create policy agent_tasks_select on public.agent_tasks for select to authenticated using (public.wb_is_member(site_id));
create policy agent_tasks_insert on public.agent_tasks for insert to authenticated with check (public.wb_has_role(site_id, array['owner','editor']));
create policy agent_tasks_update on public.agent_tasks for update to authenticated using (public.wb_has_role(site_id, array['owner','editor'])) with check (public.wb_has_role(site_id, array['owner','editor']));
create policy agent_tasks_delete on public.agent_tasks for delete to authenticated using (public.wb_has_role(site_id, array['owner']));

create policy task_events_select on public.task_events for select to authenticated using (public.wb_is_member(site_id));
create policy task_events_insert on public.task_events for insert to authenticated with check (public.wb_has_role(site_id, array['owner','editor']));
create policy task_events_delete on public.task_events for delete to authenticated using (public.wb_has_role(site_id, array['owner']));

create policy orders_select on public.orders for select to authenticated using (public.wb_is_member(site_id));
create policy orders_insert on public.orders for insert to authenticated with check (public.wb_has_role(site_id, array['owner','editor']));
create policy orders_update on public.orders for update to authenticated using (public.wb_has_role(site_id, array['owner','editor'])) with check (public.wb_has_role(site_id, array['owner','editor']));
create policy orders_delete on public.orders for delete to authenticated using (public.wb_has_role(site_id, array['owner']));

create policy order_items_select on public.order_items for select to authenticated using (public.wb_is_member(site_id));
create policy order_items_insert on public.order_items for insert to authenticated with check (public.wb_has_role(site_id, array['owner','editor']));
create policy order_items_update on public.order_items for update to authenticated using (public.wb_has_role(site_id, array['owner','editor'])) with check (public.wb_has_role(site_id, array['owner','editor']));
create policy order_items_delete on public.order_items for delete to authenticated using (public.wb_has_role(site_id, array['owner']));

create policy leads_select on public.leads for select to authenticated using (public.wb_is_member(site_id));
create policy leads_insert on public.leads for insert to authenticated with check (public.wb_has_role(site_id, array['owner','editor']));
create policy leads_update on public.leads for update to authenticated using (public.wb_has_role(site_id, array['owner','editor'])) with check (public.wb_has_role(site_id, array['owner','editor']));
create policy leads_delete on public.leads for delete to authenticated using (public.wb_has_role(site_id, array['owner']));
