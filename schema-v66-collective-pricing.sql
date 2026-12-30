begin;
alter table public.paintings add column if not exists collective_pricing_pending boolean not null default false;
alter table public.paintings drop constraint if exists paintings_price_check;
alter table public.paintings add constraint paintings_price_check check (
  (collective_pricing_pending and price = 0) or (not collective_pricing_pending and price > 0)
);
alter table public.paintings drop constraint if exists collective_pending_unpublished;
alter table public.paintings add constraint collective_pending_unpublished check (not collective_pricing_pending or is_approved is not true);

create or replace function public.approve_collective_painting(p_id uuid, p_price numeric, p_packing numeric)
returns public.paintings language plpgsql set search_path = public as $$
declare
  work public.paintings;
  choices jsonb;
begin
  select * into strict work from public.paintings where id=p_id for update;
  if not work.collective_pricing_pending or work.is_sold or work.stock_quantity <= 0 then
    raise exception 'Refresh the painting list. This submission is no longer awaiting pricing.';
  end if;
  perform 1 from public.artists where id=work.artist_id and organization_name='Art O Adda' and creator_role='Painter' and is_suspended is not true for share;
  if not found then raise exception 'An active Art O Adda painter is required.'; end if;
  if p_packing is null or p_packing not between 0 and 1000000 or p_packing <> round(p_packing,2) then
    raise exception 'Enter the packing amount in rupees, to two decimal places.';
  end if;
  if p_price is null or p_price not between 0.01 and 100000000 or p_price <> round(p_price,2) then
    raise exception 'Enter the artwork price in rupees, to two decimal places.';
  end if;
  select jsonb_agg(entry || jsonb_build_object('price',p_price) order by position) into choices
    from jsonb_array_elements(work.presentation_options->'options') with ordinality as rows(entry,position);
  if choices is null then raise exception 'Missing painting presentation.'; end if;
  update public.paintings set price=p_price, presentation_options=presentation_options || jsonb_build_object('options',choices,'self_packing_cost',p_packing),
    collective_pricing_pending=false,is_approved=true where id=p_id returning * into work;
  return work;
end $$;
revoke all on function public.approve_collective_painting(uuid,numeric,numeric) from public,anon,authenticated;
grant execute on function public.approve_collective_painting(uuid,numeric,numeric) to service_role;
commit;
