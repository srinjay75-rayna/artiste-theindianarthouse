-- Artiste™ painting dimensions migration
-- Converts legacy painting measurements stored in centimetres to the nearest
-- supported Indian canvas-board size in inches. Parcel / courier dimensions
-- (length_cm, breadth_cm, height_cm) are intentionally not changed.
-- Safe to run more than once: existing inch values are preserved and only missing values are backfilled.

ALTER TABLE public.paintings
  ADD COLUMN IF NOT EXISTS artwork_width_in numeric(10, 2);

ALTER TABLE public.paintings
  ADD COLUMN IF NOT EXISTS artwork_height_in numeric(10, 2);

WITH source_dimensions AS (
  SELECT
    p.id,
    COALESCE(
      NULLIF(p.artwork_width_cm::text, '')::numeric,
      NULLIF(parsed.measurements[1], '')::numeric
    ) AS width_cm,
    COALESCE(
      NULLIF(p.artwork_height_cm::text, '')::numeric,
      NULLIF(parsed.measurements[3], '')::numeric
    ) AS height_cm
  FROM public.paintings AS p
  LEFT JOIN LATERAL (
    SELECT regexp_match(
      COALESCE(p.dimensions, ''),
      '([0-9]+([.][0-9]+)?)[[:space:]]*[×xX][[:space:]]*([0-9]+([.][0-9]+)?)[[:space:]]*cm',
      'i'
    ) AS measurements
  ) AS parsed ON TRUE
  WHERE COALESCE(p.category, 'Painting') NOT ILIKE '%photograph%'
    AND (p.artwork_width_in IS NULL OR p.artwork_height_in IS NULL)
),
valid_dimensions AS (
  SELECT id, width_cm, height_cm
  FROM source_dimensions
  WHERE width_cm > 0 AND height_cm > 0
),
market_sizes(width_in, height_in) AS (
  VALUES
    (8::numeric, 10::numeric), (10::numeric, 8::numeric),
    (10::numeric, 12::numeric), (12::numeric, 10::numeric),
    (12::numeric, 16::numeric), (16::numeric, 12::numeric),
    (14::numeric, 18::numeric), (18::numeric, 14::numeric),
    (16::numeric, 20::numeric), (20::numeric, 16::numeric),
    (18::numeric, 24::numeric), (24::numeric, 18::numeric),
    (20::numeric, 24::numeric), (24::numeric, 20::numeric),
    (24::numeric, 30::numeric), (30::numeric, 24::numeric),
    (24::numeric, 36::numeric), (36::numeric, 24::numeric),
    (30::numeric, 40::numeric), (40::numeric, 30::numeric),
    (36::numeric, 48::numeric), (48::numeric, 36::numeric)
),
ranked_sizes AS (
  SELECT
    source.id,
    market.width_in,
    market.height_in,
    ROW_NUMBER() OVER (
      PARTITION BY source.id
      ORDER BY
        POWER((source.width_cm / 2.54) - market.width_in, 2)
        + POWER((source.height_cm / 2.54) - market.height_in, 2),
        market.width_in,
        market.height_in
    ) AS size_rank
  FROM valid_dimensions AS source
  CROSS JOIN market_sizes AS market
)
UPDATE public.paintings AS painting
SET
  artwork_width_in = COALESCE(painting.artwork_width_in, ranked.width_in),
  artwork_height_in = COALESCE(painting.artwork_height_in, ranked.height_in),
  dimensions = COALESCE(painting.artwork_width_in, ranked.width_in)::text
    || ' × ' ||
    COALESCE(painting.artwork_height_in, ranked.height_in)::text
    || ' in'
FROM ranked_sizes AS ranked
WHERE painting.id = ranked.id
  AND ranked.size_rank = 1
  AND (painting.artwork_width_in IS NULL OR painting.artwork_height_in IS NULL);
