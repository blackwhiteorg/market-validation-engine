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
  task_id uuid not null,
  event_type text not null,
  actor_type text not null default 'system',
  payload_redacted jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint task_events_task_site_fk foreign key (task_id, site_id) references public.agent_tasks(id, site_id) on delete cascade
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

-- sites: members read; only owners create/own/update/delete (docs/website-builder-auth-authorization.md).
create policy sites_select_member on public.sites for select to authenticated using (public.wb_is_member(id));
create policy sites_insert_owner on public.sites for insert to authenticated with check (owner_id = auth.uid());
create policy sites_update_owner on public.sites for update to authenticated using (public.wb_has_role(id, array['owner'])) with check (public.wb_has_role(id, array['owner']));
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

-- Owner membership + default settings row are created atomically with the site (#684).
create or replace function public.wb_sites_bootstrap() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.site_members (site_id, user_id, role, status)
  values (new.id, new.owner_id, 'owner', 'active')
  on conflict (site_id, user_id) do update set role = 'owner', status = 'active';
  insert into public.site_settings (site_id, settings, version)
  values (new.id, '{}'::jsonb, 1)
  on conflict (site_id) do nothing;
  return new;
end; $$;
revoke all on function public.wb_sites_bootstrap() from public, anon, authenticated;
drop trigger if exists sites_bootstrap on public.sites;
create trigger sites_bootstrap after insert on public.sites
for each row execute function public.wb_sites_bootstrap();

-- Guest order creation: anon executes only this security-definer function (active sites, insert-only).
create or replace function public.wb_create_public_order(
  p_public_slug text,
  p_items jsonb,
  p_customer_name text default null,
  p_customer_contact text default null,
  p_note text default null,
  p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_site_id uuid;
  v_order public.orders%rowtype;
  v_item jsonb;
  v_title text;
  v_qty numeric;
  v_price numeric(12,2);
  v_total numeric := 0;
  v_name text := nullif(btrim(coalesce(p_customer_name, '')), '');
  v_contact text := nullif(btrim(coalesce(p_customer_contact, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_idem text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
  if p_public_slug is null or p_public_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise exception 'validation_failed: slug' using errcode = '22023';
  end if;
  select s.id into v_site_id from public.sites s
  where s.public_slug = p_public_slug and s.status = 'active' and s.deleted_at is null limit 1;
  if v_site_id is null then
    raise exception 'site_not_found' using errcode = 'P0002';
  end if;
  if v_name is not null and char_length(v_name) > 120 then raise exception 'validation_failed: customer_name' using errcode = '22023'; end if;
  if v_contact is not null and char_length(v_contact) > 200 then raise exception 'validation_failed: customer_contact' using errcode = '22023'; end if;
  if v_note is not null and char_length(v_note) > 1000 then raise exception 'validation_failed: note' using errcode = '22023'; end if;
  if v_idem is not null and (char_length(v_idem) < 8 or char_length(v_idem) > 128) then
    raise exception 'validation_failed: idempotency_key' using errcode = '22023';
  end if;
  if v_idem is not null then
    select * into v_order from public.orders o
    where o.site_id = v_site_id and o.idempotency_key = v_idem limit 1;
    if found then
      return jsonb_build_object('id', v_order.id, 'public_ref', v_order.public_ref, 'status', v_order.status, 'total_amount', v_order.total_amount, 'currency', v_order.currency, 'idempotent_replay', true);
    end if;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50 then
    raise exception 'validation_failed: items' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item->'title') <> 'string' then
      raise exception 'validation_failed: item' using errcode = '22023';
    end if;
    v_title := btrim(v_item->>'title');
    if char_length(v_title) < 1 or char_length(v_title) > 200 then raise exception 'validation_failed: item.title' using errcode = '22023'; end if;
    if jsonb_typeof(v_item->'quantity') <> 'number' or jsonb_typeof(v_item->'unit_price') <> 'number' then
      raise exception 'validation_failed: item' using errcode = '22023';
    end if;
    v_qty := (v_item->>'quantity')::numeric;
    if v_qty <> trunc(v_qty) or v_qty < 1 or v_qty > 1000 then raise exception 'validation_failed: item.quantity' using errcode = '22023'; end if;
    v_price := round((v_item->>'unit_price')::numeric, 2);
    if v_price < 0 or v_price > 1000000000 then raise exception 'validation_failed: item.unit_price' using errcode = '22023'; end if;
    if v_item ? 'product_id' and jsonb_typeof(v_item->'product_id') <> 'null' then
      if jsonb_typeof(v_item->'product_id') <> 'string' or (v_item->>'product_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'validation_failed: item.product_id' using errcode = '22023';
      end if;
    end if;
    v_total := v_total + (v_qty * v_price);
  end loop;
  v_total := round(v_total, 2);
  if v_total > 9999999999.99 then raise exception 'validation_failed: total' using errcode = '22023'; end if;
  insert into public.orders (site_id, public_ref, status, total_amount, currency, customer_name, customer_contact, note, idempotency_key)
  values (v_site_id, 'ord-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), 'pending', v_total, 'IRR', v_name, v_contact, v_note, v_idem)
  returning * into v_order;
  insert into public.order_items (site_id, order_id, product_id, title_snapshot, quantity, unit_price)
  select v_site_id, v_order.id,
    case when jsonb_typeof(e->'product_id') = 'string' then (e->>'product_id')::uuid else null end,
    btrim(e->>'title'), (e->>'quantity')::integer, round((e->>'unit_price')::numeric, 2)
  from jsonb_array_elements(p_items) as e;
  return jsonb_build_object('id', v_order.id, 'public_ref', v_order.public_ref, 'status', v_order.status, 'total_amount', v_order.total_amount, 'currency', v_order.currency);
exception when unique_violation then
  if v_idem is not null then
    select * into v_order from public.orders o where o.site_id = v_site_id and o.idempotency_key = v_idem limit 1;
    if found then
      return jsonb_build_object('id', v_order.id, 'public_ref', v_order.public_ref, 'status', v_order.status, 'total_amount', v_order.total_amount, 'currency', v_order.currency, 'idempotent_replay', true);
    end if;
  end if;
  raise;
end; $$;

-- Guest lead creation (anon-only, active sites).
create or replace function public.wb_create_public_lead(
  p_public_slug text,
  p_contact text,
  p_name text default null,
  p_message text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_site_id uuid;
  v_lead public.leads%rowtype;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_contact text := nullif(btrim(coalesce(p_contact, '')), '');
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
begin
  if p_public_slug is null or p_public_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise exception 'validation_failed: slug' using errcode = '22023';
  end if;
  select s.id into v_site_id from public.sites s
  where s.public_slug = p_public_slug and s.status = 'active' and s.deleted_at is null limit 1;
  if v_site_id is null then
    raise exception 'site_not_found' using errcode = 'P0002';
  end if;
  if v_contact is null or char_length(v_contact) > 200 then raise exception 'validation_failed: contact' using errcode = '22023'; end if;
  if v_name is not null and char_length(v_name) > 120 then raise exception 'validation_failed: name' using errcode = '22023'; end if;
  if v_message is null or char_length(v_message) > 4000 then raise exception 'validation_failed: message' using errcode = '22023'; end if;
  insert into public.leads (site_id, name, contact, message, status)
  values (v_site_id, v_name, v_contact, v_message, 'new')
  returning * into v_lead;
  return jsonb_build_object('id', v_lead.id, 'status', v_lead.status, 'created_at', v_lead.created_at);
end; $$;

revoke all on function public.wb_create_public_order(text, jsonb, text, text, text, text) from public;
revoke all on function public.wb_create_public_lead(text, text, text, text) from public;
grant execute on function public.wb_create_public_order(text, jsonb, text, text, text, text) to anon, authenticated;
grant execute on function public.wb_create_public_lead(text, text, text, text) to anon, authenticated;
notify pgrst, 'reload schema';
