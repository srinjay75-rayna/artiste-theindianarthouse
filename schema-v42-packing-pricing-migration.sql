-- Version 42: separate self-packing recovery from artwork commission and preserve partner packing as a separate payable.
-- Run once in Supabase SQL Editor before deploying the matching application files.

ALTER TABLE public.paintings
  ADD COLUMN IF NOT EXISTS self_packing_cost numeric(12,2) NOT NULL DEFAULT 0
  CHECK (self_packing_cost >= 0 AND self_packing_cost <= 50000);

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS self_packing_amount numeric(12,2) NOT NULL DEFAULT 0
  CHECK (self_packing_amount >= 0);

ALTER TABLE public.order_shipments
  ADD COLUMN IF NOT EXISTS self_packing_amount numeric(12,2) NOT NULL DEFAULT 0
  CHECK (self_packing_amount >= 0);
