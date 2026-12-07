-- Artiste™ Version 36 — Master Gradation Matrix and Host Frame Catalogue.
-- Apply after the Version 35 database migration and before deploying Version 36.
-- All production costs and profit inputs remain in Host-only settings JSON.

alter table public.photography_global_settings
  add column if not exists photography_master_gradation_matrix jsonb,
  add column if not exists photography_profit_engine jsonb,
  add column if not exists photography_frame_catalogue jsonb;

-- Version 35's initial migration added the secondary number but omitted the
-- primary support_phone column. These idempotent statements protect both.
alter table public.photography_global_settings
  add column if not exists support_phone text not null default '+91 97481 72985',
  add column if not exists secondary_support_phone text;

comment on column public.photography_global_settings.photography_master_gradation_matrix is
  'Host-only GST-inclusive Photo Stop vendor cost matrix for Grade I, Grade II paper, Grade II Canvas, Grade III and Grade IV.';
comment on column public.photography_global_settings.photography_profit_engine is
  'Host-only photography markup, flat buffer and optional per-cell retail overrides. Never expose in public API responses.';
comment on column public.photography_global_settings.photography_frame_catalogue is
  'Host-managed standard all-grade frame catalogue and Grade II Canvas-exclusive floating-frame catalogue.';

-- Public image delivery; uploads themselves are performed only through the
-- authenticated server route using the Supabase service-role client.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'photography-frame-catalogue',
  'photography-frame-catalogue',
  true,
  5242880,
  array['image/jpeg','image/png','image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

notify pgrst, 'reload schema';
