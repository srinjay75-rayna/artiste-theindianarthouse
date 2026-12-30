-- Task 1 only. Defines editable schedules and immutable price components.
-- No live pricing path reads these tables until a later rollout.
begin;

create table if not exists public.host_inclusive_pricing_slabs (
  id uuid primary key default gen_random_uuid(),
  market text not null check (market in ('domestic', 'international')),
  destination_group text not null check (destination_group ~ '^[A-Z_]{2,32}$'),
  artwork_kind text not null check (artwork_kind in ('painting_unframed', 'painting_framed', 'photography')),
  tier_code text not null check (tier_code ~ '^[a-z0-9_]{1,32}$'),
  maximum_longest_side_cm numeric(9,2) not null check (maximum_longest_side_cm > 0),
  maximum_chargeable_kg numeric(9,3) not null check (maximum_chargeable_kg > 0),
  volumetric_safety_percent numeric(5,2) not null check (volumetric_safety_percent between 0 and 100),
  packing_buffer_rupees numeric(12,2) not null default 0 check (packing_buffer_rupees >= 0),
  courier_buffer_rupees numeric(12,2) not null check (courier_buffer_rupees > 0),
  export_handling_buffer_rupees numeric(12,2) not null default 0 check (export_handling_buffer_rupees >= 0),
  gateway_fee_percent numeric(5,2) not null default 2.36 check (gateway_fee_percent >= 0 and gateway_fee_percent < 20),
  require_quote_if_exceeded boolean not null default true check (require_quote_if_exceeded),
  enabled boolean not null default false,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  modified_at timestamptz not null default now(),
  unique (market, destination_group, artwork_kind, tier_code),
  check ((market = 'domestic' and destination_group = 'IN' and export_handling_buffer_rupees = 0)
    or (market = 'international' and destination_group <> 'IN')),
  check (artwork_kind <> 'photography' or packing_buffer_rupees = 0)
);
alter table public.host_inclusive_pricing_slabs enable row level security;
revoke all on public.host_inclusive_pricing_slabs from public, anon, authenticated;
grant select, insert, update on public.host_inclusive_pricing_slabs to service_role;

-- Conservative starting amounts in INR; all rows start OFF. The later pricing
-- implementation must compare the current insured carrier quote with the slab
-- buffer and request a custom quote if it exceeds the buffer or no tier matches.
-- Photography packing is already included in its production base.
insert into public.host_inclusive_pricing_slabs
  (market, destination_group, artwork_kind, tier_code, maximum_longest_side_cm,
   maximum_chargeable_kg, volumetric_safety_percent, packing_buffer_rupees,
   courier_buffer_rupees, export_handling_buffer_rupees, gateway_fee_percent)
values
  ('domestic','IN','painting_unframed','small',80,3,20,200,450,0,2.36),
  ('domestic','IN','painting_unframed','medium',130,8,25,450,900,0,2.36),
  ('domestic','IN','painting_unframed','large',200,20,30,900,1800,0,2.36),
  ('domestic','IN','painting_framed','small',80,3,20,350,700,0,2.36),
  ('domestic','IN','painting_framed','medium',130,8,25,800,1400,0,2.36),
  ('domestic','IN','painting_framed','large',200,20,30,1600,3200,0,2.36),
  ('domestic','IN','photography','small',80,3,20,0,350,0,2.36),
  ('domestic','IN','photography','medium',130,8,25,0,800,0,2.36),
  ('domestic','IN','photography','large',200,20,30,0,1600,0,2.36),
  ('international','GLOBAL','painting_unframed','small',80,3,20,200,5000,1500,2.36),
  ('international','GLOBAL','painting_unframed','medium',130,8,25,450,11000,2500,2.36),
  ('international','GLOBAL','painting_unframed','large',200,20,30,900,25000,5000,2.36),
  ('international','GLOBAL','painting_framed','small',80,3,20,350,7000,1800,2.36),
  ('international','GLOBAL','painting_framed','medium',130,8,25,800,15000,3500,2.36),
  ('international','GLOBAL','painting_framed','large',200,20,30,1600,35000,7000,2.36),
  ('international','GLOBAL','photography','small',80,3,20,0,5000,1500,2.36),
  ('international','GLOBAL','photography','medium',130,8,25,0,11000,2500,2.36),
  ('international','GLOBAL','photography','large',200,20,30,0,25000,5000,2.36)
on conflict (market, destination_group, artwork_kind, tier_code) do nothing;

-- Base is the existing artwork retail amount before inclusive buffers. The
-- artist payout is copied from the existing payout calculation, never derived
-- from the final MRP here. Photography production cost is already in base.
create table if not exists public.artwork_inclusive_price_records (
  price_key text primary key,
  painting_id uuid not null references public.paintings(id) on delete cascade,
  presentation_key text not null,
  variant_key text not null default '',
  market text not null check (market in ('domestic', 'international')),
  destination_group text not null,
  currency text not null default 'INR' check (currency = 'INR'),
  slab_id uuid not null references public.host_inclusive_pricing_slabs(id),
  slab_version integer not null check (slab_version > 0),
  artwork_base_rupees numeric(12,2) not null check (artwork_base_rupees > 0),
  artist_payout_rupees numeric(12,2) not null check (artist_payout_rupees >= 0),
  artist_packing_payable_rupees numeric(12,2) not null default 0 check (artist_packing_payable_rupees >= 0),
  production_cost_in_base_rupees numeric(12,2) not null default 0 check (production_cost_in_base_rupees >= 0),
  packing_buffer_rupees numeric(12,2) not null default 0 check (packing_buffer_rupees >= 0),
  courier_buffer_rupees numeric(12,2) not null check (courier_buffer_rupees > 0),
  export_handling_buffer_rupees numeric(12,2) not null default 0 check (export_handling_buffer_rupees >= 0),
  gateway_buffer_rupees numeric(12,2) not null check (gateway_buffer_rupees >= 0),
  rounding_buffer_rupees numeric(12,2) not null default 0 check (rounding_buffer_rupees >= 0),
  final_mrp_rupees numeric(12,2) not null check (final_mrp_rupees > 0),
  pricing_inputs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (artist_payout_rupees + production_cost_in_base_rupees <= artwork_base_rupees),
  check (final_mrp_rupees = artwork_base_rupees + artist_packing_payable_rupees
    + packing_buffer_rupees + courier_buffer_rupees + export_handling_buffer_rupees
    + gateway_buffer_rupees + rounding_buffer_rupees),
  check ((market = 'domestic' and destination_group = 'IN' and export_handling_buffer_rupees = 0)
    or (market = 'international' and destination_group <> 'IN'))
);
alter table public.artwork_inclusive_price_records enable row level security;
revoke all on public.artwork_inclusive_price_records from public, anon, authenticated;
grant select, insert on public.artwork_inclusive_price_records to service_role;

commit;
