-- Artiste V22.1 additive migration.
-- Idempotent: adds only the requested columns and new Grade V edition objects.
-- Existing rows, the original photography_editions table, the original
-- confirm_artiste_payment function, payment records, ledger rows and RLS
-- policies are not rewritten or removed.

-- Photographer experience and Grade I fee defaults.
alter table public.artists
  add column if not exists experience_years_15_plus boolean not null default false;

alter table public.artists
  add column if not exists grade_1_artist_fee numeric(12,2) not null default 1000;

-- Artwork rows are stored in public.paintings in this codebase.
alter table public.paintings
  add column if not exists grade_1_artist_fee numeric(12,2) not null default 1000;

-- Grade V has its own additive reservation table. The existing
-- photography_editions table intentionally retains its Grade I-IV constraint
-- and its existing public-read / service-role RLS permissions.
create table if not exists public.photography_grade5_editions (
  painting_id uuid primary key references public.paintings(id) on delete cascade,
  edition_limit integer not null default 3 check (edition_limit = 3),
  sold_count integer not null default 0 check (sold_count >= 0 and sold_count <= edition_limit),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists photography_grade5_editions_updated_idx
  on public.photography_grade5_editions(updated_at desc);

alter table public.photography_grade5_editions enable row level security;
revoke all on public.photography_grade5_editions from public, anon, authenticated;
grant all on public.photography_grade5_editions to service_role;

-- Seed an independent Grade V counter for existing photography listings.
-- ON CONFLICT DO NOTHING preserves any counter already created or sold.
insert into public.photography_grade5_editions(painting_id, edition_limit)
select p.id, 3
from public.paintings p
where p.category = 'Photography'
on conflict (painting_id) do nothing;

-- Grade V-aware payment confirmation. It mirrors the existing atomic V22
-- confirmation routine but routes Grade V through its separate counter table.
-- The original confirm_artiste_payment(uuid,text) function remains untouched.
create or replace function public.confirm_artiste_payment_v22_1(p_order_id uuid, p_payment_id text)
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
  grade5_row public.photography_grade5_editions%rowtype;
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
      from public.photography_grade5_editions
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
        update public.photography_grade5_editions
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

revoke all on function public.confirm_artiste_payment_v22_1(uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_artiste_payment_v22_1(uuid, text) to service_role;
