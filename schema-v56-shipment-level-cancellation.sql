-- Artiste™ V56 — per-shipment collector cancellation and inventory restoration.
-- Additive only: this migration creates one new function and does not alter
-- existing tables, columns, triggers, or RPC functions.
-- Prerequisites: V49 canonical photography grade mapping and V52 shipment state.

begin;

create or replace function public.artiste_cancel_order_shipment_v56(
  p_order_id uuid,
  p_shipment_id uuid default null,
  p_action text default 'claim',
  p_refund_id text default null,
  p_refund_amount_paise bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_order public.orders%rowtype;
  current_shipment public.order_shipments%rowtype;
  target_shipment public.order_shipments%rowtype;
  current_item jsonb;
  item_id uuid;
  grade_no integer;
  item_is_photography boolean;
  active_count integer := 0;
  target_count integer := 0;
  remaining_count integer := 0;
  remaining_stock integer := 0;
  grade_row_count integer := 0;
  now_at timestamptz := now();
  cancelled_at_value timestamptz;
  note_payload jsonb;
  claimed_at_value timestamptz;
  recovered_claim_at timestamptz;
  target_items jsonb := '[]'::jsonb;
  target_shipments jsonb := '[]'::jsonb;
  updated_order_items jsonb := '[]'::jsonb;
  cancelled_item_ids text[] := array[]::text[];
  selected_ids uuid[] := array[]::uuid[];
  is_full_cancellation boolean := false;
  marker_prefix constant text := 'ARTISTE_V56_CANCEL:';
begin
  if p_order_id is null then
    return jsonb_build_object('status', 'invalid_order');
  end if;

  if lower(coalesce(p_action, 'claim')) = 'claim' then
    select * into current_order
    from public.orders
    where id = p_order_id
    for update;

    if not found then return jsonb_build_object('status', 'not_found'); end if;
    if lower(coalesce(current_order.status, '')) in ('cancelled', 'canceled')
      or lower(coalesce(current_order.fulfillment_status, '')) in ('cancelled', 'canceled') then
      return jsonb_build_object('status', 'already_cancelled');
    end if;
    if lower(coalesce(current_order.status, '')) <> 'paid' then
      return jsonb_build_object('status', 'not_paid');
    end if;

    -- Lock all child rows in a stable order. The parent lock serializes refund
    -- reservations for this Razorpay payment, including distinct shipment IDs.
    perform s.id
    from public.order_shipments s
    where s.order_id = p_order_id
    order by s.group_index, s.id
    for update;

    -- Recover a claim left behind by a process crash after 15 minutes. Its
    -- original status/note are restored before another caller may reserve it.
    for current_shipment in
      select * from public.order_shipments s
      where s.order_id = p_order_id
        and lower(coalesce(s.shipment_status, '')) = 'cancellation processing'
      order by s.group_index, s.id
      for update
    loop
      if left(coalesce(current_shipment.shipment_note, ''), length(marker_prefix)) <> marker_prefix then
        return jsonb_build_object('status', 'already_processing');
      end if;
      begin
        note_payload := substring(current_shipment.shipment_note from length(marker_prefix) + 1)::jsonb;
        claimed_at_value := nullif(note_payload->>'claimed_at', '')::timestamptz;
      exception when others then
        return jsonb_build_object('status', 'already_processing');
      end;
      if claimed_at_value is null or now_at - claimed_at_value < interval '15 minutes' then
        return jsonb_build_object('status', 'already_processing');
      end if;
      recovered_claim_at := claimed_at_value;
      update public.order_shipments
      set shipment_status = coalesce(note_payload->>'previous_shipment_status', 'Pending'),
          shipment_note = nullif(note_payload->>'previous_shipment_note', ''),
          updated_at = now_at
      where id = current_shipment.id;
    end loop;

    if current_order.cancellation_claimed_at is not null then
      if recovered_claim_at is null or current_order.cancellation_claimed_at <> recovered_claim_at then
        return jsonb_build_object('status', 'already_processing');
      end if;
      update public.orders
      set cancellation_claimed_at = null
      where id = p_order_id and cancellation_claimed_at = recovered_claim_at;
    end if;

    select count(*) into active_count
    from public.order_shipments s
    where s.order_id = p_order_id
      and lower(coalesce(s.fulfillment_status, '')) not in ('cancelled', 'canceled')
      and lower(coalesce(s.shipment_status, '')) not in ('cancelled', 'canceled', 'cancelled by customer', 'cancelled by collector');
    if active_count = 0 then return jsonb_build_object('status', 'no_active_shipments'); end if;

    if p_shipment_id is not null and not exists (
      select 1 from public.order_shipments s
      where s.id = p_shipment_id and s.order_id = p_order_id
    ) then
      return jsonb_build_object('status', 'not_found');
    end if;

    -- Validate every requested shipment before reserving any of them.
    for target_shipment in
      select * from public.order_shipments s
      where s.order_id = p_order_id
        and (p_shipment_id is null or s.id = p_shipment_id)
        and lower(coalesce(s.fulfillment_status, '')) not in ('cancelled', 'canceled')
        and lower(coalesce(s.shipment_status, '')) not in ('cancelled', 'canceled', 'cancelled by customer', 'cancelled by collector')
      order by s.group_index, s.id
    loop
      target_count := target_count + 1;
      item_is_photography := lower(coalesce(target_shipment.dispatch_type, '')) = 'print_lab'
        or exists (
          select 1
          from jsonb_array_elements(
            case when jsonb_typeof(coalesce(target_shipment.items, '[]'::jsonb)) = 'array'
              then coalesce(target_shipment.items, '[]'::jsonb) else '[]'::jsonb end
          ) item(value)
          where lower(coalesce(item.value->>'category', '')) like '%photography%'
             or lower(coalesce(item.value->>'creator_role', '')) = 'photographer'
             or lower(coalesce(item.value->>'print_lab_managed', 'false')) = 'true'
             or nullif(trim(coalesce(item.value->>'edition_grade', '')), '') is not null
        );

      if item_is_photography then
        if current_order.created_at is null or now_at < current_order.created_at
          or now_at > current_order.created_at + interval '2 hours' then
          return jsonb_build_object('status', 'photography_window_closed');
        end if;
        if lower(coalesce(target_shipment.fulfillment_status, '')) not in ('', 'awaiting_packing', 'in_preparation', 'in preparation', 'in_production') then
          return jsonb_build_object('status', 'blocked_packed');
        end if;
      else
        if current_order.created_at is null or now_at < current_order.created_at
          or now_at > current_order.created_at + interval '24 hours' then
          return jsonb_build_object('status', 'painting_window_closed');
        end if;
        if lower(coalesce(target_shipment.fulfillment_status, '')) not in ('', 'awaiting_packing')
          or lower(coalesce(target_shipment.shipment_status, '')) ~ 'in[_ ]+preparation|in[_ ]+production' then
          return jsonb_build_object('status', 'blocked_packed');
        end if;
      end if;

      if nullif(trim(coalesce(target_shipment.awb_code, '')), '') is not null
        or target_shipment.packed_at is not null
        or target_shipment.pickup_requested_at is not null
        or lower(coalesce(target_shipment.pickup_operation_status, '')) in ('awb_assigning', 'awb_assigned', 'pickup_submitting', 'uncertain', 'pickup_scheduled')
        or lower(coalesce(target_shipment.shipment_status, '')) ~ '(pickup scheduled|pickup generated|awb assigned|packed|shipped|in transit|out for delivery|delivered|collection completed)' then
        return jsonb_build_object('status', 'blocked_packed');
      end if;

      if lower(coalesce(target_shipment.shipment_creation_status, '')) in ('submitting', 'uncertain') then
        return jsonb_build_object('status', 'dispatch_in_progress');
      end if;
    end loop;

    if target_count = 0 then
      if p_shipment_id is not null then return jsonb_build_object('status', 'already_cancelled'); end if;
      return jsonb_build_object('status', 'no_active_shipments');
    end if;

    update public.orders
    set cancellation_claimed_at = now_at
    where id = p_order_id and cancellation_claimed_at is null;

    for target_shipment in
      select * from public.order_shipments s
      where s.order_id = p_order_id
        and (p_shipment_id is null or s.id = p_shipment_id)
        and lower(coalesce(s.fulfillment_status, '')) not in ('cancelled', 'canceled')
        and lower(coalesce(s.shipment_status, '')) not in ('cancelled', 'canceled', 'cancelled by customer', 'cancelled by collector')
      order by s.group_index, s.id
      for update
    loop
      update public.order_shipments
      set shipment_status = 'Cancellation Processing',
          shipment_note = marker_prefix || jsonb_build_object(
            'claimed_at', now_at,
            'previous_shipment_status', target_shipment.shipment_status,
            'previous_shipment_note', target_shipment.shipment_note
          )::text,
          updated_at = now_at
      where id = target_shipment.id;
      target_shipments := target_shipments || jsonb_build_array(to_jsonb(target_shipment));
    end loop;

    return jsonb_build_object(
      'status', 'claimed',
      'shipments', target_shipments,
      'active_count', active_count,
      'target_count', target_count,
      'order_created_at', current_order.created_at
    );
  end if;

  if lower(coalesce(p_action, '')) = 'release' then
    perform o.id from public.orders o where o.id = p_order_id for update;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    perform s.id from public.order_shipments s
    where s.order_id = p_order_id
    order by s.group_index, s.id
    for update;
    for current_shipment in
      select * from public.order_shipments s
      where s.order_id = p_order_id
        and (p_shipment_id is null or s.id = p_shipment_id)
        and lower(coalesce(s.shipment_status, '')) = 'cancellation processing'
        and left(coalesce(s.shipment_note, ''), length(marker_prefix)) = marker_prefix
      for update
    loop
      note_payload := substring(current_shipment.shipment_note from length(marker_prefix) + 1)::jsonb;
      claimed_at_value := nullif(note_payload->>'claimed_at', '')::timestamptz;
      update public.order_shipments
      set shipment_status = coalesce(note_payload->>'previous_shipment_status', 'Pending'),
          shipment_note = nullif(note_payload->>'previous_shipment_note', ''),
          updated_at = now()
      where id = current_shipment.id;
      update public.orders
      set cancellation_claimed_at = null
      where id = p_order_id and cancellation_claimed_at = claimed_at_value;
    end loop;
    return jsonb_build_object('status', 'released');
  end if;

  if lower(coalesce(p_action, '')) = 'finalize' then
    if nullif(trim(coalesce(p_refund_id, '')), '') is null
      or coalesce(p_refund_amount_paise, 0) <= 0 then
      return jsonb_build_object('status', 'invalid_refund');
    end if;

    select * into current_order
    from public.orders
    where id = p_order_id
    for update;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    if lower(coalesce(current_order.status, '')) not in ('paid', 'cancelled', 'canceled') then
      return jsonb_build_object('status', 'not_paid');
    end if;
    perform s.id from public.order_shipments s
    where s.order_id = p_order_id
    order by s.group_index, s.id
    for update;

    cancelled_at_value := now();
    for current_shipment in
      select * from public.order_shipments s
      where s.order_id = p_order_id
        and (p_shipment_id is null or s.id = p_shipment_id)
        and lower(coalesce(s.shipment_status, '')) = 'cancellation processing'
        and left(coalesce(s.shipment_note, ''), length(marker_prefix)) = marker_prefix
      order by s.group_index, s.id
      for update
    loop
      target_count := target_count + 1;
      target_items := case when jsonb_typeof(coalesce(current_shipment.items, '[]'::jsonb)) = 'array'
        then coalesce(current_shipment.items, '[]'::jsonb) else '[]'::jsonb end;

      for current_item in select value from jsonb_array_elements(target_items)
      loop
        if coalesce(current_item->>'id', current_item->>'painting_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          continue;
        end if;
        item_id := coalesce(nullif(current_item->>'id', ''), current_item->>'painting_id')::uuid;
        item_is_photography := lower(coalesce(current_shipment.dispatch_type, '')) = 'print_lab'
          or lower(coalesce(current_item->>'category', '')) like '%photography%'
          or lower(coalesce(current_item->>'creator_role', '')) = 'photographer'
          or lower(coalesce(current_item->>'print_lab_managed', 'false')) = 'true'
          or nullif(trim(coalesce(current_item->>'edition_grade', '')), '') is not null;

        if item_is_photography then
          grade_no := public.artiste_canonical_photography_grade(current_item);
          if grade_no = 5 then
            update public.photography_grade5_v23_editions
            set sold_count = greatest(0, sold_count - 1), updated_at = now()
            where painting_id = item_id;
          else
            update public.photography_editions
            set sold_count = greatest(0, sold_count - 1), updated_at = now()
            where painting_id = item_id and grade = grade_no;
          end if;
          select count(*), coalesce(sum(greatest(edition_limit - sold_count, 0)), 0)::integer
          into grade_row_count, remaining_stock
          from public.photography_editions
          where painting_id = item_id and grade between 1 and 4;
          if grade_row_count > 0 then
            update public.paintings
            set stock_quantity = remaining_stock,
                is_sold = remaining_stock <= 0,
                updated_at = now()
            where id = item_id;
          end if;
        else
          update public.paintings
          set is_sold = false,
              stock_quantity = 1,
              updated_at = now()
          where id = item_id;
        end if;

        selected_ids := array_append(selected_ids, item_id);
        cancelled_item_ids := array_append(cancelled_item_ids, item_id::text);
      end loop;

      update public.order_shipments
      set fulfillment_status = 'cancelled',
          shipment_status = 'Cancelled by Customer',
          shipment_note = 'Cancelled by customer before packing; Razorpay refund initiated.',
          updated_at = cancelled_at_value
      where id = current_shipment.id;
    end loop;

    if target_count = 0 then
      if p_shipment_id is not null and exists (
        select 1 from public.order_shipments s where s.id = p_shipment_id and s.order_id = p_order_id
          and lower(coalesce(s.fulfillment_status, '')) in ('cancelled', 'canceled')
      ) then
        return jsonb_build_object('status', 'already_cancelled');
      end if;
      return jsonb_build_object('status', 'claim_missing');
    end if;

    if jsonb_typeof(coalesce(current_order.items, '[]'::jsonb)) = 'array' then
      select coalesce(jsonb_agg(
        case
          when coalesce(value->>'id', value->>'painting_id', '') = any(cancelled_item_ids)
            then value || jsonb_build_object('cancelled_at', cancelled_at_value, 'refund_id', p_refund_id)
          else value
        end order by ordinality
      ), '[]'::jsonb)
      into updated_order_items
      from jsonb_array_elements(current_order.items) with ordinality as item(value, ordinality);
    else
      updated_order_items := coalesce(current_order.items, '[]'::jsonb);
    end if;

    select count(*) into remaining_count
    from public.order_shipments s
    where s.order_id = p_order_id
      and lower(coalesce(s.fulfillment_status, '')) not in ('cancelled', 'canceled')
      and lower(coalesce(s.shipment_status, '')) not in ('cancelled', 'canceled', 'cancelled by customer', 'cancelled by collector');
    is_full_cancellation := remaining_count = 0;

    update public.orders
    set items = updated_order_items,
        status = case when is_full_cancellation then 'cancelled' else 'paid' end,
        fulfillment_status = case when is_full_cancellation then 'cancelled' else fulfillment_status end,
        shipment_status = case when is_full_cancellation then 'Cancelled by Customer' else 'Partially Cancelled' end,
        cancelled_at = case when is_full_cancellation then cancelled_at_value else cancelled_at end,
        cancellation_reason = case when is_full_cancellation
          then 'Customer cancelled all remaining shipments; Razorpay refund initiated.'
          else concat_ws(' | ', nullif(cancellation_reason, ''), 'Customer cancelled shipment(s); partial Razorpay refund initiated.') end,
        cancellation_claimed_at = null,
        updated_at = cancelled_at_value
    where id = p_order_id;

    return jsonb_build_object(
      'status', 'finalized',
      'order_cancelled', is_full_cancellation,
      'remaining_active_shipments', remaining_count,
      'cancelled_at', cancelled_at_value,
      'cancelled_item_ids', to_jsonb(cancelled_item_ids),
      'shipment_count_cancelled', target_count,
      'refund_id', p_refund_id,
      'refund_amount_paise', p_refund_amount_paise
    );
  end if;

  return jsonb_build_object('status', 'invalid_action');
end;
$$;

revoke all on function public.artiste_cancel_order_shipment_v56(uuid, uuid, text, text, bigint) from public, anon, authenticated;
grant execute on function public.artiste_cancel_order_shipment_v56(uuid, uuid, text, text, bigint) to service_role;

commit;
