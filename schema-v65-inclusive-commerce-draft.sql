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
  discount_rupees numeric(12,2) not null default 0 check (discount_rupees >= 0),
  qualifying_artwork_ids uuid[] not null default '{}',
  reward_artwork_ids uuid[] not null default '{}',
  same_artist_and_pickup_only boolean not null default true,
  allow_stacking boolean not null default false,
  maximum_redemptions integer check (maximum_redemptions > 0),
  redeemed_count integer not null default 0 check (redeemed_count >= 0),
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
  photography_lab_rupees numeric(12,2) not null default 0,
  other_direct_costs_rupees numeric(12,2) not null default 0,
  delivery_allowance_rupees numeric(12,2) not null,
  courier_quote_rupees numeric(12,2) not null,
  gateway_provision_rupees numeric(12,2) not null,
  fee_rate numeric(9,6) not null,
  allocation jsonb not null default '{}'::jsonb,
  shipment_allocation jsonb not null default '[]'::jsonb,
  parcel_accounts jsonb not null default '[]'::jsonb,
  promotion_snapshot jsonb not null default '{}'::jsonb,
  logistics_reserve_rupees numeric(12,2) not null default 0,
  artist_payout_rupees numeric(12,2) not null default 0,
  mentor_payout_rupees numeric(12,2) not null default 0,
  host_profit_rupees numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);
alter table public.inclusive_order_snapshots enable row level security;
revoke all on public.inclusive_order_snapshots from public, anon, authenticated;
revoke update, delete on public.inclusive_order_snapshots from service_role;
grant select, insert on public.inclusive_order_snapshots to service_role;

create or replace function public.reserve_inclusive_offer() returns trigger
language plpgsql set search_path = public as $$
declare
  offer public.host_collaborative_offers%rowtype;
begin
  if new.promotion_snapshot->>'offer_id' is null then return new; end if;
  update public.host_collaborative_offers set redeemed_count = redeemed_count + 1
    where id = (new.promotion_snapshot->>'offer_id')::uuid and enabled
    and version = (new.promotion_snapshot->>'version')::integer
    and (maximum_redemptions is null or redeemed_count < maximum_redemptions)
    and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now())
    returning * into offer;
  if not found then raise exception 'Offer changed or sold out. Refresh the basket.'; end if;
  if exists (select 1 from jsonb_array_elements(new.allocation) item where not exists (
    select 1 from public.host_offer_artist_opt_ins a where a.offer_id=offer.id
    and a.artist_id=(item->>'artist_id')::uuid and a.offer_version=offer.version
  )) then raise exception 'Current artist acceptance required.'; end if;
  return new;
end $$;
drop trigger if exists reserve_inclusive_offer on public.inclusive_order_snapshots;
create trigger reserve_inclusive_offer before insert on public.inclusive_order_snapshots
for each row execute function public.reserve_inclusive_offer();

create or replace view public.host_logistics_reserve_balance with (security_invoker=true) as
select coalesce(sum(e.credit - e.debit),0) as balance_rupees
from public.accounting_entries e join public.accounting_ledgers l on l.id=e.ledger_id
where l.ledger_code='3050';
revoke all on public.host_logistics_reserve_balance from public, anon, authenticated;
grant select on public.host_logistics_reserve_balance to service_role;

insert into public.accounting_ledgers (ledger_code, ledger_name, ledger_type, description, is_system)
values
  ('2051', 'Razorpay Gateway Fee Payable', 'liability', 'Gateway fee provided from captured inclusive orders', true),
  ('2060', 'Other Direct Order Costs Payable', 'liability', 'Approved non-courier direct fulfilment costs', true),
  ('3050', 'Host Logistics Reserve', 'equity', 'Unused national parcel allowance earmarked by the Host', true),
  ('4200', 'Inclusive Host Margin', 'income', 'Host margin after direct order costs and logistics reserve allocation', true)
on conflict (ledger_code) do nothing;

create table if not exists public.international_delivered_quotes (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  destination jsonb not null,
  selections jsonb not null,
  measured_parcels jsonb not null,
  carrier_evidence jsonb not null,
  customs_classification jsonb not null,
  dap_accepted boolean not null default false,
  customer_total_rupees numeric(12,2) check (customer_total_rupees > 0),
  cost_allocation jsonb not null,
  status text not null default 'draft' check (status in ('draft','approved','accepted','used','expired','cancelled')),
  expires_at timestamptz not null,
  check (status in ('draft','expired','cancelled') or customer_total_rupees is not null),
  accepted_at timestamptz,
  order_id uuid references public.orders(id),
  created_at timestamptz not null default now()
);
alter table public.international_delivered_quotes enable row level security;
revoke all on public.international_delivered_quotes from public, anon, authenticated;
grant select, insert, update on public.international_delivered_quotes to service_role;

-- Use column defaults for omitted fields, exactly as the existing REST inserts do.
-- Table selection is fixed in this service-role-only invoker function.
create or replace function public.save_inclusive_checkout(p_order jsonb, p_shipments jsonb, p_snapshot jsonb, p_quote uuid default null)
returns uuid language plpgsql set search_path=public as $$
declare
  order_key uuid := gen_random_uuid();
  record_data jsonb;
  columns_sql text;
  target_name text;
begin
  if jsonb_array_length(p_shipments) < 1 or (p_order->>'amount_paise')::bigint <> round((p_snapshot->>'customer_total_rupees')::numeric * 100)
    then raise exception 'Invalid inclusive checkout allocation.'; end if;
  for target_name, record_data in
    select 'orders', p_order || jsonb_build_object('id',order_key)
    union all select 'order_shipments', value || jsonb_build_object('order_id',order_key) from jsonb_array_elements(p_shipments)
    union all select 'inclusive_order_snapshots', p_snapshot || jsonb_build_object('order_id',order_key)
  loop
    select string_agg(format('%I',key),', ' order by key) into columns_sql from jsonb_object_keys(record_data) key;
    execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I,$1)', target_name,columns_sql,columns_sql,target_name) using record_data;
  end loop;
  if p_quote is not null then
    update public.international_delivered_quotes set status='used',order_id=order_key
      where id=p_quote and customer_id=(p_order->>'user_id')::uuid and status='accepted' and dap_accepted and expires_at>now()
      and round(customer_total_rupees*100)=(p_order->>'amount_paise')::bigint;
    if not found then raise exception 'Delivered quote expired or already used.'; end if;
  end if;
  return order_key;
end $$;
revoke all on function public.save_inclusive_checkout(jsonb,jsonb,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.save_inclusive_checkout(jsonb,jsonb,jsonb,uuid) to service_role;

create or replace function public.finalize_inclusive_cancellation(p_order_id uuid, p_shipment_id uuid, p_action text, p_refund_id text, p_refund_amount_paise bigint)
returns jsonb language plpgsql set search_path=public as $$
declare
  shipment record;
  item jsonb;
  account jsonb;
  snapshot public.inclusive_order_snapshots%rowtype;
  cancelled_ids jsonb := '[]';
  ids uuid[] := '{}';
  refund_total bigint := 0;
  remaining integer;
  grade_no integer;
  lines jsonb;
begin
  perform 1 from public.orders where id=p_order_id and shipping_included and lower(status)='paid' and cancellation_claimed_at is not null for update;
  if not found or p_action <> 'finalize' or nullif(p_refund_id,'') is null then raise exception 'Refund claim required.'; end if;
  select * into strict snapshot from public.inclusive_order_snapshots where order_id=p_order_id;
  for shipment in select * from public.order_shipments where order_id=p_order_id and (p_shipment_id is null or id=p_shipment_id)
    and shipment_status='Cancellation Processing' and shipment_note like 'ARTISTE_V56_CANCEL:%' order by group_index for update loop
    select value into strict account from jsonb_array_elements(snapshot.parcel_accounts) where value->>'group_key'=shipment.group_key;
    refund_total := refund_total + round((account->>'customer_allocation_rupees')::numeric*100);
    for item in select value from jsonb_array_elements(shipment.items) loop
      if (item->>'print_lab_managed')::boolean then
        grade_no := public.artiste_canonical_photography_grade(item);
        if grade_no=5 then
          update public.photography_grade5_v23_editions set sold_count=greatest(0,sold_count-1) where painting_id=(item->>'id')::uuid;
        else
          update public.photography_editions set sold_count=greatest(0,sold_count-1) where painting_id=(item->>'id')::uuid and grade=grade_no;
        end if;
      else
        update public.paintings set stock_quantity=stock_quantity+coalesce((item->>'quantity')::int,1), is_sold=false where id=(item->>'id')::uuid;
      end if;
      cancelled_ids := cancelled_ids || jsonb_build_array(item->>'id');
    end loop;
    for item in select value from jsonb_array_elements(account->'artists') loop
      update public.artist_payouts set artist_payout=artist_payout-(item->>'artist')::numeric,
        organization_fee=organization_fee-(item->>'mentor')::numeric
        where order_id=p_order_id and artist_id=(item->>'artist_id')::uuid;
    end loop;
    select jsonb_agg(jsonb_build_object('ledger_id',l.id,'debit',greatest(n,0),'credit',greatest(-n,0))) into lines
      from (values ('1000',-(account->>'customer_allocation_rupees')::numeric),('2000',(account->>'artist')::numeric),
        ('2030',(account->>'lab')::numeric),('2040',(account->>'mentor')::numeric),('2010',(account->>'courier')::numeric),
        ('2051',(account->>'gateway')::numeric),('2060',(account->>'other')::numeric),('3050',(account->>'reserve')::numeric),
        ('4200',(account->>'host')::numeric)) amounts(code,n) join public.accounting_ledgers l on l.ledger_code=code where n<>0;
    perform public.artiste_post_accounting_voucher('Inclusive shipment refund',current_date,'journal',p_refund_id,'inclusive-refund:'||shipment.id,lines);
    update public.order_shipments set fulfillment_status='cancelled',shipment_status='Cancelled by Customer',
      shipment_note='Refund '||p_refund_id where id=shipment.id;
    ids := array_append(ids,shipment.id);
  end loop;
  if refund_total<=0 or refund_total<>p_refund_amount_paise then raise exception 'Refund does not match the reserved parcels.'; end if;
  select count(*) into remaining from public.order_shipments where order_id=p_order_id and fulfillment_status is distinct from 'cancelled';
  update public.orders set cancellation_claimed_at=null,
    cancelled_at=case when remaining=0 then now() else cancelled_at end,
    status=case when remaining=0 then 'cancelled' else status end,
    shipment_status=case when remaining=0 then 'Cancelled by Customer' else 'Partially Cancelled' end,
    fulfillment_status=case when remaining=0 then 'cancelled' else fulfillment_status end where id=p_order_id;
  return jsonb_build_object('status','finalized','order_cancelled',remaining=0,'remaining_active_shipments',remaining,
    'cancelled_at',now(),'cancelled_item_ids',cancelled_ids,'shipment_count_cancelled',cardinality(ids));
end $$;
revoke all on function public.finalize_inclusive_cancellation(uuid,uuid,text,text,bigint) from public,anon,authenticated;
grant execute on function public.finalize_inclusive_cancellation(uuid,uuid,text,text,bigint) to service_role;

commit;
