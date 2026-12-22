-- ChatGPT Static Publisher — independent Supabase Storage resources.
-- Run as the project owner on the existing "market-agent-gateway" project
-- (ref: hypvkvewzzbwnqoqokdx).
--
-- Safety:
-- - Only creates ONE new private bucket: static-publisher-sites.
-- - Never modifies or deletes existing buckets, objects, tables or policies.
-- - Uses ON CONFLICT DO NOTHING for the bucket, so an existing bucket with the
--   same id is left untouched.
-- - Adds RESTRICTIVE policies scoped to this bucket only. Existing policies for
--   other buckets are not changed.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'static-publisher-sites',
  'static-publisher-sites',
  false,
  1048576,
  array['text/html', 'application/json']
)
on conflict (id) do nothing;

-- Explicit deny for anon/authenticated on this bucket. RESTRICTIVE policies are
-- ANDed with any permissive policy, so even a broad existing policy cannot open
-- this bucket. The Worker uses the service role key, which bypasses RLS, and
-- the bucket stays private (no public URL).
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'static_publisher_deny_public_objects'
  ) then
    create policy static_publisher_deny_public_objects
      on storage.objects
      as restrictive
      for all
      to anon, authenticated
      using (bucket_id <> 'static-publisher-sites')
      with check (bucket_id <> 'static-publisher-sites');
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'buckets'
      and policyname = 'static_publisher_deny_public_buckets'
  ) then
    create policy static_publisher_deny_public_buckets
      on storage.buckets
      as restrictive
      for all
      to anon, authenticated
      using (id <> 'static-publisher-sites')
      with check (id <> 'static-publisher-sites');
  end if;
end $$;
