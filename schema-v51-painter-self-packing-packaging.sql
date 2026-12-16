-- Version 51: Painter self-packing method, parcel depth and inch dimensions.
-- Photography records, grade/pricing data, COA, orders and dispatch history are untouched.
begin;

alter table public.paintings
  add column if not exists artwork_width_in numeric(10,2),
  add column if not exists artwork_height_in numeric(10,2),
  add column if not exists presentation_options jsonb not null default '{}'::jsonb;

update public.paintings
set artwork_width_in = coalesce(artwork_width_in, round(artwork_width_cm / 2.54, 2)),
    artwork_height_in = coalesce(artwork_height_in, round(artwork_height_cm / 2.54, 2))
where category <> 'Photography'
  and (artwork_width_in is null or artwork_height_in is null)
  and artwork_width_cm is not null and artwork_height_cm is not null;

-- Preserve existing Artist packing costs while adding the new packaging metadata.
update public.paintings
set presentation_options = jsonb_set(
  coalesce(presentation_options, '{}'::jsonb),
  '{self_packing_cost}',
  to_jsonb(greatest(0, coalesce(
    nullif(presentation_options->>'self_packing_cost', '')::numeric,
    self_packing_cost,
    0
  ))),
  true
)
where category <> 'Photography';

-- From this release onward all Painter artwork uses Artist Self-Packing.
-- Historical paid order and shipment snapshots are not rewritten.
update public.paintings
set packing_mode = 'self'
where category <> 'Photography' and packing_mode is distinct from 'self';

comment on column public.paintings.presentation_options is
  'Public presentation prices plus Painter-only self-packing method, depth and optional measured packed weight. No commission split data.';
comment on column public.paintings.artwork_width_in is
  'Painter artwork width in inches; courier parcel outer dimensions are calculated server-side.';
comment on column public.paintings.artwork_height_in is
  'Painter artwork height in inches; courier parcel outer dimensions are calculated server-side.';

commit;
