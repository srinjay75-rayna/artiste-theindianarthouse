-- Artiste™ Version 32 additive migration.
-- Apply after the existing Version 31 schema/migrations.
-- No existing order, artwork, accounting, edition or payout rows are rewritten.

-- Studio / centre collection confirmation and private collection instructions.
alter table public.order_shipments
  add column if not exists pickup_instructions text not null default 'Please contact the Artist / studio using the details below to agree a collection appointment. Bring your order reference and handle the artwork with care.';
alter table public.order_shipments
  add column if not exists customer_picked_up_at timestamptz;
alter table public.order_shipments
  add column if not exists host_handed_over_at timestamptz;

-- Dynamic packing partner address, kept on the existing ledger record.
alter table public.accounting_ledgers
  add column if not exists partner_address text not null default '';

-- Distinct actual framed-painting photograph; gallery_images[0] remains the
-- clean original image and gallery_images[1] is the actual framed presentation.
alter table public.paintings
  add column if not exists framed_image_url text;
alter table public.paintings
  add column if not exists framed_storage_path text;
alter table public.paintings
  add column if not exists artwork_width_cm numeric(10,2);
alter table public.paintings
  add column if not exists artwork_height_cm numeric(10,2);

-- Host-managed photographic grade catalogue. Artist payout inputs are not part
-- of this JSON document and are never writable through the Version 32 API.
alter table public.photography_global_settings
  add column if not exists photography_grade_config jsonb;
alter table public.photography_global_settings
  add column if not exists photography_grade_config_locked boolean not null default false;
alter table public.photography_global_settings
  add column if not exists grade_5_unlocked boolean not null default false;
alter table public.photography_artwork_settings
  add column if not exists grade_config_overrides jsonb not null default '{}'::jsonb;

-- Per-order customer notification idempotency. Service role only; no client
-- access is granted. Email and WhatsApp can each retry independently.
create table if not exists public.order_customer_notifications (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  email_status text not null default 'pending' check (email_status in ('pending','sending','sent','failed','not_configured')),
  whatsapp_status text not null default 'pending' check (whatsapp_status in ('pending','sending','sent','failed','not_configured')),
  email_sent_at timestamptz,
  whatsapp_sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists order_customer_notifications_updated_idx
  on public.order_customer_notifications(updated_at desc);

alter table public.order_customer_notifications enable row level security;
revoke all on public.order_customer_notifications from public, anon, authenticated;
grant all on public.order_customer_notifications to service_role;
grant all on public.order_shipments to service_role;
grant all on public.accounting_ledgers to service_role;
grant all on public.paintings to service_role;
grant all on public.photography_global_settings to service_role;
grant all on public.photography_artwork_settings to service_role;

comment on column public.photography_global_settings.grade_5_unlocked is
  'Host-controlled Grade V storefront purchase lock; defaults to false.';
comment on column public.photography_global_settings.photography_grade_config is
  'Host-managed presentation and retail rate card; excludes all artist payout data.';
comment on column public.paintings.framed_image_url is
  'Actual framed painting presentation image; clean artwork remains image_url.';
