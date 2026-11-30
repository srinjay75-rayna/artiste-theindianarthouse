-- Artiste Version 23 additive migration.
-- New columns/tables are additive; existing rows and RLS policies are preserved.
-- The original Grade I-IV counter and payment confirmation RPC are unchanged.

alter table public.photography_artwork_settings
  add column if not exists edition_release_mode_v23 text not null default 'all';
alter table public.photography_artwork_settings
  add column if not exists edition_release_note_v23 text;

alter table public.photography_global_settings
  add column if not exists honeycomb_partner_email text;
alter table public.photography_global_settings
  add column if not exists honeycomb_hub_warehouse_address text;
alter table public.photography_global_settings
  add column if not exists honeycomb_hub_pincode text;

alter table public.orders
  add column if not exists coa_pdf_url text;

-- V23 Grade V is a single worldwide Sovereign edition (1 of 1).
-- Keep the former Grade V table and its data untouched for historical orders.
create table if not exists public.photography_grade5_v23_editions (
  painting_id uuid primary key references public.paintings(id) on delete cascade,
  edition_limit integer not null default 1 check (edition_limit = 1),
  sold_count integer not null default 0 check (sold_count >= 0 and sold_count <= edition_limit),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists photography_grade5_v23_editions_updated_idx
  on public.photography_grade5_v23_editions(updated_at desc);
alter table public.photography_grade5_v23_editions enable row level security;
revoke all on public.photography_grade5_v23_editions from public, anon, authenticated;
grant all on public.photography_grade5_v23_editions to service_role;

-- Seed V23 counters once for existing photography records. ON CONFLICT leaves
-- previously initialized counters untouched; historical old Grade V sales are
-- clamped to the new 1-of-1 worldwide limit.
insert into public.photography_grade5_v23_editions(painting_id, edition_limit, sold_count)
select painting_id, 1, least(1, coalesce(sold_count, 0))
from public.photography_grade5_editions
on conflict (painting_id) do nothing;

-- Ensure the direct-upload master bucket accepts a 1 GiB object. Public preview
-- assets remain in their existing bucket and existing access policies remain.
update storage.buckets
set public = false,
    file_size_limit = 1073741824,
    allowed_mime_types = array['image/jpeg','image/png','image/webp','image/avif','image/tiff']::text[]
where id = 'painting-masters';

-- Profile / achievement assets use direct-to-Storage uploads up to 10 MB/photo.
update storage.buckets
set file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg','image/png','image/webp','image/avif']::text[]
where id in ('artist-profiles','artist-achievements');

create or replace function public.set_artiste_payout_status(p_payout_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare target_order uuid; updated_count integer; eligible_at timestamptz; delivered_time timestamptz;
begin
  if p_status not in ('Pending', 'Paid') then return false; end if;
  select order_id, payout_available_at, delivered_at
    into target_order, eligible_at, delivered_time
    from public.artist_payouts where id = p_payout_id for update;
  if target_order is null then return false; end if;
  if p_status = 'Paid' then
    if delivered_time is null then
      raise exception 'Artist payout becomes eligible 72 hours after courier delivery is marked Delivered.';
    end if;
    eligible_at := greatest(coalesce(eligible_at, delivered_time + interval '72 hours'), delivered_time + interval '72 hours');
    update public.artist_payouts set payout_available_at = eligible_at where id = p_payout_id;
    if eligible_at > now() then
      raise exception 'Artist payout becomes eligible 72 hours after courier delivery is marked Delivered.';
    end if;
  end if;
  update public.artist_payouts
    set payout_status = p_status,
        paid_at = case when p_status = 'Paid' then coalesce(paid_at, now()) else null end
    where id = p_payout_id;
  select count(*) into updated_count from public.artist_payouts where order_id = target_order and payout_status <> 'Paid';
  update public.orders set payout_status = case when updated_count = 0 then 'Paid' else 'Pending' end where id = target_order;
  return true;
end;
$$;
revoke all on function public.set_artiste_payout_status(uuid, text) from public, anon, authenticated;
grant execute on function public.set_artiste_payout_status(uuid, text) to service_role;

create or replace function public.artiste_mark_shipment_delivered(p_shipment_id uuid, p_delivered_at timestamptz default now())
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare target_order uuid; target_artist uuid; delivered_time timestamptz;
begin
  delivered_time := coalesce(p_delivered_at, now());
  update public.order_shipments
    set delivered_at = coalesce(delivered_at, delivered_time),
        shipment_status = 'Delivered',
        updated_at = now()
    where id = p_shipment_id
    returning order_id, artist_id, delivered_at into target_order, target_artist, delivered_time;
  if target_order is null then return false; end if;
  update public.artist_payouts
    set delivered_at = coalesce(delivered_at, delivered_time),
        payout_available_at = greatest(coalesce(payout_available_at, delivered_time + interval '72 hours'), delivered_time + interval '72 hours')
    where order_id = target_order
      and (target_artist is null or artist_id = target_artist);
  return true;
end;
$$;
revoke all on function public.artiste_mark_shipment_delivered(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.artiste_mark_shipment_delivered(uuid, timestamptz) to service_role;

create or replace function public.artiste_record_payout_payment(
  p_payout_id uuid,
  p_amount numeric,
  p_utr text,
  p_proof_path text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.artist_payouts%rowtype;
  already_paid numeric(12,2);
  due_amount numeric(12,2);
  cumulative_paid numeric(12,2);
  next_status text;
  payable_ledger uuid;
  bank_ledger uuid;
  voucher_key text;
  updated public.artist_payouts%rowtype;
  pending_rows integer;
begin
  select * into target from public.artist_payouts where id = p_payout_id for update;
  if target.id is null then raise exception 'Artist payout ledger entry not found.'; end if;
  if target.delivered_at is null
     or now() < greatest(
       coalesce(target.payout_available_at, target.delivered_at + interval '72 hours'),
       target.delivered_at + interval '72 hours'
     ) then
    raise exception 'Artist payout can be recorded only after 72 hours have elapsed from courier delivery marked Delivered.';
  end if;
  already_paid := coalesce(target.payout_paid_amount, 0);
  if already_paid = 0 and lower(coalesce(target.payout_status, '')) = 'paid' then already_paid := target.artist_payout; end if;
  due_amount := greatest(0, target.artist_payout - already_paid);
  if p_amount is null or p_amount <= 0 or p_amount > due_amount then raise exception 'Enter an amount greater than zero and no more than the remaining artist payout.'; end if;
  if coalesce(p_proof_path, '') = '' then raise exception 'A payment proof file is mandatory.'; end if;
  cumulative_paid := round(already_paid + p_amount, 2);
  next_status := case when cumulative_paid >= target.artist_payout then 'paid' else 'part_paid' end;
  update public.artist_payouts
    set payout_paid_amount = cumulative_paid,
        payout_utr = coalesce(nullif(p_utr, ''), payout_utr, ''),
        payout_proof_url = p_proof_path,
        payout_paid_at = now(),
        paid_at = case when next_status = 'paid' then coalesce(paid_at, now()) else paid_at end,
        payout_status = next_status
    where id = p_payout_id
    returning * into updated;

  select id into payable_ledger from public.accounting_ledgers where ledger_code = '2000' and active = true;
  select id into bank_ledger from public.accounting_ledgers where ledger_code = '1010' and active = true;
  if payable_ledger is null or bank_ledger is null then raise exception 'Default Artist Payable and Bank / UPI ledgers are missing. Run database/schema.sql.'; end if;
  voucher_key := 'payout-payment:' || p_payout_id::text || ':' || updated.payout_paid_amount::text || ':' || md5(p_proof_path);
  perform public.artiste_post_accounting_voucher(
    'Artist payout payment · ' || target.artist_name,
    current_date,
    'payout',
    target.order_ref,
    voucher_key,
    jsonb_build_array(
      jsonb_build_object('ledger_id', payable_ledger, 'debit', p_amount, 'credit', 0, 'description', 'Settle Artist payable'),
      jsonb_build_object('ledger_id', bank_ledger, 'debit', 0, 'credit', p_amount, 'description', 'Bank / UPI payout made')
    )
  );

  select count(*) into pending_rows from public.artist_payouts
    where order_id = target.order_id
      and coalesce(payout_paid_amount, 0) < artist_payout
      and lower(coalesce(payout_status, '')) <> 'paid';
  update public.orders set payout_status = case when pending_rows = 0 then 'Paid' else 'Part-Paid' end where id = target.order_id;
  return jsonb_build_object('payout', to_jsonb(updated), 'remaining_pending', greatest(0, updated.artist_payout - updated.payout_paid_amount));
end;
$$;
revoke all on function public.artiste_record_payout_payment(uuid, numeric, text, text) from public, anon, authenticated;
grant execute on function public.artiste_record_payout_payment(uuid, numeric, text, text) to service_role;

-- V23 payment confirmation. It is a clone of the existing atomic V22.1
-- confirmation routine, with only the Grade V counter redirected to the new
-- 1-of-1 table. Grade I-IV reservation / COA serial assignment stays identical.
create or replace function public.confirm_artiste_payment_v23(p_order_id uuid, p_payment_id text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  current_order public.orders%rowtype;
  artwork_ids uuid[];
  requested_count integer;
  available_count integer;
  current_item jsonb;
  enriched_items jsonb := '[]'::jsonb;
  item_ordinal bigint;
  item_id uuid;
  grade_no integer;
  edition_row public.photography_editions%rowtype;
  grade5_row public.photography_grade5_v23_editions%rowtype;
  next_edition integer;
  edition_limit_value integer;
  requested_grade_count integer;
  serial_text text;
begin
  select * into current_order from public.orders where id = p_order_id for update;
  if not found then return 'not_found'; end if;
  if current_order.status = 'Paid' then
    if current_order.razorpay_payment_id is not null and current_order.razorpay_payment_id <> p_payment_id then return 'payment_mismatch'; end if;
    update public.orders set razorpay_payment_id = coalesce(razorpay_payment_id, p_payment_id), paid_at = coalesce(paid_at, now()) where id = p_order_id;
    return 'already_paid';
  end if;
  if current_order.status <> 'Pending' then return 'conflict'; end if;

  select array_agg((item->>'id')::uuid) into artwork_ids
  from jsonb_array_elements(coalesce(current_order.items, '[]'::jsonb)) as x(item)
  where coalesce(x.item->>'id', '') <> '';
  if artwork_ids is null or cardinality(artwork_ids) = 0 then
    begin
      artwork_ids := array[current_order.painting_id::uuid];
    exception when others then
      return 'conflict';
    end;
  end if;

  perform id from public.paintings where id = any(artwork_ids) order by id for update;
  select count(*) into requested_count from (select distinct unnest(artwork_ids) as id) requested;
  select count(*) into available_count
  from public.paintings p
  where p.id = any(artwork_ids)
    and p.is_approved = true
    and p.is_sold = false
    and p.stock_quantity >= (select count(*) from unnest(artwork_ids) requested_id where requested_id = p.id);
  if available_count <> requested_count then
    update public.orders
    set status = 'Payment conflict', razorpay_payment_id = p_payment_id,
        shipment_status = 'Manual review',
        shipment_note = 'Payment captured but one or more artworks had insufficient stock or were unavailable. Refund review required.'
    where id = p_order_id;
    return 'conflict';
  end if;

  -- Lock every selected grade row before checking any counter, including the
  -- separate Grade V row, to prevent concurrent sale of the final edition.
  for current_item, item_ordinal in
    select value, ordinality
    from jsonb_array_elements(coalesce(current_order.items, '[]'::jsonb)) with ordinality
    where coalesce(value->>'category', '') = 'Photography'
    order by (value->>'id'), (value->>'edition_grade')::integer
  loop
    item_id := (current_item->>'id')::uuid;
    grade_no := coalesce(nullif(current_item->>'edition_grade', '')::integer, 1);
    select count(*)::integer into requested_grade_count
    from jsonb_array_elements(coalesce(current_order.items, '[]'::jsonb)) as requested(value)
    where requested.value->>'id' = item_id::text
      and coalesce(nullif(requested.value->>'edition_grade', '')::integer, 1) = grade_no;
    if grade_no = 5 then
      select * into grade5_row
      from public.photography_grade5_v23_editions
      where painting_id = item_id
      for update;
      if not found or grade5_row.sold_count + requested_grade_count > grade5_row.edition_limit then
        update public.orders
        set status = 'Payment conflict', razorpay_payment_id = p_payment_id,
            shipment_status = 'Manual review',
            shipment_note = 'Payment captured after the selected Grade V Sovereign Edition became unavailable. Refund review required.'
        where id = p_order_id;
        return 'conflict';
      end if;
    else
      select * into edition_row
      from public.photography_editions
      where painting_id = item_id and grade = grade_no
      for update;
      if not found or edition_row.sold_count + requested_grade_count > edition_row.edition_limit then
        update public.orders
        set status = 'Payment conflict', razorpay_payment_id = p_payment_id,
            shipment_status = 'Manual review',
            shipment_note = 'Payment captured after the selected photography edition became unavailable. Refund review required.'
        where id = p_order_id;
        return 'conflict';
      end if;
    end if;
  end loop;

  for current_item, item_ordinal in
    select value, ordinality
    from jsonb_array_elements(coalesce(current_order.items, '[]'::jsonb)) with ordinality
    order by ordinality
  loop
    if coalesce(current_item->>'category', '') = 'Photography' then
      item_id := (current_item->>'id')::uuid;
      grade_no := coalesce(nullif(current_item->>'edition_grade', '')::integer, 1);
      if grade_no = 5 then
        update public.photography_grade5_v23_editions
        set sold_count = sold_count + 1, updated_at = now()
        where painting_id = item_id and sold_count < edition_limit
        returning sold_count, edition_limit into next_edition, edition_limit_value;
      else
        update public.photography_editions
        set sold_count = sold_count + 1, updated_at = now()
        where painting_id = item_id and grade = grade_no and sold_count < edition_limit
        returning sold_count, edition_limit into next_edition, edition_limit_value;
      end if;
      if next_edition is null then
        update public.orders
        set status = 'Payment conflict', razorpay_payment_id = p_payment_id,
            shipment_status = 'Manual review',
            shipment_note = 'Photography edition reservation requires manual review.'
        where id = p_order_id;
        return 'conflict';
      end if;
      serial_text := 'ART-' || upper(substr(replace(item_id::text, '-', ''), 1, 8)) || '-G' || grade_no || '-' || lpad(next_edition::text, 2, '0');
      current_item := current_item || jsonb_build_object(
        'edition_number', next_edition,
        'edition_total', edition_limit_value,
        'coa_serial', serial_text,
        'certificate_id', serial_text
      );
    end if;
    enriched_items := enriched_items || jsonb_build_array(current_item);
  end loop;

  update public.paintings p
  set stock_quantity = greatest(0, p.stock_quantity - requested.quantity),
      is_sold = (p.stock_quantity - requested.quantity) <= 0
  from (
    select requested_id as id, count(*)::integer as quantity
    from unnest(artwork_ids) requested_id
    group by requested_id
  ) requested
  where p.id = requested.id and coalesce(p.category, '') <> 'Photography';

  update public.orders
  set items = enriched_items,
      status = 'Paid',
      razorpay_payment_id = p_payment_id,
      paid_at = coalesce(paid_at, now()),
      shipment_status = 'Dispatch processing'
  where id = p_order_id;
  return 'paid';
end;
$$;

revoke all on function public.confirm_artiste_payment_v23(uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_artiste_payment_v23(uuid, text) to service_role;
