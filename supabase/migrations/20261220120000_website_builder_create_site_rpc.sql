-- Fix site creation blocked by sites RLS (#873).
-- PostgREST INSERT ... RETURNING (Prefer: return=representation) checks the SELECT policy
-- sites_select_member on the new row before the AFTER INSERT trigger sites_bootstrap
-- creates the owner membership row. The owner therefore cannot see the row it just
-- created, and PostgreSQL rejects the insert with
-- "new row violates row-level security policy for table sites".
-- This SECURITY DEFINER function inserts the site and lets the existing
-- sites_bootstrap trigger create the owner membership and default settings atomically.
create or replace function public.wb_create_site(
  p_name text,
  p_site_type text,
  p_public_slug text default null
) returns public.sites language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_slug text := nullif(btrim(coalesce(p_public_slug, '')), '');
  v_site public.sites%rowtype;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if v_name is null or char_length(v_name) > 80 then
    raise exception 'validation_failed: name' using errcode = '22023';
  end if;
  if p_site_type is null or p_site_type not in ('corporate','catalog','shop') then
    raise exception 'validation_failed: site_type' using errcode = '22023';
  end if;
  if v_slug is null then
    v_slug := 'site-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise exception 'validation_failed: public_slug' using errcode = '22023';
  end if;
  insert into public.sites (owner_id, public_slug, name, site_type, status)
  values (v_uid, v_slug, v_name, p_site_type, 'draft')
  returning * into v_site;
  return v_site;
end; $$;
revoke all on function public.wb_create_site(text, text, text) from public, anon;
grant execute on function public.wb_create_site(text, text, text) to authenticated, service_role;
notify pgrst, 'reload schema';
