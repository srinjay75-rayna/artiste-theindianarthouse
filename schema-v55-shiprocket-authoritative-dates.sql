-- Version 55: persist only Shiprocket-confirmed pickup dates and EDD values.
-- EDD is text so the exact date/time representation returned by Shiprocket is preserved.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS edd text;

ALTER TABLE public.order_shipments
  ADD COLUMN IF NOT EXISTS edd text;

-- Historical pickup_scheduled_date values do not record their source. Earlier
-- versions could save a client-selected date or a locally calculated fallback,
-- so clear those unverified values. The next booking / live sync repopulates
-- both fields only from Shiprocket's API responses.
UPDATE public.orders
SET pickup_scheduled_date = NULL,
    edd = NULL
WHERE pickup_scheduled_date IS NOT NULL
   OR edd IS NOT NULL;

UPDATE public.order_shipments
SET pickup_scheduled_date = NULL,
    edd = NULL,
    pickup_not_before_at = NULL
WHERE pickup_scheduled_date IS NOT NULL
   OR edd IS NOT NULL
   OR pickup_not_before_at IS NOT NULL;
