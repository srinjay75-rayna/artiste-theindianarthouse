-- Art O Adda dedicated collective studio pickup address.
-- Additive and safe to run more than once; no existing pickup data is changed.
ALTER TABLE public.photography_global_settings
  ADD COLUMN IF NOT EXISTS art_o_adda_studio_pickup jsonb NOT NULL DEFAULT '{}'::jsonb;
