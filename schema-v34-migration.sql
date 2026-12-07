-- Artiste™ Version 34 strengthened Host Partner Control migration.
-- Apply once after schema-v33-migration.sql and before deploying the revised V34 files.
-- All additions are idempotent. Existing orders, balances, payouts, edition counters,
-- pricing formulas, COAs and dispatch records are preserved.

-- Collector copyright consent (already introduced in V33; retained idempotently).
alter table public.orders
  add column if not exists copyright_consent_accepted boolean not null default false,
  add column if not exists copyright_consent_accepted_at timestamptz,
  add column if not exists copyright_consent_statement text;

comment on column public.orders.copyright_consent_accepted is
  'Whether the collector explicitly accepted the copyright and personal acquisition consent before Razorpay checkout.';
comment on column public.orders.copyright_consent_accepted_at is
  'Server-recorded timestamp for the collector consent acceptance at checkout.';
comment on column public.orders.copyright_consent_statement is
  'Exact copyright and personal acquisition consent statement accepted by the collector for this order.';

-- Ganesh Packers and Movers: extend the existing accounting ledger code 2020 entry.
-- No partner ledger is inserted, duplicated, renamed or re-keyed.
alter table public.accounting_ledgers
  add column if not exists partner_business_name text not null default '',
  add column if not exists partner_contact_name text not null default '',
  add column if not exists partner_city text not null default '',
  add column if not exists partner_state text not null default '',
  add column if not exists partner_pincode text not null default '',
  add column if not exists partner_landmark text not null default '',
  add column if not exists partner_locality text not null default '',
  add column if not exists partner_pickup_instructions text not null default '';

-- Set the default display name only on the existing Ganesh partner ledger row.
-- Other accounting ledger rows remain blank and are not labelled as the partner.
update public.accounting_ledgers
set partner_business_name = 'Ganesh Packers and Movers'
where ledger_code = '2020'
  and ledger_name = 'Ganesh Packers and Movers Payable'
  and coalesce(nullif(trim(partner_business_name), ''), '') = '';

-- Photo Stop (Grades I–IV) and the independent Grade V bespoke vendor.
-- Existing phone, WhatsApp, email and warehouse address fields remain authoritative.
alter table public.photography_global_settings
  add column if not exists photo_stop_partner_name text not null default 'Photo Stop',
  add column if not exists photo_stop_partner_contact_name text not null default '',
  add column if not exists photo_stop_partner_email text not null default '',
  add column if not exists photo_stop_partner_phone text not null default '',
  add column if not exists photo_stop_partner_whatsapp text not null default '',
  add column if not exists photo_stop_partner_warehouse_address text not null default '',
  add column if not exists photo_stop_partner_city text not null default '',
  add column if not exists photo_stop_partner_state text not null default '',
  add column if not exists photo_stop_partner_pincode text not null default '',
  add column if not exists photo_stop_partner_landmark text not null default '',
  add column if not exists photo_stop_partner_locality text not null default '',
  add column if not exists photo_stop_partner_pickup_instructions text not null default '',
  add column if not exists grade_5_vendor_name text not null default '',
  add column if not exists grade_5_vendor_contact_name text not null default '',
  add column if not exists grade_5_bespoke_partner_email text not null default '',
  add column if not exists grade_5_vendor_phone text not null default '',
  add column if not exists grade_5_vendor_whatsapp text not null default '',
  add column if not exists grade_5_vendor_warehouse_address text not null default '',
  add column if not exists grade_5_vendor_city text not null default '',
  add column if not exists grade_5_vendor_state text not null default '',
  add column if not exists grade_5_vendor_pincode text not null default '',
  add column if not exists grade_5_vendor_landmark text not null default '',
  add column if not exists grade_5_vendor_locality text not null default '',
  add column if not exists grade_5_vendor_pickup_instructions text not null default '';

-- Preserve the previously configured Grades I–IV Photo Stop hub details when
-- the newer dedicated Host fields are still blank. Never overwrite a newer value.
update public.photography_global_settings
set photo_stop_partner_email = coalesce(nullif(trim(photo_stop_partner_email), ''), nullif(trim(honeycomb_partner_email), ''), ''),
    photo_stop_partner_warehouse_address = coalesce(nullif(trim(photo_stop_partner_warehouse_address), ''), nullif(trim(honeycomb_hub_warehouse_address), ''), ''),
    photo_stop_partner_pincode = coalesce(nullif(trim(photo_stop_partner_pincode), ''), nullif(trim(honeycomb_hub_pincode), ''), '')
where id = 1;

-- Independent, retryable WhatsApp status for the existing per-artwork Print Lab
-- dispatch record. Email and webhook status columns are not modified.
alter table public.print_lab_dispatches
  add column if not exists whatsapp_status text not null default 'pending',
  add column if not exists whatsapp_sent_at timestamptz,
  add column if not exists whatsapp_message_id text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.print_lab_dispatches'::regclass
      and conname = 'print_lab_dispatches_whatsapp_status_v34_check'
  ) then
    alter table public.print_lab_dispatches
      add constraint print_lab_dispatches_whatsapp_status_v34_check
      check (whatsapp_status in ('pending', 'sending', 'sent', 'failed', 'not_configured'));
  end if;
end $$;

create index if not exists print_lab_dispatches_whatsapp_status_v34_idx
  on public.print_lab_dispatches (whatsapp_status, updated_at desc);

comment on column public.accounting_ledgers.partner_pickup_instructions is
  'Host-managed Ganesh packing and courier-coordination instructions, dynamically included in dispatch messages.';
comment on column public.photography_global_settings.photo_stop_partner_pickup_instructions is
  'Host-managed Photo Stop production-hub and courier-coordination instructions.';
comment on column public.photography_global_settings.grade_5_vendor_pickup_instructions is
  'Host-managed Grade V bespoke vendor and courier-coordination instructions.';
comment on column public.print_lab_dispatches.whatsapp_status is
  'Independent idempotent Meta WhatsApp Cloud API dispatch status for the configured photography production partner.';
