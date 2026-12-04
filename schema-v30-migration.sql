-- Artiste™ Version 30: additive Host-controlled storefront announcement ribbon speed setting.
ALTER TABLE public.photography_global_settings
  ADD COLUMN IF NOT EXISTS occasion_banner_scroll_duration_seconds integer NOT NULL DEFAULT 14;
