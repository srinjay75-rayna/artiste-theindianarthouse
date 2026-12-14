-- Version 45: grandfather existing Arun Ganguly paintings from the new
-- private Ganesh packing recovery. New paintings default to chargeable.
alter table public.paintings
  add column if not exists ganesh_packing_waived boolean not null default false;

update public.paintings p
set ganesh_packing_waived = true
where p.ganesh_packing_waived = false
  and (
    lower(trim(coalesce(p.artist_name, ''))) = 'arun ganguly'
    or exists (
      select 1
      from public.artists a
      where a.id = p.artist_id
        and lower(trim(coalesce(a.artist_name, ''))) = 'arun ganguly'
    )
  );

comment on column public.paintings.ganesh_packing_waived is
  'One-time grandfathering flag for paintings already uploaded by Arun Ganguly before the Ganesh partner packing fee policy. New paintings default to false.';
