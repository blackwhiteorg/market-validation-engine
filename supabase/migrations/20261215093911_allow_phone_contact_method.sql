alter table public.experiment_leads drop constraint if exists experiment_leads_contact_method_check;
alter table public.experiment_leads add constraint experiment_leads_contact_method_check check (contact_method = any (array['email'::text, 'telegram'::text, 'phone'::text]));
