-- Artiste™ live pricing and test-sales baseline reset.
-- Existing order records are retained for audit, shipping, refunds and COA history;
-- rows existing at migration time are marked as test, and future rows default to live.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS is_test_order boolean;

UPDATE public.orders
SET is_test_order = true
WHERE is_test_order IS NULL;

ALTER TABLE public.orders
  ALTER COLUMN is_test_order SET DEFAULT false,
  ALTER COLUMN is_test_order SET NOT NULL;

-- Remove only the old built-in grade markups that caused the incorrect retail uplift.
-- Explicit Host-configured values are left untouched.
UPDATE public.photography_global_settings
SET photography_profit_engine = jsonb_build_object(
  'markups', jsonb_build_object(
    'grade_1', 0,
    'grade_2', 0,
    'grade_2_canvas', 0,
    'grade_3', 0,
    'grade_4', 0
  )
)
WHERE id = 1
  AND photography_profit_engine->'markups' = '{
    "grade_1": 25,
    "grade_2": 30,
    "grade_2_canvas": 30,
    "grade_3": 35,
    "grade_4": 40
  }'::jsonb;

CREATE INDEX IF NOT EXISTS orders_live_sales_idx
  ON public.orders (created_at DESC)
  WHERE is_test_order = false;
