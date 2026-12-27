-- Apply after v60. Only creator terms for future sales change.
-- The first approved application determines seniority. For legacy accounts
-- without an approval timestamp use profile creation time, then UUID.
begin;
select pg_advisory_xact_lock(hashtext('artiste_v17_founding_artist_tier_allocation'));

-- Reserve places permanently, even if a founder later leaves the platform.
create table if not exists public.independent_painter_founders (
  slot smallint primary key check (slot between 1 and 10),
  artist_id uuid unique not null
);
alter table public.independent_painter_founders enable row level security;
revoke all on public.independent_painter_founders from public, anon, authenticated;

with eligible as (
  select ar.id, coalesce(min(ap.approved_at), ar.created_at) as first_approval
  from public.artists ar
  left join public.artist_applications ap on ap.artist_id=ar.id and lower(ap.application_status)='approved'
  where coalesce(ar.creator_role,'Painter')='Painter'
    and coalesce(trim(ar.organization_name),'')=''
    and (ar.is_founding_artist or ap.id is not null)
  group by ar.id
), ranked as (
  select id, row_number() over(order by first_approval, id) as position from eligible
)
insert into public.independent_painter_founders(slot,artist_id)
select position,id from ranked where position<=10
and not exists(select 1 from public.independent_painter_founders);

with terms as (
  select a.id,
    a.creator_role='Painter' and trim(coalesce(a.organization_name,''))='Art O Adda' as collective,
    a.creator_role='Painter' and trim(coalesce(a.organization_name,''))='' and f.slot is not null as founder
  from public.artists a left join public.independent_painter_founders f on f.artist_id=a.id
)
update public.artists a set is_founding_artist=t.founder,
  commission_rate=case when t.collective then .30 when t.founder then .20 else .25 end,
  organization_commission_rate=case when t.collective then .15 else 0 end
from terms t where a.id=t.id;

create or replace function public.artiste_approve_founding_application(p_application_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  target public.artist_applications%rowtype;
  creator public.artists%rowtype;
  founder boolean := false;
  collective boolean;
  next_rate numeric(5,4);
  next_tier text;
  approval_time timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('artiste_v17_founding_artist_tier_allocation'));
  select * into strict target from public.artist_applications where id=p_application_id for update;
  if lower(coalesce(target.application_status,'')) not in ('pending','submitted') then
    raise exception 'This application has already been reviewed.';
  end if;
  select * into strict creator from public.artists where id=target.artist_id for update;
  approval_time := clock_timestamp();
  collective := creator.creator_role='Painter' and trim(coalesce(creator.organization_name,''))='Art O Adda';
  if creator.creator_role='Painter' and trim(coalesce(creator.organization_name,''))='' then
    insert into public.independent_painter_founders(slot,artist_id)
      select n,creator.id from generate_series(1,10) n
      where not exists(select 1 from public.independent_painter_founders where slot=n)
      order by n limit 1 on conflict(artist_id) do nothing;
    founder := exists(select 1 from public.independent_painter_founders where artist_id=creator.id);
  end if;
  next_rate := case when collective then .30 when founder then .20 else .25 end;
  next_tier := case when collective then '70/15/15' when founder then '80/20' else '75/25' end;
  update public.artist_applications set application_status='approved', approval_tier=next_tier,
    commission_rate=next_rate, approved_at=approval_time, updated_at=approval_time where id=target.id;
  update public.artists set is_founding_artist=founder, commission_rate=next_rate,
    organization_commission_rate=case when collective then .15 else 0 end,
    approved=true, is_approved=true, is_suspended=false, updated_at=approval_time where id=creator.id;
  return jsonb_build_object('application_id',target.id,'artist_id',creator.id,
    'approval_tier',next_tier,'commission_rate',next_rate,'approved_at',approval_time,
    'founding_slots_filled',(select count(*) from public.independent_painter_founders));
end;
$$;
revoke all on function public.artiste_approve_founding_application(uuid) from public, anon, authenticated;
grant execute on function public.artiste_approve_founding_application(uuid) to service_role;
commit;
