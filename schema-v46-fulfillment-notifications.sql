-- Artiste™ V46: idempotent painter self-pack and out-for-delivery email state.
-- Run once in Supabase SQL Editor before deploying the matching application files.

alter table public.order_shipments
  add column if not exists early_pickup_requested_at timestamptz;
alter table public.order_shipments
  add column if not exists early_pickup_scheduled_date date;

alter table public.order_customer_notifications
  add column if not exists out_for_delivery_status text not null default 'pending';
alter table public.order_customer_notifications
  add column if not exists out_for_delivery_sent_at timestamptz;

alter table public.order_customer_notifications
  drop constraint if exists order_customer_notifications_out_for_delivery_status_check;
alter table public.order_customer_notifications
  add constraint order_customer_notifications_out_for_delivery_status_check
  check (out_for_delivery_status in ('pending','sending','sent','failed','not_configured'));

create table if not exists public.painter_self_pack_dispatches (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  shipment_id uuid not null references public.order_shipments(id) on delete cascade,
  artist_id uuid references public.artists(id) on delete set null,
  email_status text not null default 'pending'
    check (email_status in ('pending','sending','sent','failed','not_configured')),
  email_sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(order_id, shipment_id)
);

create index if not exists painter_self_pack_dispatches_order_idx
  on public.painter_self_pack_dispatches(order_id, email_status);

alter table public.painter_self_pack_dispatches enable row level security;
revoke all on public.painter_self_pack_dispatches from public, anon, authenticated;
grant all on public.painter_self_pack_dispatches to service_role;
