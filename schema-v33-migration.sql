-- Artiste™ Version 33 additive migration.
-- Apply after schema-v32-migration.sql and before deploying Version 33.
-- Existing orders remain unchanged; legacy rows receive the safe false default.

alter table public.orders
  add column if not exists copyright_consent_accepted boolean not null default false,
  add column if not exists copyright_consent_accepted_at timestamptz,
  add column if not exists copyright_consent_statement text;

comment on column public.orders.copyright_consent_accepted is
  'Whether the collector explicitly accepted the copyright and personal acquisition consent before Razorpay checkout.';
comment on column public.orders.copyright_consent_accepted_at is
  'Server-recorded timestamp for the collector consent acceptance at checkout.';
comment on column public.orders.copyright_consent_statement is
  'Exact consent statement displayed and accepted by the collector for this order.';
