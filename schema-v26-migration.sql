-- Artiste Version 26 additive production-safety migration.
-- Apply after schema-v24-migration.sql. No existing orders, sales, settings,
-- edition counters, payout records or artworks are deleted or reset.

-- 1. Align photography discount CHECK constraints with the existing Host
-- UI/API range (0..100). The older V22.2 schema capped discounts at 90 even
-- though the application accepts up to 100. Date-order CHECK constraints are
-- intentionally preserved; the API now reports an explicit date-window error.
do $$
declare
  check_name text;
begin
  for check_name in
    select conname
    from pg_constraint
    where conrelid = 'public.photography_global_settings'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%discount_percent%'
      and pg_get_constraintdef(oid) not ilike '%painting_discount_percent%'
  loop
    execute format('alter table public.photography_global_settings drop constraint %I', check_name);
  end loop;
end $$;

alter table public.photography_global_settings
  drop constraint if exists artiste_photography_discount_percent_v26_check;

alter table public.photography_global_settings
  add constraint artiste_photography_discount_percent_v26_check
  check (discount_percent >= 0 and discount_percent <= 100);

-- Per-artwork discounts use the same 0..100 Host UI range while preserving
-- NULL as the 'inherit global' state.
do $$
declare
  check_name text;
begin
  for check_name in
    select conname
    from pg_constraint
    where conrelid = 'public.photography_artwork_settings'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%discount_percent%'
  loop
    execute format('alter table public.photography_artwork_settings drop constraint %I', check_name);
  end loop;
end $$;

alter table public.photography_artwork_settings
  drop constraint if exists artiste_photography_artwork_discount_percent_v26_check;

alter table public.photography_artwork_settings
  add constraint artiste_photography_artwork_discount_percent_v26_check
  check (discount_percent is null or (discount_percent >= 0 and discount_percent <= 100));

-- 2. Atomically apply one Photographer's Grade I-IV Host-profit overrides to
-- all photographs or a chosen subset. ON CONFLICT updates only Host-profit
-- columns and timestamps; saved release/discount settings remain untouched.
create or replace function public.artiste_apply_photography_host_profit(
  p_artist_id uuid,
  p_painting_ids uuid[],
  p_host_profit jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  target_count integer;
  changed_count integer;
  grade_value numeric;
begin
  if p_artist_id is null or p_painting_ids is null or cardinality(p_painting_ids) < 1 or cardinality(p_painting_ids) > 250 then
    raise exception 'Choose one Photographer and between one and 250 photographs.';
  end if;

  if (select count(distinct chosen_id) from unnest(p_painting_ids) as chosen(chosen_id)) <> cardinality(p_painting_ids) then
    raise exception 'Duplicate photograph selections are not allowed.';
  end if;

  select count(*) into target_count
  from public.paintings
  where id = any(p_painting_ids)
    and artist_id = p_artist_id
    and category = 'Photography';

  if target_count <> cardinality(p_painting_ids) then
    raise exception 'Every selected photograph must belong to the selected Photographer.';
  end if;

  if p_host_profit is null or jsonb_typeof(p_host_profit) <> 'object'
     or not (p_host_profit ? '1') or not (p_host_profit ? '2')
     or not (p_host_profit ? '3') or not (p_host_profit ? '4') then
    raise exception 'All four Grade I-IV Host-profit values are required.';
  end if;

  for grade_value in
    select (p_host_profit ->> grades.grade_number::text)::numeric
    from generate_series(1, 4) as grades(grade_number)
  loop
    if grade_value is null or grade_value < 0 or grade_value > 10000000 then
      raise exception 'Grade I-IV Host profit values must be between 0 and 10000000.';
    end if;
  end loop;

  insert into public.photography_artwork_settings (
    painting_id,
    host_profit_grade_1,
    host_profit_grade_2,
    host_profit_grade_3,
    host_profit_grade_4,
    host_profit_saved_at,
    updated_at
  )
  select
    painting.id,
    (p_host_profit ->> '1')::numeric,
    (p_host_profit ->> '2')::numeric,
    (p_host_profit ->> '3')::numeric,
    (p_host_profit ->> '4')::numeric,
    now(),
    now()
  from public.paintings as painting
  where painting.id = any(p_painting_ids)
    and painting.artist_id = p_artist_id
    and painting.category = 'Photography'
  on conflict (painting_id) do update set
    host_profit_grade_1 = excluded.host_profit_grade_1,
    host_profit_grade_2 = excluded.host_profit_grade_2,
    host_profit_grade_3 = excluded.host_profit_grade_3,
    host_profit_grade_4 = excluded.host_profit_grade_4,
    host_profit_saved_at = excluded.host_profit_saved_at,
    updated_at = excluded.updated_at;

  get diagnostics changed_count = row_count;
  return changed_count;
end;
$$;

revoke all on function public.artiste_apply_photography_host_profit(uuid, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.artiste_apply_photography_host_profit(uuid, uuid[], jsonb) to service_role;
