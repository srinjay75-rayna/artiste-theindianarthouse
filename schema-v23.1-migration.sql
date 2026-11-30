-- Artiste Version 23.1 additive migration.
-- Bind contact details to the pre-existing Ganesh Packers and Movers ledger entry.
-- This does not insert, rename, recreate, or duplicate the partner record.

alter table if exists public.accounting_ledgers
  add column if not exists partner_phone text;

alter table if exists public.accounting_ledgers
  add column if not exists partner_whatsapp text;

alter table if exists public.accounting_ledgers
  add column if not exists partner_email text;
