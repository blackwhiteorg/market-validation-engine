create or replace function public.wb_create_site(
  p_name text,
  p_site_type text,
  p_public_slug text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_site public.sites%rowtype;
begin
  if v_user_id is null then
    raise insufficient_privilege using message = 'authentication_required';
  end if;
  if p_name is null or length(btrim(p_name)) = 0 or length(btrim(p_name)) > 80 then
    raise check_violation using message = 'invalid_site_name';
  end if;
  if p_site_type not in ('corporate', 'catalog', 'shop') then
    raise check_violation using message = 'invalid_site_type';
  end if;
  if p_public_slug is null or p_public_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise check_violation using message = 'invalid_public_slug';
  end if;
  insert into public.sites (owner_id, public_slug, name, site_type, status)
  values (v_user_id, p_public_slug, btrim(p_name), p_site_type, 'draft')
  returning * into v_site;
  return jsonb_build_object(
    'id', v_site.id,
    'name', v_site.name,
    'site_type', v_site.site_type,
    'public_slug', v_site.public_slug,
    'status', v_site.status,
    'created_at', v_site.created_at,
    'updated_at', v_site.updated_at
  );
end;
$$;
revoke all on function public.wb_create_site(text, text, text) from public, anon;
grant execute on function public.wb_create_site(text, text, text) to authenticated;
