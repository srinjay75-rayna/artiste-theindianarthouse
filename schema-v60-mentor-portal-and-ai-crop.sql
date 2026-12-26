-- Artiste™ V60: original-painting isolation, Art O Adda mentor settings and settlement tracker.
-- Additive only. Existing checkout, shipping, photography and payment schema is unchanged.

ALTER TABLE public.paintings
  ADD COLUMN IF NOT EXISTS clean_crop_box jsonb DEFAULT NULL;

ALTER TABLE public.photography_global_settings
  ADD COLUMN IF NOT EXISTS art_o_adda_mentor_contact jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.artist_payouts
  ADD COLUMN IF NOT EXISTS organization_payout_status text NOT NULL DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS organization_paid_amount numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS organization_paid_at timestamptz DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS organization_utr text DEFAULT '';

COMMENT ON COLUMN public.paintings.clean_crop_box IS
  'Gemini-detected normalized [ymin,xmin,ymax,xmax] artwork bounds (0..1000); raw image pixels remain unchanged.';
COMMENT ON COLUMN public.photography_global_settings.art_o_adda_mentor_contact IS
  'Host-managed Art O Adda mentor order-email recipient, phone/WhatsApp and payout instructions.';
