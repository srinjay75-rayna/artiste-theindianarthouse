-- V50: persist the actual photograph capture/creation year used on COAs.
-- Deliberately nullable for legacy rows; checkout and test dispatch now block
-- until the Artist enters a valid year rather than inventing one.
alter table public.paintings add column if not exists capture_year integer;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'paintings_capture_year_valid') then
    alter table public.paintings
      add constraint paintings_capture_year_valid
      check (capture_year is null or capture_year between 1800 and 3000);
  end if;
end $$;
comment on column public.paintings.capture_year is
  'Actual artwork capture/creation year supplied by the Artist; never inferred from upload or order dates.';
