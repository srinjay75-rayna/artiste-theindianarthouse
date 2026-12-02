-- Artiste V24 additive migration.
-- This file intentionally contains no DROP, DELETE, TRUNCATE, RESET, bucket creation,
-- payment RPC replacement, or existing-row rewrite. Review before applying in Supabase.

-- Direct Storage upload metadata columns used by the existing artist-masters/artworks flow.
alter table public.paintings
  add column if not exists high_res_storage_path text;
alter table public.paintings
  add column if not exists master_storage_paths text[] default '{}'::text[];

-- Host-managed Sovereign (Grade V) quotation and bespoke finish configuration.
alter table public.photography_global_settings
  add column if not exists grade_5_small_retail_price numeric(12,2);
alter table public.photography_global_settings
  add column if not exists grade_5_large_retail_price numeric(12,2);
alter table public.photography_global_settings
  add column if not exists grade_5_vendor_cost numeric(12,2);
alter table public.photography_global_settings
  add column if not exists grade_5_material_note text;
alter table public.photography_global_settings
  add column if not exists grade_5_frame_finishes jsonb not null default '[]'::jsonb;

-- Painting discounts are separate from photography discounts and cannot affect
-- the painter's locked share; only platform commission margin is discountable.
alter table public.photography_global_settings
  add column if not exists painting_discount_enabled boolean not null default false;
alter table public.photography_global_settings
  add column if not exists painting_discount_percent numeric(5,2) not null default 0;
alter table public.photography_global_settings
  add column if not exists painting_discount_starts_at timestamptz;
alter table public.photography_global_settings
  add column if not exists painting_discount_ends_at timestamptz;

-- Explicit release array supersedes the legacy four-mode selector. The default
-- keeps all five grades available for all existing photography listings.
alter table public.photography_artwork_settings
  add column if not exists released_grade_numbers_v24 integer[] not null default array[1,2,3,4,5]::integer[];
alter table public.photography_artwork_settings
  add column if not exists edition_release_note_v24 text;
alter table public.photography_artwork_settings
  add column if not exists release_saved_at timestamptz;
alter table public.photography_artwork_settings
  add column if not exists discount_saved_at timestamptz;
alter table public.photography_artwork_settings
  add column if not exists host_profit_saved_at timestamptz;

alter table public.photography_global_settings
  add column if not exists discount_saved_at timestamptz;
alter table public.photography_global_settings
  add column if not exists host_profit_saved_at timestamptz;
alter table public.photography_global_settings
  add column if not exists occasion_saved_at timestamptz;
alter table public.photography_global_settings
  add column if not exists grade_5_saved_at timestamptz;
alter table public.photography_global_settings
  add column if not exists painting_discount_saved_at timestamptz;

-- Private per-painting discount overrides. Rows are only readable/writable by
-- service_role from authenticated Host APIs; user-facing clients never query it.
create table if not exists public.painting_discount_settings (
  painting_id uuid primary key references public.paintings(id) on delete cascade,
  discount_enabled boolean,
  discount_percent numeric(5,2),
  discount_starts_at timestamptz,
  discount_ends_at timestamptz,
  discount_saved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists painting_discount_settings_updated_idx
  on public.painting_discount_settings(updated_at desc);
alter table public.painting_discount_settings enable row level security;
revoke all on public.painting_discount_settings from public, anon, authenticated;
grant all on public.painting_discount_settings to service_role;

-- No Storage buckets are created or modified by this migration. Confirm the
-- existing artist-masters bucket has a 50 MiB per-object limit in Supabase.
