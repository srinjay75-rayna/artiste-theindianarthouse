begin;
create table if not exists public.domestic_artwork_prices (
  price_key text primary key,
  painting_id uuid not null references public.paintings(id) on delete cascade,
  presentation_key text not null,
  allowance_id uuid not null references public.domestic_delivery_allowances(id) on delete cascade,
  artwork_rupees numeric(12,2) not null check (artwork_rupees>0),
  packing_rupees numeric(12,2) not null check (packing_rupees>=0),
  gateway_rate numeric not null check (gateway_rate>=0 and gateway_rate<1),
  delivered_mrp numeric(12,2) not null check (delivered_mrp>0),
  created_at timestamptz not null default now()
);
alter table public.domestic_artwork_prices enable row level security;
revoke all on public.domestic_artwork_prices from public,anon,authenticated;
grant select,insert on public.domestic_artwork_prices to service_role;
commit;
