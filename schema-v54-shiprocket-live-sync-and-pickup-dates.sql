-- Artiste™ Version 54 — Shiprocket live tracking sync and preferred pickup dates.
-- Idempotent additions only; existing payment, pricing, commission and payout rules remain unchanged.

ALTER TABLE IF EXISTS public.order_shipments
  ADD COLUMN IF NOT EXISTS tracking_status text,
  ADD COLUMN IF NOT EXISTS latest_scan_location text,
  ADD COLUMN IF NOT EXISTS latest_scan_at timestamptz,
  ADD COLUMN IF NOT EXISTS dispatch_note text,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS pickup_scheduled_date date;

ALTER TABLE IF EXISTS public.orders
  ADD COLUMN IF NOT EXISTS tracking_status text,
  ADD COLUMN IF NOT EXISTS latest_scan_location text,
  ADD COLUMN IF NOT EXISTS latest_scan_at timestamptz,
  ADD COLUMN IF NOT EXISTS dispatch_note text,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS pickup_scheduled_date date;

CREATE INDEX IF NOT EXISTS order_shipments_awb_code_live_tracking_idx
  ON public.order_shipments(awb_code)
  WHERE awb_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS order_shipments_shiprocket_order_id_live_tracking_idx
  ON public.order_shipments(shiprocket_order_id)
  WHERE shiprocket_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS order_shipments_shiprocket_shipment_id_live_tracking_idx
  ON public.order_shipments(shiprocket_shipment_id)
  WHERE shiprocket_shipment_id IS NOT NULL;
