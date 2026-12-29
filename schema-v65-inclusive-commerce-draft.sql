-- Phase 1 schema. Applying this migration alone does not enable inclusive checkout.
begin;

create table if not exists public.domestic_delivery_allowances (
  id uuid primary key default gen_random_uuid(),
  pickup_pincode text not null check (pickup_pincode ~ '^[0-9]{6}$'),
  presentation_key text not null,
  package_tier text not null,
  maximum_chargeable_kg numeric(9,3) not null check (maximum_chargeable_kg > 0),
  allowance_rupees numeric(12,2) not null check (allowance_rupees > 0),
  maximum_length_cm numeric(9,2) not null check (maximum_length_cm > 0),
  maximum_breadth_cm numeric(9,2) not null check (maximum_breadth_cm > 0),
  maximum_height_cm numeric(9,2) not null check (maximum_height_cm > 0),
  evidence jsonb not null default '{}'::jsonb,
  enabled boolean not null default false,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique(pickup_pincode, presentation_key, package_tier)
);
alter table public.domestic_delivery_allowances enable row level security;
revoke all on public.domestic_delivery_allowances from public, anon, authenticated;
grant select, insert, update, delete on public.domestic_delivery_allowances to service_role;

create table if not exists public.host_collaborative_offers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  offer_type text not null check (offer_type in ('discount', 'buy_x_get_y')),
  buy_quantity integer not null default 1 check (buy_quantity between 1 and 20),
  reward_quantity integer not null default 0 check (reward_quantity between 0 and 20),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  qualifying_artwork_ids uuid[] not null default '{}',
  reward_artwork_ids uuid[] not null default '{}',
  same_artist_and_pickup_only boolean not null default true,
  allow_stacking boolean not null default false,
  minimum_artist_pool_rupees numeric(12,2) not null default 0 check (minimum_artist_pool_rupees >= 0),
  minimum_host_pool_rupees numeric(12,2) not null default 0 check (minimum_host_pool_rupees >= 0),
  enabled boolean not null default false,
  starts_at timestamptz,
  ends_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  modified_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at >= starts_at)
);
alter table public.host_collaborative_offers enable row level security;
revoke all on public.host_collaborative_offers from public, anon, authenticated;
grant select, insert, update, delete on public.host_collaborative_offers to service_role;

create table if not exists public.host_offer_artist_opt_ins (
  offer_id uuid not null references public.host_collaborative_offers(id) on delete cascade,
  artist_id uuid not null references public.artists(id) on delete cascade,
  offer_version integer not null,
  lowest_payout_rupees numeric(12,2) not null check (lowest_payout_rupees >= 0),
  accepted_at timestamptz not null default now(),
  primary key(offer_id, artist_id)
);
alter table public.host_offer_artist_opt_ins enable row level security;
revoke all on public.host_offer_artist_opt_ins from public, anon, authenticated;
grant select, insert, update, delete on public.host_offer_artist_opt_ins to service_role;

create table if not exists public.inclusive_order_snapshots (
  order_id uuid primary key references public.orders(id) on delete cascade,
  pricing_version integer not null default 1,
  customer_total_rupees numeric(12,2) not null,
  artwork_amount_rupees numeric(12,2) not null,
  artist_packing_rupees numeric(12,2) not null default 0,
  delivery_allowance_rupees numeric(12,2) not null,
  courier_quote_rupees numeric(12,2) not null,
  gateway_provision_rupees numeric(12,2) not null,
  fee_rate numeric(9,6) not null,
  allocation jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.inclusive_order_snapshots enable row level security;
revoke all on public.inclusive_order_snapshots from public, anon, authenticated;
grant select, insert, update on public.inclusive_order_snapshots to service_role;

commit;
