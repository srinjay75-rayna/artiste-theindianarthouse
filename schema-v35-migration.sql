-- Artiste™ Version 35 additive migration.
-- Adds the second public Host Support phone without changing existing settings.
-- Run against the production Supabase project before deploying Version 35.

alter table public.photography_global_settings
  add column if not exists secondary_support_phone text;

comment on column public.photography_global_settings.secondary_support_phone is
  'Secondary public Host Support mobile number, stored separately from the primary support_phone.';

-- Preserve the State / UT returned by India Post for Founding Artist / Photographer
-- applications; existing application records remain valid with NULL state.
alter table public.artist_applications
  add column if not exists state text;
