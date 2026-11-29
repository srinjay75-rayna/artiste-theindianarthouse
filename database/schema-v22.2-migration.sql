-- Artiste Version 22.2 additive commerce settings migration.
-- Apply after schema.sql, schema-v22-migration.sql and schema-v22.1-migration.sql.
-- This migration does not UPDATE, DELETE, TRUNCATE or DROP existing data.
-- Existing photography_editions (Grades I-IV) and photography_grade5_editions
-- (Grade V) remain the authoritative atomic stock counters. The indexes below
-- only improve their grade-level availability lookups; their rows/functions
-- are intentionally not rewritten.

-- ------------------------------------------------------------
-- Global defaults: host profit, collector discounts and occasion banner.
-- One row (id=1) is seeded only when absent; existing settings are preserved.
-- ------------------------------------------------------------
create table if not exists public.photography_global_settings (
  id integer primary key default 1 check (id = 1),
  host_profit_grade_1 numeric(12,2),
  host_profit_grade_2 numeric(12,2),
  host_profit_grade_3 numeric(12,2),
  host_profit_grade_4 numeric(12,2),
  host_profit_grade_5 numeric(12,2),
  discount_percent numeric(5,2) not null default 0 check (discount_percent >= 0 and discount_percent <= 90),
  discount_starts_at timestamptz,
  discount_ends_at timestamptz,
  discount_enabled boolean not null default false,
  occasion_banner_message text not null default '',
  occasion_banner_starts_at timestamptz,
  occasion_banner_ends_at timestamptz,
  occasion_banner_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (discount_ends_at is null or discount_starts_at is null or discount_ends_at >= discount_starts_at),
  check (occasion_banner_ends_at is null or occasion_banner_starts_at is null or occasion_banner_ends_at >= occasion_banner_starts_at)
);

insert into public.photography_global_settings (id)
values (1)
on conflict (id) do nothing;

-- ------------------------------------------------------------
-- Per-artwork overrides. NULL host-profit / discount values inherit the
-- global settings; an explicit discount_enabled=false disables the global sale
-- for that artwork. Release lock defaults to all five grades open.
-- ------------------------------------------------------------
create table if not exists public.photography_artwork_settings (
  painting_id uuid primary key references public.paintings(id),
  host_profit_grade_1 numeric(12,2),
  host_profit_grade_2 numeric(12,2),
  host_profit_grade_3 numeric(12,2),
  host_profit_grade_4 numeric(12,2),
  host_profit_grade_5 numeric(12,2),
  discount_percent numeric(5,2) check (discount_percent is null or (discount_percent >= 0 and discount_percent <= 90)),
  discount_starts_at timestamptz,
  discount_ends_at timestamptz,
  discount_enabled boolean,
  edition_release_mode text not null default 'all' check (edition_release_mode in ('all', 'grade_4_5', 'grade_5')),
  edition_release_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (discount_ends_at is null or discount_starts_at is null or discount_ends_at >= discount_starts_at)
);

create index if not exists photography_artwork_settings_updated_idx
  on public.photography_artwork_settings(updated_at desc);

-- Existing edition inventory counters introduced in prior versions remain
-- authoritative. These indexes are additive and do not modify counter rows.
create index if not exists photography_editions_live_stock_idx
  on public.photography_editions(painting_id, grade, sold_count, edition_limit);

create index if not exists photography_grade5_live_stock_idx
  on public.photography_grade5_editions(painting_id, sold_count, edition_limit);

-- ------------------------------------------------------------
-- Both settings tables are private. Only server-side service-role APIs may
-- read or write host costs / host profit / unpublished control settings.
-- No anonymous or authenticated policies are created.
-- ------------------------------------------------------------
alter table public.photography_global_settings enable row level security;
alter table public.photography_artwork_settings enable row level security;

revoke all on public.photography_global_settings from public, anon, authenticated;
revoke all on public.photography_artwork_settings from public, anon, authenticated;
grant all on public.photography_global_settings to service_role;
grant all on public.photography_artwork_settings to service_role;

-- Notes:
-- 1. Do not expose either settings table through Supabase client queries.
-- 2. Public APIs may return only final retail prices, active discount labels,
--    currently released grades and the curator-facing release note.
-- 3. Host profit discounts are calculated server-side and may not reduce the
--    locked artist payout or fixed production cost.
-- 4. COA edition_number / coa_serial assignment remains performed atomically
--    by the existing confirm_artiste_payment / confirm_artiste_payment_v22_1
--    routines when a Razorpay payment is confirmed.
