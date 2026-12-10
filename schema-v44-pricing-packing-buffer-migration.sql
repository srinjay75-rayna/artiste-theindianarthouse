-- Artiste™ Version 44: Host-only Ganesh partner packing buffer.
-- Apply once before deploying this update. Default: ₹1,500 per partner-packed original painting.

alter table public.accounting_ledgers
  add column if not exists partner_packing_buffer_rupees numeric(12,2) not null default 1500;

alter table public.accounting_ledgers
  drop constraint if exists accounting_ledgers_partner_packing_buffer_rupees_check;

alter table public.accounting_ledgers
  add constraint accounting_ledgers_partner_packing_buffer_rupees_check
  check (partner_packing_buffer_rupees >= 0 and partner_packing_buffer_rupees <= 50000);

comment on column public.accounting_ledgers.partner_packing_buffer_rupees is
  'Private Host-controlled per-original-painting buffer inside Ganesh partner packing payable. Never separately exposed to Artists or collectors.';

notify pgrst, 'reload schema';
