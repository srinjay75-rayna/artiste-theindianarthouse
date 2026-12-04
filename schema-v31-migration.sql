ALTER TABLE public.photography_global_settings
  ADD COLUMN IF NOT EXISTS support_phone text NOT NULL DEFAULT '+91 97481 72985';

UPDATE public.photography_global_settings
SET support_phone = '+91 97481 72985'
WHERE support_phone IS NULL OR btrim(support_phone) = '';
