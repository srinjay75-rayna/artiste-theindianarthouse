-- Artiste™ Version 52 additive migration: idempotent post-payment Artist sale email.
-- This adds an order-level claim so browser verification and Razorpay webhook
-- processing cannot send concurrent duplicate Artist notifications.

alter table public.order_customer_notifications
  add column if not exists artist_email_status text not null default 'pending';

alter table public.order_customer_notifications
  add column if not exists artist_email_sent_at timestamptz;

alter table public.order_customer_notifications
  add column if not exists artist_email_last_error text;

alter table public.order_customer_notifications
  drop constraint if exists order_customer_notifications_artist_email_status_check;

alter table public.order_customer_notifications
  add constraint order_customer_notifications_artist_email_status_check
  check (artist_email_status in ('pending','sending','sent','failed','not_configured'));

-- Historical Shiprocket rejection notes are cleared when the server recreates
-- a definitively rejected draft. IF NOT EXISTS keeps this safe on existing DBs.
alter table public.orders
  add column if not exists shiprocket_error text;

alter table public.orders
  add column if not exists dispatch_note text;

alter table public.order_shipments
  add column if not exists shiprocket_error text;

alter table public.order_shipments
  add column if not exists dispatch_note text;

update public.order_customer_notifications
set artist_email_status = 'pending'
where artist_email_status is null;
