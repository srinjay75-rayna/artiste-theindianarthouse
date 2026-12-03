-- Artiste™ Version 27 additive migration.
-- Safe to run on a Version 26 database: no existing rows are deleted or rewritten.

ALTER TABLE public.photography_global_settings
  ADD COLUMN IF NOT EXISTS grade_5_prices_published boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS photo_stop_partner_email text,
  ADD COLUMN IF NOT EXISTS grade_5_bespoke_partner_email text;

CREATE TABLE IF NOT EXISTS public.curated_bundle_discounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('Photography', 'Painting')),
  minimum_quantity integer NOT NULL DEFAULT 2 CHECK (minimum_quantity BETWEEN 2 AND 100),
  discount_percent numeric(5,2) NOT NULL CHECK (discount_percent > 0 AND discount_percent <= 100),
  enabled boolean NOT NULL DEFAULT true,
  starts_at timestamptz,
  ends_at timestamptz,
  artwork_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT curated_bundle_discounts_date_window_check
    CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at >= starts_at)
);

CREATE INDEX IF NOT EXISTS curated_bundle_discounts_enabled_category_idx
  ON public.curated_bundle_discounts (enabled, category);

ALTER TABLE public.curated_bundle_discounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.curated_bundle_discounts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.curated_bundle_discounts TO service_role;
