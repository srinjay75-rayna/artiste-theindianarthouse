-- Artiste™ Version 37 additive migration.
-- Apply after schema-v36-migration.sql and before deploying Version 37.
-- Adds only a Host-only retail markup override per artwork. Photographer / Painter
-- payout fields, pricing contracts, order records and grade matrices are untouched.

alter table public.paintings
  add column if not exists host_profit_markup_pct numeric(6,2);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.paintings'::regclass
      and conname = 'paintings_host_profit_markup_pct_range'
  ) then
    alter table public.paintings
      add constraint paintings_host_profit_markup_pct_range
      check (host_profit_markup_pct is null or (host_profit_markup_pct >= 0 and host_profit_markup_pct <= 300));
  end if;
end $$;

comment on column public.paintings.host_profit_markup_pct is
  'Host-only retail markup percentage override for this artwork; NULL uses the applicable global grade / Painter retail setting. Does not alter artist payout.';

notify pgrst, 'reload schema';
