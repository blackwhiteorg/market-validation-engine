-- Immediate signup with email or mobile number (owner decision, 2026-12-20).
-- No email or phone confirmation at this stage: the panel signs the user in with the
-- password right after signup. Identity stays in auth.users; profiles keeps one row per user.
--
-- This migration adds the mobile number to public.profiles and keeps it unique, so two
-- accounts can never share one mobile number. auth.users already enforces uniqueness for
-- email and phone; this index protects the application table as well and lets the panel
-- look up an account by mobile number.
alter table public.profiles add column if not exists phone text;

-- One mobile number belongs to one profile. Empty values are allowed and not indexed.
create unique index if not exists profiles_phone_key
  on public.profiles (phone)
  where phone is not null and phone <> '';

-- Keep the profile row in sync with auth.users, including the mobile number.
create or replace function public.wb_handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, phone, display_name)
  values (
    new.id,
    new.email,
    nullif(btrim(coalesce(new.phone, '')), ''),
    coalesce(new.raw_user_meta_data->>'display_name', '')
  )
  on conflict (id) do update
    set email = excluded.email,
        phone = coalesce(excluded.phone, public.profiles.phone);
  return new;
end; $$;
revoke all on function public.wb_handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.wb_handle_new_user();

notify pgrst, 'reload schema';
