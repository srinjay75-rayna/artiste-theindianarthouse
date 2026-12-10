-- Artiste™ post-payment fulfilment and notification reliability update.
-- Run once in Supabase SQL editor before deploying the matching application patch.

alter table public.orders add column if not exists notifications_sent boolean not null default false;
alter table public.orders add column if not exists notifications_sent_at timestamptz;
alter table public.orders add column if not exists tracking_url text;
alter table public.order_shipments add column if not exists tracking_url text;

create index if not exists orders_notifications_pending_idx
  on public.orders(notifications_sent, paid_at) where status = 'Paid';

create or replace function public.confirm_artiste_payment(p_order_id uuid, p_payment_id text)
returns text language plpgsql security definer set search_path = public as $$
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
  next_edition integer;
  edition_limit_value integer;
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
    begin artwork_ids := array[current_order.painting_id::uuid];
    exception when others then return 'conflict'; end;
  end if;

  perform id from public.paintings where id = any(artwork_ids) order by id for update;
  select count(*) into requested_count from (select distinct unnest(artwork_ids) as id) requested;
  select count(*) into available_count
  from public.paintings p
  where p.id = any(artwork_ids) and p.is_approved = true and p.is_sold = false
    and p.stock_quantity >= (select count(*) from unnest(artwork_ids) requested_id where requested_id = p.id);
  if available_count <> requested_count then
    update public.orders set status = 'Payment conflict', razorpay_payment_id = p_payment_id, shipment_status = 'Manual review', shipment_note = 'Payment captured but one or more artworks had insufficient stock or were unavailable. Refund review required.' where id = p_order_id;
    return 'conflict';
  end if;

  -- Lock all photography edition rows before validating any counters, avoiding
  -- concurrent sales of the final copy of the same grade.
  for current_item, item_ordinal in
    select value, ordinality from jsonb_array_elements(coalesce(current_order.items, '[]'::jsonb)) with ordinality
    where coalesce(value->>'category', '') = 'Photography' order by (value->>'id'), (value->>'edition_grade')::integer
  loop
    item_id := (current_item->>'id')::uuid;
    grade_no := coalesce(nullif(current_item->>'edition_grade','')::integer, 1);
    select * into edition_row from public.photography_editions where painting_id = item_id and grade = grade_no for update;
    if not found or edition_row.sold_count >= edition_row.edition_limit then
      update public.orders set status = 'Payment conflict', razorpay_payment_id = p_payment_id, shipment_status = 'Manual review', shipment_note = 'Payment captured after the selected photography edition became unavailable. Refund review required.' where id = p_order_id;
      return 'conflict';
    end if;
  end loop;

  for current_item, item_ordinal in
    select value, ordinality from jsonb_array_elements(coalesce(current_order.items, '[]'::jsonb)) with ordinality order by ordinality
  loop
    if coalesce(current_item->>'category', '') = 'Photography' then
      item_id := (current_item->>'id')::uuid;
      grade_no := coalesce(nullif(current_item->>'edition_grade','')::integer, 1);
      update public.photography_editions set sold_count = sold_count + 1, updated_at = now()
        where painting_id = item_id and grade = grade_no and sold_count < edition_limit
        returning sold_count, edition_limit into next_edition, edition_limit_value;
      if next_edition is null then
        update public.orders set status = 'Payment conflict', razorpay_payment_id = p_payment_id, shipment_status = 'Manual review', shipment_note = 'Photography edition reservation requires manual review.' where id = p_order_id;
        return 'conflict';
      end if;
      serial_text := 'ART-COA-2026-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20));
      current_item := current_item || jsonb_build_object('edition_number', next_edition, 'edition_total', edition_limit_value, 'coa_serial', serial_text, 'certificate_id', serial_text);
    end if;
    enriched_items := enriched_items || jsonb_build_array(current_item);
  end loop;

  -- Original paintings are one-off acquisitions. Lock and mark each purchased
  -- original SOLD immediately; photography edition availability is tracked in
  -- the edition-counter tables above.
  update public.paintings p
  set stock_quantity = 0, is_sold = true
  where p.id = any(artwork_ids) and coalesce(p.category, '') <> 'Photography';

  update public.orders set items = enriched_items, status = 'Paid', razorpay_payment_id = p_payment_id, paid_at = coalesce(paid_at, now()), shipment_status = 'Dispatch processing' where id = p_order_id;
  return 'paid';
end;
$$;
revoke all on function public.confirm_artiste_payment(uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_artiste_payment(uuid, text) to service_role;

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
      serial_text := 'ART-COA-2026-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20));
      current_item := current_item || jsonb_build_object(
        'edition_number', next_edition,
        'edition_total', edition_limit_value,
        'coa_serial', serial_text,
        'certificate_id', serial_text
      );
    end if;
    enriched_items := enriched_items || jsonb_build_array(current_item);
  end loop;

  -- Original paintings are one-off acquisitions. Lock and mark each purchased
  -- original SOLD immediately; photography edition availability is tracked in
  -- the edition-counter tables above.
  update public.paintings p
  set stock_quantity = 0, is_sold = true
  where p.id = any(artwork_ids) and coalesce(p.category, '') <> 'Photography';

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
