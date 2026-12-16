-- Artiste™ Version 49 — canonical photography substrate / COA grade mapping.
-- Apply this migration to Supabase before deploying the matching application files.
-- Prerequisites: the existing Grade V (V23) edition table/RPC and post-payment V43
-- automation migration must already be installed on this database.
-- It preserves payment idempotency, stock locks, edition locks and service-role grants.

-- V49: Resolve photography edition grade from the selected master substrate.
-- In particular, Grade II Canvas (400 gsm Daguerre Canvas) must reserve Grade II,
-- even if an older client snapshot still carries the retired Grade III Canvas number.
create or replace function public.artiste_canonical_photography_grade(p_item jsonb)
returns integer
language sql
immutable
parallel safe
as $$
  select case
    when lower(coalesce(p_item->>'photography_substrate_key', '')) in ('', 'grade_2', 'grade_3')
      and concat_ws(' ', p_item->>'photography_substrate_label', p_item->>'photography_material_label', p_item->>'edition_grade_name', p_item->>'substrate_specs', p_item->>'medium', p_item->>'substrate') ~* '(daguerre.{0,40}canvas|400\s*gsm.{0,40}canvas|canvas.{0,40}400\s*gsm)' then 2
    when lower(coalesce(p_item->>'photography_substrate_key', '')) = 'grade_1' then 1
    when lower(coalesce(p_item->>'photography_substrate_key', '')) = 'grade_2' then 2
    when lower(coalesce(p_item->>'photography_substrate_key', '')) = 'grade_2_canvas' then 2
    when lower(coalesce(p_item->>'photography_substrate_key', '')) = 'grade_3' then 3
    when lower(coalesce(p_item->>'photography_substrate_key', '')) = 'grade_4' then 4
    when lower(coalesce(p_item->>'photography_substrate_key', '')) = 'grade_5' then 5
    when concat_ws(' ', p_item->>'photography_substrate_label', p_item->>'photography_material_label', p_item->>'edition_grade_name', p_item->>'substrate_specs', p_item->>'medium', p_item->>'substrate') ~* '(daguerre.{0,40}canvas|400\s*gsm.{0,40}canvas|canvas.{0,40}400\s*gsm)' then 2
    when coalesce(p_item->>'edition_grade', '') ~ '^[1-5]$' then (p_item->>'edition_grade')::integer
    else 1
  end;
$$;
revoke all on function public.artiste_canonical_photography_grade(jsonb) from public, anon, authenticated;
grant execute on function public.artiste_canonical_photography_grade(jsonb) to service_role;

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
  substrate_key text;
  grade_label text;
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
    where coalesce(value->>'category', '') = 'Photography' order by (value->>'id'), public.artiste_canonical_photography_grade(value)
  loop
    item_id := (current_item->>'id')::uuid;
    grade_no := public.artiste_canonical_photography_grade(current_item);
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
      substrate_key := lower(trim(coalesce(current_item->>'photography_substrate_key', '')));
      if substrate_key in ('', 'grade_2', 'grade_3')
        and concat_ws(' ', current_item->>'photography_substrate_label', current_item->>'photography_material_label', current_item->>'edition_grade_name', current_item->>'substrate_specs', current_item->>'medium', current_item->>'substrate') ~* '(daguerre.{0,40}canvas|400\s*gsm.{0,40}canvas|canvas.{0,40}400\s*gsm)' then
        substrate_key := 'grade_2_canvas';
      elsif substrate_key not in ('grade_1','grade_2','grade_2_canvas','grade_3','grade_4','grade_5') then
        substrate_key := '';
      end if;
      grade_no := public.artiste_canonical_photography_grade(current_item);
      update public.photography_editions set sold_count = sold_count + 1, updated_at = now()
        where painting_id = item_id and grade = grade_no and sold_count < edition_limit
        returning sold_count, edition_limit into next_edition, edition_limit_value;
      if next_edition is null then
        update public.orders set status = 'Payment conflict', razorpay_payment_id = p_payment_id, shipment_status = 'Manual review', shipment_note = 'Photography edition reservation requires manual review. Canonical substrate grade/capacity was unavailable; no mismatched COA serial was issued.' where id = p_order_id;
        return 'conflict';
      end if;
      grade_label := case
        when substrate_key = 'grade_2_canvas' then 'Grade II Canvas'
        when grade_no = 1 then 'Grade I'
        when grade_no = 2 then 'Grade II'
        when grade_no = 3 then 'Grade III'
        when grade_no = 4 then 'Grade IV'
        when grade_no = 5 then 'Grade V'
        else 'Grade I'
      end;
      current_item := current_item || jsonb_build_object('edition_grade', grade_no, 'edition_grade_name', grade_label, 'photography_substrate_label', grade_label);
      if substrate_key <> '' then
        current_item := current_item || jsonb_build_object('photography_substrate_key', substrate_key);
      end if;
      if substrate_key = 'grade_2_canvas' then
        current_item := current_item || jsonb_build_object(
          'photography_material_label', 'Hahnemühle Daguerre Canvas 400 gsm',
          'substrate_specs', 'Hahnemühle Daguerre Canvas 400 gsm · Polycotton Archival Canvas · Gallery Wrap presentation'
        );
      end if;
      serial_text := 'ART-' || upper(substr(replace(item_id::text, '-', ''), 1, 8)) || '-G' || grade_no || '-' || lpad(next_edition::text, 2, '0');
      current_item := current_item || jsonb_build_object('edition_number', next_edition, 'edition_total', edition_limit_value, 'coa_serial', serial_text, 'certificate_id', serial_text);
    end if;
    enriched_items := enriched_items || jsonb_build_array(current_item);
  end loop;

  update public.paintings p
  set stock_quantity = greatest(0, p.stock_quantity - requested.quantity),
      is_sold = (p.stock_quantity - requested.quantity) <= 0
  from (select requested_id as id, count(*)::integer as quantity from unnest(artwork_ids) requested_id group by requested_id) requested
  where p.id = requested.id and coalesce(p.category, '') <> 'Photography';

  update public.orders set items = enriched_items, status = 'Paid', razorpay_payment_id = p_payment_id, paid_at = coalesce(paid_at, now()), shipment_status = 'Dispatch processing' where id = p_order_id;
  return 'paid';
end;
$$;
revoke all on function public.confirm_artiste_payment(uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_artiste_payment(uuid, text) to service_role;

-- Keep Grade V / Sovereign payment confirmation on the same canonical substrate
-- mapping. Mixed baskets can contain Grade V plus a legacy Grade III Canvas item.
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
  substrate_key text;
  grade_label text;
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
    order by (value->>'id'), public.artiste_canonical_photography_grade(value)
  loop
    item_id := (current_item->>'id')::uuid;
    grade_no := public.artiste_canonical_photography_grade(current_item);
    select count(*)::integer into requested_grade_count
    from jsonb_array_elements(coalesce(current_order.items, '[]'::jsonb)) as requested(value)
    where requested.value->>'id' = item_id::text
      and public.artiste_canonical_photography_grade(requested.value) = grade_no;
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
      substrate_key := lower(trim(coalesce(current_item->>'photography_substrate_key', '')));
      if substrate_key in ('', 'grade_2', 'grade_3')
        and concat_ws(' ', current_item->>'photography_substrate_label', current_item->>'photography_material_label', current_item->>'edition_grade_name', current_item->>'substrate_specs', current_item->>'medium', current_item->>'substrate') ~* '(daguerre.{0,40}canvas|400\s*gsm.{0,40}canvas|canvas.{0,40}400\s*gsm)' then
        substrate_key := 'grade_2_canvas';
      elsif substrate_key not in ('grade_1','grade_2','grade_2_canvas','grade_3','grade_4','grade_5') then
        substrate_key := '';
      end if;
      grade_no := public.artiste_canonical_photography_grade(current_item);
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
      grade_label := case
        when substrate_key = 'grade_2_canvas' then 'Grade II Canvas'
        when grade_no = 1 then 'Grade I'
        when grade_no = 2 then 'Grade II'
        when grade_no = 3 then 'Grade III'
        when grade_no = 4 then 'Grade IV'
        when grade_no = 5 then 'The Sovereign Baryta (Single Edition 1 of 1)'
        else 'Grade I'
      end;
      current_item := current_item || jsonb_build_object(
        'edition_grade', grade_no,
        'edition_grade_name', grade_label,
        'photography_substrate_label', grade_label,
        'edition_number', next_edition,
        'edition_total', edition_limit_value
      );
      if substrate_key <> '' then
        current_item := current_item || jsonb_build_object('photography_substrate_key', substrate_key);
      end if;
      if substrate_key = 'grade_2_canvas' then
        current_item := current_item || jsonb_build_object(
          'photography_material_label', 'Hahnemühle Daguerre Canvas 400 gsm',
          'substrate_specs', 'Hahnemühle Daguerre Canvas 400 gsm · Polycotton Archival Canvas · Gallery Wrap presentation'
        );
      end if;
      serial_text := 'ART-COA-2026-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20));
      current_item := current_item || jsonb_build_object(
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
