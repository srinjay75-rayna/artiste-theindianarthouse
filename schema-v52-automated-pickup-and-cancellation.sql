-- Artiste™ Version 52 — idempotent pack-confirmed Shiprocket dispatch + pre-pack cancellation.
-- Apply after Version 51. Existing tables, payment rules, prices and commission logic are unchanged.

alter table public.orders
  add column if not exists fulfillment_status text not null default 'awaiting_packing',
  add column if not exists packed_at timestamptz,
  add column if not exists pickup_scheduled_date date,
  add column if not exists shipping_label_url text,
  add column if not exists manifest_url text,
  add column if not exists invoice_url text,
  add column if not exists courier_name text,
  add column if not exists awb_code text,
  add column if not exists cancellation_email_sent_at timestamptz,
  add column if not exists cancellation_claimed_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancellation_reason text;

alter table public.order_shipments
  add column if not exists fulfillment_status text not null default 'awaiting_packing',
  add column if not exists packed_at timestamptz,
  add column if not exists pickup_scheduled_date date,
  add column if not exists shipping_label_url text,
  add column if not exists manifest_url text,
  add column if not exists invoice_url text,
  add column if not exists pickup_operation_status text not null default 'pending',
  add column if not exists pickup_operation_started_at timestamptz,
  add column if not exists dispatch_email_sent_at timestamptz,
  add column if not exists dispatch_email_label_sent_at timestamptz,
  add column if not exists shiprocket_cancel_status text not null default 'pending',
  add column if not exists shiprocket_cancel_requested_at timestamptz,
  add column if not exists last_fulfillment_error text,
  add column if not exists shipment_creation_status text not null default 'pending',
  add column if not exists shipment_creation_started_at timestamptz;

create index if not exists order_shipments_fulfillment_status_idx
  on public.order_shipments(order_id, fulfillment_status);
create index if not exists order_shipments_shiprocket_shipment_id_idx
  on public.order_shipments(shiprocket_shipment_id);
create index if not exists order_shipments_creation_status_idx
  on public.order_shipments(order_id, shipment_creation_status);

-- Preserve Version 51 draft shipments already created with Shiprocket.
update public.order_shipments
set shipment_creation_status = 'created'
where (shiprocket_order_id is not null or shiprocket_shipment_id is not null)
  and shipment_creation_status = 'pending';

-- Preserve the existing Version 51 shipments already booked with Shiprocket.
update public.order_shipments
set fulfillment_status = 'pickup_scheduled',
    packed_at = coalesce(packed_at, pickup_requested_at, updated_at, now()),
    pickup_operation_status = 'pickup_scheduled'
where pickup_requested_at is not null
   or lower(coalesce(shipment_status, '')) like '%pickup scheduled%';

update public.order_shipments
set fulfillment_status = 'awaiting_packing',
    pickup_operation_status = 'pending'
where fulfillment_status is null
   or (fulfillment_status = 'awaiting_packing' and pickup_operation_status is null);

update public.orders o
set fulfillment_status = case
      when exists (select 1 from public.order_shipments s where s.order_id = o.id and s.fulfillment_status = 'pickup_scheduled') then 'pickup_scheduled'
      when lower(coalesce(o.status, '')) = 'cancelled' then 'cancelled'
      when lower(coalesce(o.fulfillment_status, '')) in ('in_production','packed','shipped','delivered') then o.fulfillment_status
      else coalesce(nullif(o.fulfillment_status, ''), 'awaiting_packing')
    end,
    packed_at = coalesce(o.packed_at, (
      select min(s.packed_at) from public.order_shipments s
      where s.order_id = o.id and s.fulfillment_status = 'pickup_scheduled'
    )),
    awb_code = coalesce(o.awb_code, o.shiprocket_awb_code),
    courier_name = coalesce(nullif(o.courier_name, ''), (
      select s.courier_name from public.order_shipments s
      where s.order_id = o.id and s.fulfillment_status = 'pickup_scheduled'
      order by s.group_index limit 1
    ));

-- Draft creation is also serialized against cancellation. Unknown Shiprocket
-- outcomes stay locked for Host verification instead of creating a second draft.
create or replace function public.claim_artiste_order_shipment_v52(p_shipment_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  parent_order_id uuid;
  current_order public.orders%rowtype;
  current_shipment public.order_shipments%rowtype;
begin
  select order_id into parent_order_id from public.order_shipments where id = p_shipment_id;
  if not found then return 'not_found'; end if;

  select * into current_order from public.orders where id = parent_order_id for update;
  if not found then return 'not_found'; end if;
  if lower(coalesce(current_order.status, '')) = 'cancelled'
     or lower(coalesce(current_order.fulfillment_status, '')) = 'cancelled'
     or current_order.cancellation_claimed_at is not null then
    return 'cancelled';
  end if;
  if lower(coalesce(current_order.status, '')) <> 'paid' then return 'not_paid'; end if;

  select * into current_shipment from public.order_shipments
  where id = p_shipment_id and order_id = parent_order_id for update;
  if not found then return 'not_found'; end if;
  if current_shipment.shiprocket_order_id is not null or current_shipment.shiprocket_shipment_id is not null then
    return 'already_created';
  end if;
  if current_shipment.shipment_creation_status in ('submitting', 'uncertain') then return 'needs_review'; end if;
  if current_shipment.shipment_claimed_at is not null
     and current_shipment.shipment_claimed_at > now() - interval '15 minutes' then
    return 'busy';
  end if;

  update public.order_shipments
  set shipment_claimed_at = now(),
      shipment_status = 'Creating',
      shipment_creation_status = 'submitting',
      shipment_creation_started_at = now(),
      updated_at = now()
  where id = p_shipment_id;
  return 'claimed';
end;
$$;
revoke all on function public.claim_artiste_order_shipment_v52(uuid) from public, anon, authenticated;
grant execute on function public.claim_artiste_order_shipment_v52(uuid) to service_role;

-- Serialize the first pack-confirmation click against collector cancellation.
-- The order row lock is shared by both claim functions below.
create or replace function public.claim_artiste_shipment_pickup(p_order_id uuid, p_shipment_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  current_order public.orders%rowtype;
  current_shipment public.order_shipments%rowtype;
begin
  select * into current_order from public.orders where id = p_order_id for update;
  if not found then return 'not_found'; end if;
  if lower(coalesce(current_order.status, '')) = 'cancelled'
     or lower(coalesce(current_order.fulfillment_status, '')) = 'cancelled'
     or current_order.cancellation_claimed_at is not null then
    return 'cancelled';
  end if;
  if lower(coalesce(current_order.status, '')) not in ('paid','confirmed','awaiting_packing') then
    return 'not_paid';
  end if;

  select * into current_shipment
  from public.order_shipments
  where id = p_shipment_id and order_id = p_order_id
  for update;
  if not found then return 'not_found'; end if;
  if current_shipment.pickup_requested_at is not null
     or current_shipment.fulfillment_status in ('pickup_scheduled','shipped','delivered')
     or current_shipment.pickup_operation_status = 'pickup_scheduled' then
    return 'already_scheduled';
  end if;
  if coalesce(current_shipment.shiprocket_shipment_id, '') !~ '^[1-9][0-9]*$' then return 'no_shiprocket_shipment'; end if;
  if coalesce(current_shipment.courier_id, 0) < 0 and coalesce(current_shipment.awb_code, '') = '' then return 'local_delivery'; end if;
  if current_shipment.pickup_operation_status in ('awb_assigning','pickup_submitting','uncertain') then return 'busy'; end if;

  if coalesce(current_shipment.awb_code, '') <> '' then
    update public.order_shipments
    set pickup_operation_status = 'awb_assigned',
        packed_at = coalesce(packed_at, now()),
        fulfillment_status = 'packed',
        last_fulfillment_error = null
    where id = p_shipment_id;
    return 'resume_pickup';
  end if;

  update public.order_shipments
  set pickup_operation_status = 'awb_assigning',
      pickup_operation_started_at = now(),
      packed_at = coalesce(packed_at, now()),
      fulfillment_status = 'packed',
      last_fulfillment_error = null
  where id = p_shipment_id;
  return 'claimed';
end;
$$;

revoke all on function public.claim_artiste_shipment_pickup(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_artiste_shipment_pickup(uuid, uuid) to service_role;

-- Reserve the order against concurrent dispatch while Shiprocket draft cancellation runs.
create or replace function public.claim_artiste_order_cancellation(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  current_order public.orders%rowtype;
begin
  select * into current_order from public.orders where id = p_order_id for update;
  if not found then return 'not_found'; end if;
  if lower(coalesce(current_order.status, '')) = 'cancelled' then return 'already_cancelled'; end if;
  if lower(coalesce(current_order.status, '')) <> 'paid' then return 'not_paid'; end if;
  if current_order.cancellation_claimed_at is not null then return 'already_claimed'; end if;
  if exists (
       select 1 from public.order_shipments s
       where s.order_id = p_order_id
         and s.shiprocket_shipment_id is null
         and s.shiprocket_order_id is null
         and s.shipment_creation_status in ('submitting','uncertain')
     ) then
    return 'dispatch_in_progress';
  end if;
  if current_order.packed_at is not null
     or coalesce(nullif(lower(current_order.fulfillment_status), ''), 'awaiting_packing') not in ('awaiting_packing','in_preparation','in preparation')
     or exists (
       select 1 from public.order_shipments s
       where s.order_id = p_order_id
         and (s.packed_at is not null
           or s.pickup_requested_at is not null
           or coalesce(nullif(lower(s.fulfillment_status), ''), 'awaiting_packing') not in ('awaiting_packing','in_preparation','in preparation')
           or s.pickup_operation_status in ('awb_assigning','awb_assigned','pickup_submitting','uncertain'))
     ) then
    return 'blocked_packed';
  end if;
  update public.orders set cancellation_claimed_at = now() where id = p_order_id;
  return 'claimed';
end;
$$;

revoke all on function public.claim_artiste_order_cancellation(uuid) from public, anon, authenticated;
grant execute on function public.claim_artiste_order_cancellation(uuid) to service_role;

-- Atomically mark a custom photography order as in production before the partner email is sent.
-- The same order-row lock prevents a collector cancellation from racing with production start.
create or replace function public.claim_artiste_photo_order_production(p_order_id uuid, p_shipment_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  current_order public.orders%rowtype;
  current_shipment public.order_shipments%rowtype;
begin
  select * into current_order from public.orders where id = p_order_id for update;
  if not found then return 'not_found'; end if;
  if lower(coalesce(current_order.status, '')) = 'cancelled'
     or lower(coalesce(current_order.fulfillment_status, '')) = 'cancelled'
     or current_order.cancellation_claimed_at is not null then
    return 'cancelled';
  end if;
  if lower(coalesce(current_order.status, '')) <> 'paid' then return 'not_paid'; end if;
  if lower(coalesce(current_order.fulfillment_status, '')) in ('pickup_scheduled','packed','shipped','delivered') then
    return 'already_scheduled';
  end if;

  select * into current_shipment
  from public.order_shipments
  where id = p_shipment_id and order_id = p_order_id
  for update;
  if not found then return 'not_found'; end if;
  if lower(coalesce(current_shipment.fulfillment_status, '')) in ('cancelled','pickup_scheduled','packed','shipped','delivered')
     or current_shipment.packed_at is not null
     or current_shipment.pickup_requested_at is not null then
    return 'already_scheduled';
  end if;

  update public.order_shipments
  set fulfillment_status = 'in_production',
      shipment_status = 'In Production',
      updated_at = now()
  where id = p_shipment_id;

  update public.orders
  set fulfillment_status = 'in_production',
      shipment_status = 'In Production'
  where id = p_order_id
    and cancellation_claimed_at is null
    and lower(coalesce(fulfillment_status, '')) not in ('pickup_scheduled','packed','shipped','delivered','cancelled');
  return 'marked';
end;
$$;

revoke all on function public.claim_artiste_photo_order_production(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_artiste_photo_order_production(uuid, uuid) to service_role;

-- Atomically cancel a paid order only while every shipment is still awaiting packing.
-- Inventory restoration uses the same item JSON and canonical grade helper as the v49/v23 payment RPCs.
create or replace function public.cancel_artiste_order_before_packing(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  current_order public.orders%rowtype;
  current_item jsonb;
  item_id uuid;
  item_quantity integer;
  grade_no integer;
begin
  select * into current_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then return 'not_found'; end if;
  if lower(coalesce(current_order.status, '')) = 'cancelled' then return 'already_cancelled'; end if;
  if lower(coalesce(current_order.status, '')) <> 'paid' then return 'not_paid'; end if;
  if current_order.cancellation_claimed_at is null then return 'not_claimed'; end if;

  if exists (
    select 1 from public.order_shipments s
    where s.order_id = p_order_id
      and (
        s.packed_at is not null
        or s.pickup_requested_at is not null
        or coalesce(nullif(lower(s.fulfillment_status), ''), 'awaiting_packing') not in ('awaiting_packing','in_preparation','in preparation')
        or lower(coalesce(s.shipment_status, '')) like '%pickup scheduled%'
      )
  ) or current_order.packed_at is not null
    or coalesce(nullif(lower(current_order.fulfillment_status), ''), 'awaiting_packing') not in ('awaiting_packing','in_preparation','in preparation') then
    return 'blocked_packed';
  end if;

  for current_item in
    select value from jsonb_array_elements(coalesce(current_order.items, '[]'::jsonb))
  loop
    if coalesce(current_item->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      continue;
    end if;
    item_id := (current_item->>'id')::uuid;
    -- Version 51 payment confirmation consumes one inventory unit per JSON item.
    -- Restore one unit here as well; do not infer quantity from an optional UI field.
    item_quantity := 1;

    if coalesce(current_item->>'category', '') = 'Photography' then
      grade_no := public.artiste_canonical_photography_grade(current_item);
      if grade_no = 5 then
        update public.photography_grade5_v23_editions
        set sold_count = greatest(0, sold_count - item_quantity), updated_at = now()
        where painting_id = item_id;
      else
        update public.photography_editions
        set sold_count = greatest(0, sold_count - item_quantity), updated_at = now()
        where painting_id = item_id and grade = grade_no;
      end if;
    else
      update public.paintings
      set stock_quantity = coalesce(stock_quantity, 0) + item_quantity,
          is_sold = false,
          updated_at = now()
      where id = item_id;
    end if;
  end loop;

  -- Match the Version 49 payment RPC's legacy painting_id fallback when the
  -- order item array has no usable artwork UUIDs.
  if not exists (
    select 1 from jsonb_array_elements(coalesce(current_order.items, '[]'::jsonb)) item
    where coalesce(item->>'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) and current_order.painting_id is not null then
    update public.paintings
    set stock_quantity = coalesce(stock_quantity, 0) + 1,
        is_sold = false,
        updated_at = now()
    where id = current_order.painting_id;
  end if;

  update public.order_shipments
  set fulfillment_status = 'cancelled',
      shipment_status = 'Cancelled by collector',
      shipment_note = 'The collector cancelled this order before packing. Full refund is due to the original payment method.',
      updated_at = now()
  where order_id = p_order_id;

  update public.orders
  set status = 'Cancelled',
      fulfillment_status = 'cancelled',
      cancelled_at = now(),
      cancellation_reason = 'Collector cancellation before packing',
      shipment_status = 'Cancelled by collector — refund due',
      shipment_note = 'Cancelled before packing. Host to initiate the full Razorpay refund to the original payment method within 5–7 business days.'
  where id = p_order_id;

  return 'cancelled';
end;
$$;

revoke all on function public.cancel_artiste_order_before_packing(uuid) from public, anon, authenticated;
grant execute on function public.cancel_artiste_order_before_packing(uuid) to service_role;
