-- Artiste™ Version 54 — complete Shiprocket tracking state for orders and shipments.
-- Safe to run repeatedly. No payment, pricing, commission, COA or payout rules are changed.

ALTER TABLE IF EXISTS public.orders
  ADD COLUMN IF NOT EXISTS awb_code text,
  ADD COLUMN IF NOT EXISTS shipping_label_url text,
  ADD COLUMN IF NOT EXISTS packed_at timestamptz,
  ADD COLUMN IF NOT EXISTS fulfillment_status text,
  ADD COLUMN IF NOT EXISTS pickup_scheduled_date date,
  ADD COLUMN IF NOT EXISTS tracking_status text,
  ADD COLUMN IF NOT EXISTS tracking_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS latest_scan_location text,
  ADD COLUMN IF NOT EXISTS latest_scan_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivery_executive_name text,
  ADD COLUMN IF NOT EXISTS delivery_executive_phone text,
  ADD COLUMN IF NOT EXISTS dispatch_note text,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz;

ALTER TABLE IF EXISTS public.order_shipments
  ADD COLUMN IF NOT EXISTS awb_code text,
  ADD COLUMN IF NOT EXISTS shipping_label_url text,
  ADD COLUMN IF NOT EXISTS packed_at timestamptz,
  ADD COLUMN IF NOT EXISTS fulfillment_status text,
  ADD COLUMN IF NOT EXISTS pickup_scheduled_date date,
  ADD COLUMN IF NOT EXISTS tracking_status text,
  ADD COLUMN IF NOT EXISTS tracking_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS latest_scan_location text,
  ADD COLUMN IF NOT EXISTS latest_scan_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivery_executive_name text,
  ADD COLUMN IF NOT EXISTS delivery_executive_phone text,
  ADD COLUMN IF NOT EXISTS dispatch_note text,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz;

CREATE INDEX IF NOT EXISTS order_shipments_awb_code_tracking_idx
  ON public.order_shipments (awb_code)
  WHERE awb_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS orders_awb_code_tracking_idx
  ON public.orders (awb_code)
  WHERE awb_code IS NOT NULL;
