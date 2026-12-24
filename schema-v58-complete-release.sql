-- Artiste™ v58 · Art O Adda collaboration release
-- Additive migration only. Existing domestic parcel / order math is untouched.

ALTER TABLE public.artists
  ADD COLUMN IF NOT EXISTS organization_name text DEFAULT '',
  ADD COLUMN IF NOT EXISTS organization_owner_name text DEFAULT '',
  ADD COLUMN IF NOT EXISTS organization_commission_rate numeric(6,4) DEFAULT 0;

ALTER TABLE public.artist_payouts
  ADD COLUMN IF NOT EXISTS organization_name text DEFAULT '',
  ADD COLUMN IF NOT EXISTS organization_fee numeric(12,2) DEFAULT 0;

ALTER TABLE public.photography_global_settings
  ADD COLUMN IF NOT EXISTS art_o_adda_painting_frame_catalogue jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS art_o_adda_framing_rates jsonb DEFAULT '{}'::jsonb;

INSERT INTO public.accounting_ledgers
  (ledger_code, ledger_name, ledger_type, description, is_system)
VALUES
  ('2040', 'Partner Organization Payable', 'liability', 'Payable balance due to partner organizations, including Art O Adda.', true)
ON CONFLICT (ledger_code) DO NOTHING;
