-- Artiste™ Version 28 additive migration.
-- Apply after schema-v27-migration.sql. This migration preserves existing rows,
-- edition counters, payment functions, artwork settings and partner records.
-- No DROP, DELETE, TRUNCATE or destructive table rewrite is performed.

-- Private, size-wise packing cost rate card (Grades I–IV, seven sizes each).
ALTER TABLE public.photography_global_settings
  ADD COLUMN IF NOT EXISTS photography_packing_costs_by_grade_size jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Host-controlled production partner details. Photo Stop handles Grades I–IV;
-- the Grade V Sovereign vendor is stored separately.
ALTER TABLE public.photography_global_settings
  ADD COLUMN IF NOT EXISTS photo_stop_partner_name text,
  ADD COLUMN IF NOT EXISTS photo_stop_partner_phone text,
  ADD COLUMN IF NOT EXISTS photo_stop_partner_whatsapp text,
  ADD COLUMN IF NOT EXISTS photo_stop_partner_warehouse_address text,
  ADD COLUMN IF NOT EXISTS photo_stop_partner_city text,
  ADD COLUMN IF NOT EXISTS photo_stop_partner_state text,
  ADD COLUMN IF NOT EXISTS photo_stop_partner_pincode text,
  ADD COLUMN IF NOT EXISTS grade_5_vendor_name text,
  ADD COLUMN IF NOT EXISTS grade_5_vendor_phone text,
  ADD COLUMN IF NOT EXISTS grade_5_vendor_whatsapp text,
  ADD COLUMN IF NOT EXISTS grade_5_vendor_warehouse_address text,
  ADD COLUMN IF NOT EXISTS grade_5_vendor_city text,
  ADD COLUMN IF NOT EXISTS grade_5_vendor_state text,
  ADD COLUMN IF NOT EXISTS grade_5_vendor_pincode text;

-- Existing V27 bundle records default to being available individually and in a bundle.
ALTER TABLE public.curated_bundle_discounts
  ADD COLUMN IF NOT EXISTS availability_mode text NOT NULL DEFAULT 'individual_and_bundle';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.curated_bundle_discounts'::regclass
      AND conname = 'curated_bundle_discounts_availability_mode_v28_check'
  ) THEN
    ALTER TABLE public.curated_bundle_discounts
      ADD CONSTRAINT curated_bundle_discounts_availability_mode_v28_check
      CHECK (availability_mode IN ('individual_and_bundle', 'bundle_only'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS curated_bundle_discounts_availability_mode_v28_idx
  ON public.curated_bundle_discounts (availability_mode, enabled, category);

-- Save a Grade I–IV Host-profit matrix and all 28 private packing-cost values.
-- Existing artwork rows are updated only in the four Host-profit columns and
-- timestamps. Guaranteed photographer payouts and edition counters are untouched.
DO $$
BEGIN
  IF to_regprocedure('public.artiste_save_photography_pricing_v28(uuid,uuid[],jsonb,jsonb)') IS NULL THEN
    EXECUTE $function$
      CREATE FUNCTION public.artiste_save_photography_pricing_v28(
        p_artist_id uuid,
        p_painting_ids uuid[],
        p_host_profit jsonb,
        p_packing_costs_by_grade_size jsonb
      )
      RETURNS integer
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      DECLARE
        v_expected_count integer;
        v_valid_count integer;
        v_grade integer;
        v_key text;
        v_value text;
        v_size text;
        v_updated_count integer;
      BEGIN
        IF p_artist_id IS NULL OR p_painting_ids IS NULL OR cardinality(p_painting_ids) < 1 OR cardinality(p_painting_ids) > 250 THEN
          RAISE EXCEPTION 'Select one Photographer and between one and 250 photographs.';
        END IF;
        IF p_host_profit IS NULL OR jsonb_typeof(p_host_profit) <> 'object' THEN
          RAISE EXCEPTION 'A valid four-grade Host-profit matrix is required.';
        END IF;
        IF p_packing_costs_by_grade_size IS NULL OR jsonb_typeof(p_packing_costs_by_grade_size) <> 'object' THEN
          RAISE EXCEPTION 'A valid private packing-cost rate card is required.';
        END IF;

        SELECT count(*) INTO v_expected_count
        FROM (
          SELECT DISTINCT unnest(p_painting_ids) AS painting_id
        ) requested;
        IF v_expected_count <> cardinality(p_painting_ids) THEN
          RAISE EXCEPTION 'Duplicate photograph identifiers are not allowed.';
        END IF;

        SELECT count(*) INTO v_valid_count
        FROM public.paintings painting
        WHERE painting.id = ANY(p_painting_ids)
          AND painting.artist_id = p_artist_id
          AND painting.category = 'Photography';
        IF v_valid_count <> cardinality(p_painting_ids) THEN
          RAISE EXCEPTION 'One or more selected photographs do not belong to this Photographer.';
        END IF;

        FOR v_grade IN 1..4 LOOP
          v_value := p_host_profit ->> v_grade::text;
          IF v_value IS NULL OR v_value !~ '^([0-9]{1,8})([.][0-9]{1,2})?$' OR v_value::numeric > 10000000 THEN
            RAISE EXCEPTION 'A valid non-negative Host profit is required for Grade %.', v_grade;
          END IF;
        END LOOP;

        FOREACH v_grade IN ARRAY ARRAY[1,2,3,4] LOOP
          FOREACH v_size IN ARRAY ARRAY['8x12','12x18','16x24','20x30','24x36','30x40','36x48'] LOOP
            v_key := v_grade::text || '_' || v_size;
            v_value := p_packing_costs_by_grade_size ->> v_key;
            IF v_value IS NULL OR v_value !~ '^([0-9]{1,6})([.][0-9]{1,2})?$' OR v_value::numeric > 500000 THEN
              RAISE EXCEPTION 'A valid private packing cost from ₹0 to ₹5,00,000 is required for %.', v_key;
            END IF;
          END LOOP;
        END LOOP;

        INSERT INTO public.photography_global_settings (id, photography_packing_costs_by_grade_size, updated_at)
        VALUES (1, p_packing_costs_by_grade_size, now())
        ON CONFLICT (id) DO UPDATE
          SET photography_packing_costs_by_grade_size = EXCLUDED.photography_packing_costs_by_grade_size,
              updated_at = EXCLUDED.updated_at;

        INSERT INTO public.photography_artwork_settings (
          painting_id,
          host_profit_grade_1,
          host_profit_grade_2,
          host_profit_grade_3,
          host_profit_grade_4,
          host_profit_saved_at,
          updated_at
        )
        SELECT
          painting.id,
          (p_host_profit ->> '1')::numeric,
          (p_host_profit ->> '2')::numeric,
          (p_host_profit ->> '3')::numeric,
          (p_host_profit ->> '4')::numeric,
          now(),
          now()
        FROM public.paintings painting
        WHERE painting.id = ANY(p_painting_ids)
          AND painting.artist_id = p_artist_id
          AND painting.category = 'Photography'
        ON CONFLICT (painting_id) DO UPDATE
          SET host_profit_grade_1 = EXCLUDED.host_profit_grade_1,
              host_profit_grade_2 = EXCLUDED.host_profit_grade_2,
              host_profit_grade_3 = EXCLUDED.host_profit_grade_3,
              host_profit_grade_4 = EXCLUDED.host_profit_grade_4,
              host_profit_saved_at = EXCLUDED.host_profit_saved_at,
              updated_at = EXCLUDED.updated_at;

        GET DIAGNOSTICS v_updated_count = ROW_COUNT;
        RETURN v_updated_count;
      END;
      $body$;
      $function$;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.artiste_save_photography_pricing_v28(uuid, uuid[], jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.artiste_save_photography_pricing_v28(uuid, uuid[], jsonb, jsonb) TO service_role;

ALTER TABLE public.photography_global_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.photography_artwork_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curated_bundle_discounts ENABLE ROW LEVEL SECURITY;
