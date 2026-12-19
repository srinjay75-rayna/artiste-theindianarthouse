const INCH_TO_CM = 2.54;
const MAX_ARTWORK_DIMENSION_IN = 1000;
const MIN_PARCEL_DIMENSION_CM = 0.51;
const MAX_PARCEL_DIMENSION_CM = 300;
const VOLUMETRIC_DIVISOR = 5000;
const SHIPROCKET_MINIMUM_ENTERED_WEIGHT_KG = 0.5;
const finitePositive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
const round2 = (value) => Math.round(Number(value) * 100) / 100;
const round3 = (value) => Math.round(Number(value) * 1000) / 1000;
const ceilCm = (value) => Math.ceil(Number(value));

export const PAINTER_PACKAGING_METHODS = Object.freeze([
  {
    key: 'flat_5ply_board',
    label: 'Flat 5-Ply Box — Unframed Canvas Board / Paper',
    guidance: 'Butter/acid-free paper wrap + rigid backing board + bubble wrap + flat 5-ply corrugated box.',
    defaultDepthIn: 0.5,
  },
  {
    key: 'flat_5ply_stretched_canvas',
    label: 'Flat 5-Ply Box — Stretched Canvas (Unframed / Gallery Wrap)',
    guidance: 'Acid-free wrap + cardboard corner guards + 2-layer bubble wrap + 5-ply corrugated box.',
    defaultDepthIn: 1.5,
  },
  {
    key: 'heavy_duty_rolled_tube',
    label: 'Heavy-Duty Rolled Tube — Unframed Loose Canvas / Paper',
    guidance: 'Roll with acid-free tissue inside a crush-proof spiral kraft/PVC tube. Measure tube length along the longer artwork side, with protective clearance; the estimate uses a 5.12 in tube diameter.',
    defaultDepthIn: null,
  },
  {
    key: 'reinforced_framed_box',
    label: 'Reinforced Box / Crate — Framed Artwork (Acrylic / Plexiglass Only)',
    guidance: 'Corner foam guards + double bubble wrap + reinforced 5-ply box. Use shatterproof acrylic/plexiglass glazing only.',
    defaultDepthIn: 2.2,
  },
]);

const methodMap = new Map(PAINTER_PACKAGING_METHODS.map((method) => [method.key, method]));

/**
 * Read saved artwork dimensions from current inch/cm columns or the legacy
 * public dimensions string. Unitless legacy values are treated as inches,
 * matching the Artist Studio's established dimension-entry convention.
 */
export function getArtworkDimensionsIn(artwork = {}) {
  const widthIn = Number(artwork?.artwork_width_in);
  const heightIn = Number(artwork?.artwork_height_in);
  if (finitePositive(widthIn) && finitePositive(heightIn)) return { widthIn, heightIn };

  const widthCm = Number(artwork?.artwork_width_cm);
  const heightCm = Number(artwork?.artwork_height_cm);
  if (finitePositive(widthCm) && finitePositive(heightCm)) return { widthIn: widthCm / 2.54, heightIn: heightCm / 2.54 };

  // Legacy entries used several common notations: 12 × 18 in, 12in x
  // 18in, 30 × 40 cm, or quote-mark inches. Accept a unit beside either
  // dimension; when neither is present, retain the Artist Studio convention
  // that unitless legacy dimensions are inches.
  const match = String(artwork?.dimensions || '').trim().match(
    /^(\d+(?:\.\d+)?)\s*(inches?|in|cm|cms|mm|[\"″”])?\s*[×xX]\s*(\d+(?:\.\d+)?)\s*(inches?|in|cm|cms|mm|[\"″”])?\s*$/i
  );
  if (match) {
    const width = Number(match[1]);
    const height = Number(match[3]);
    const unitToInches = (rawUnit) => {
      const unit = String(rawUnit || 'in').toLowerCase();
      if (unit === 'cm' || unit === 'cms') return 1 / 2.54;
      if (unit === 'mm') return 1 / 25.4;
      return 1;
    };
    if (finitePositive(width) && finitePositive(height)) {
      return {
        widthIn: width * unitToInches(match[2] || match[4]),
        heightIn: height * unitToInches(match[4] || match[2]),
      };
    }
  }
  return { widthIn: NaN, heightIn: NaN };
}

/**
 * Suggested outside frame dimensions. Artists can replace either suggestion
 * with the actual measured outside dimension of their framed artwork.
 */
export function getSuggestedFramedOuterDimensions(artworkWidthIn, artworkHeightIn) {
  const width = Number(artworkWidthIn);
  const height = Number(artworkHeightIn);
  if (!finitePositive(width) || !finitePositive(height)) return null;
  const addition = width <= 9 && height <= 12.5 ? 6 : 7;
  return {
    framed_outer_width_in: round2(width + addition),
    framed_outer_height_in: round2(height + addition),
  };
}

export function hasFramedPresentation(presentationOptions) {
  return Array.isArray(presentationOptions?.options) && presentationOptions.options.some((option) =>
    String(option?.key || '').toLowerCase() === 'framed' || String(option?.framed_status || '').toLowerCase() === 'framed'
  );
}

export function resolveFramedOuterDimensions(source = {}) {
  const dimensions = getArtworkDimensionsIn(source);
  const sourceWidth = Number(source.artwork_width_in);
  const sourceHeight = Number(source.artwork_height_in);
  const suggested = getSuggestedFramedOuterDimensions(
    finitePositive(sourceWidth) ? sourceWidth : dimensions.widthIn,
    finitePositive(sourceHeight) ? sourceHeight : dimensions.heightIn,
  );
  const savedOptions = source.presentation_options && typeof source.presentation_options === 'object'
    ? source.presentation_options
    : {};
  const rawWidth = source.framed_outer_width_in ?? savedOptions.framed_outer_width_in;
  const rawHeight = source.framed_outer_height_in ?? savedOptions.framed_outer_height_in;
  const width = rawWidth === '' || rawWidth === null || rawWidth === undefined ? NaN : Number(rawWidth);
  const height = rawHeight === '' || rawHeight === null || rawHeight === undefined ? NaN : Number(rawHeight);
  return {
    framed_outer_width_in: Number.isFinite(width) && width > 0 ? width : (suggested?.framed_outer_width_in ?? null),
    framed_outer_height_in: Number.isFinite(height) && height > 0 ? height : (suggested?.framed_outer_height_in ?? null),
  };
}

export function getDefaultPainterPackagingMethod({ framedStatus = '', deliveryFormat = '' } = {}) {
  if (String(framedStatus).toLowerCase() === 'framed' || /\bframed\b/i.test(String(deliveryFormat))) {
    return 'reinforced_framed_box';
  }
  if (/rolled|tube/i.test(String(deliveryFormat))) return 'heavy_duty_rolled_tube';
  if (/stretched canvas|gallery.wrapped/i.test(String(deliveryFormat))) return 'flat_5ply_stretched_canvas';
  return 'flat_5ply_board';
}

export function getPainterPackagingMethod(value) {
  return methodMap.get(String(value || '')) || null;
}

export function getDefaultPainterPackagingDepth(methodKey) {
  return methodMap.get(String(methodKey || ''))?.defaultDepthIn ?? null;
}

function positiveDimension(value, label, maximum = MAX_ARTWORK_DIMENSION_IN) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > maximum) {
    throw new Error(`${label} must be greater than zero and no more than ${maximum} inches.`);
  }
  return number;
}

/**
 * Calculate the packed parcel for a Painter listing.
 *
 * Length/breadth/height are the finished external carton dimensions in whole
 * centimetres. Shiprocket's common dimensional divisor is 5,000, but the
 * selected courier may use its own divisor; the live Shiprocket response is
 * therefore authoritative for the quote/applied weight.
 *
 * manualPackedWeightKg is a physical scale reading of the fully packed parcel.
 * When it is not supplied, the function retains a conservative area-based
 * estimate for listings which have not yet been physically packed.
 */
export function calculatePainterParcel({
  artworkWidthIn,
  artworkHeightIn,
  framedStatus = 'Unframed',
  outerFramedWidthIn = null,
  outerFramedHeightIn = null,
  packagingMethod,
  packagingDepthIn,
  manualPackedWeightKg = null,
  manualPackedDimensionsCm = null,
  legacyPackedWeightKg = null,
} = {}) {
  const artworkWidth = positiveDimension(artworkWidthIn, 'Artwork width');
  const artworkHeight = positiveDimension(artworkHeightIn, 'Artwork height');
  const isFramed = String(framedStatus || '').trim().toLowerCase() === 'framed';
  const method = methodMap.get(String(packagingMethod || ''));
  if (!method) throw new Error('Choose one of the four supported Painter packaging methods.');

  if (isFramed && method.key !== 'reinforced_framed_box') {
    throw new Error('Framed artwork must use Reinforced Box / Crate — Framed Artwork (Acrylic / Plexiglass Only).');
  }
  if (!isFramed && method.key === 'reinforced_framed_box') {
    throw new Error('The reinforced framed crate is available only when Framed is selected.');
  }
  if (isFramed && method.key === 'heavy_duty_rolled_tube') {
    throw new Error('Framed artwork cannot be shipped in a rolled tube.');
  }

  const resolvedFrameDimensions = isFramed ? resolveFramedOuterDimensions({
    artwork_width_in: artworkWidth,
    artwork_height_in: artworkHeight,
    framed_outer_width_in: outerFramedWidthIn,
    framed_outer_height_in: outerFramedHeightIn,
  }) : null;
  const outerWidth = isFramed ? positiveDimension(resolvedFrameDimensions.framed_outer_width_in, 'Outer framed width') : artworkWidth;
  const outerHeight = isFramed ? positiveDimension(resolvedFrameDimensions.framed_outer_height_in, 'Outer framed height') : artworkHeight;
  let lengthCm;
  let breadthCm;
  let heightCm;
  let depthIn = null;

  if (method.key === 'heavy_duty_rolled_tube') {
    // Shiprocket accepts an L × B × H envelope for the cylindrical tube.
    lengthCm = ceilCm((Math.max(artworkWidth, artworkHeight) * INCH_TO_CM) + 10);
    breadthCm = 13;
    heightCm = 13;
  } else {
    const longSideIn = Math.max(outerWidth, outerHeight);
    const shortSideIn = Math.min(outerWidth, outerHeight);
    const selectedDepth = packagingDepthIn === '' || packagingDepthIn === null || packagingDepthIn === undefined
      ? method.defaultDepthIn
      : positiveDimension(packagingDepthIn, 'Packaging depth', 24);
    depthIn = selectedDepth;
    // Add protective clearance to the framed/unframed outer artwork envelope,
    // then round every final carton edge upward to the next whole centimetre.
    lengthCm = ceilCm((longSideIn * INCH_TO_CM) + 6);
    breadthCm = ceilCm((shortSideIn * INCH_TO_CM) + 6);
    heightCm = ceilCm(Math.max(4, (selectedDepth * INCH_TO_CM) + 2.5));
  }

  const manualDimensionValues = manualPackedDimensionsCm && typeof manualPackedDimensionsCm === 'object'
    ? [manualPackedDimensionsCm.length_cm ?? manualPackedDimensionsCm.lengthCm, manualPackedDimensionsCm.breadth_cm ?? manualPackedDimensionsCm.breadthCm, manualPackedDimensionsCm.height_cm ?? manualPackedDimensionsCm.heightCm]
    : [];
  const hasAnyManualDimension = manualDimensionValues.some((value) => value !== '' && value !== null && value !== undefined);
  const hasAllManualDimensions = manualDimensionValues.length === 3 && manualDimensionValues.every((value) => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value)) && Number(value) > 0);
  if (hasAnyManualDimension && !hasAllManualDimensions) {
    throw new Error('Enter all three measured packed parcel dimensions in inches, or leave all three blank to use the calculated estimate.');
  }
  let dimensionsBasis = 'estimated_from_artwork_and_packaging';
  if (hasAllManualDimensions) {
    [lengthCm, breadthCm, heightCm] = manualDimensionValues.map((value) => round2(Number(value)));
    dimensionsBasis = 'measured_final_outer_package_dimensions';
  }

  for (const [label, value] of [['length', lengthCm], ['width', breadthCm], ['height', heightCm]]) {
    if (!Number.isFinite(value) || value < MIN_PARCEL_DIMENSION_CM || value > MAX_PARCEL_DIMENSION_CM) {
      throw new Error(`Packed parcel ${label} must be at least 0.20 and no more than ${(MAX_PARCEL_DIMENSION_CM / INCH_TO_CM).toFixed(2)} inches. Measure the complete outer carton, including protective packaging.`);
    }
  }

  const hasManualWeightValue = manualPackedWeightKg !== null && manualPackedWeightKg !== undefined && String(manualPackedWeightKg).trim() !== '';
  const suppliedPackedWeight = hasManualWeightValue ? Number(manualPackedWeightKg) : NaN;
  if (hasManualWeightValue && (!Number.isFinite(suppliedPackedWeight) || suppliedPackedWeight <= 0 || suppliedPackedWeight > 200)) {
    throw new Error('Measured packed gross weight must be a positive number of no more than 200 kg.');
  }

  const effectiveAreaSqIn = artworkWidth * artworkHeight;
  const estimatedDeadWeightKg = method.key === 'heavy_duty_rolled_tube'
    ? Math.max(0.75, round2(((artworkWidth * artworkHeight * 0.002) + 0.55) * 1.15))
    : (isFramed
      ? Math.max(1.2, round2(((outerWidth * outerHeight * 0.0062) + 0.85) * 1.15))
      : Math.max(0.9, round2(((effectiveAreaSqIn * 0.0035) + 0.7) * 1.15)));
  // Shiprocket's standard minimum entered parcel weight is 0.50 kg.
  const hasLegacyWeightValue = legacyPackedWeightKg !== null && legacyPackedWeightKg !== undefined && String(legacyPackedWeightKg).trim() !== '';
  const suppliedLegacyWeight = hasLegacyWeightValue ? Number(legacyPackedWeightKg) : NaN;
  if (hasLegacyWeightValue && !Number.isFinite(suppliedLegacyWeight)) {
    throw new Error('The saved legacy packed weight is invalid. Edit the artwork and enter a valid packed gross weight.');
  }
  const hasMeasuredWeight = Number.isFinite(suppliedPackedWeight) && suppliedPackedWeight > 0;
  const hasLegacyWeight = !hasMeasuredWeight && Number.isFinite(suppliedLegacyWeight) && suppliedLegacyWeight > 0;
  const declaredGrossWeight = hasMeasuredWeight
    ? suppliedPackedWeight
    : (hasLegacyWeight ? suppliedLegacyWeight : estimatedDeadWeightKg);
  const deadWeightKg = round3(Math.max(SHIPROCKET_MINIMUM_ENTERED_WEIGHT_KG, declaredGrossWeight));
  const volumetricWeightKg = round3((lengthCm * breadthCm * heightCm) / VOLUMETRIC_DIVISOR);
  const billableWeightKg = round3(Math.max(deadWeightKg, volumetricWeightKg));

  return {
    packaging_method: method.key,
    packaging_method_label: method.label,
    packaging_depth_in: depthIn,
    length_cm: lengthCm,
    breadth_cm: breadthCm,
    height_cm: heightCm,
    volumetric_weight_kg: volumetricWeightKg,
    billable_weight_kg: billableWeightKg,
    dead_weight_kg: deadWeightKg,
    // Shiprocket receives gross/dead weight plus exact parcel dimensions;
    // its selected courier response supplies the carrier-specific applied weight.
    weight_kg: deadWeightKg,
    manual_packed_weight_kg: hasMeasuredWeight ? round3(suppliedPackedWeight) : null,
    weight_basis: hasMeasuredWeight ? 'measured_packed_gross_weight' : (hasLegacyWeight ? 'legacy_saved_packed_weight' : 'estimated_packed_dead_weight'),
    dimensions_basis: dimensionsBasis,
    manual_packed_length_cm: hasAllManualDimensions ? lengthCm : null,
    manual_packed_breadth_cm: hasAllManualDimensions ? breadthCm : null,
    manual_packed_height_cm: hasAllManualDimensions ? heightCm : null,
    framed_status: isFramed ? 'Framed' : 'Unframed',
    effective_width_in: round2(outerWidth),
    effective_height_in: round2(outerHeight),
    area_sq_in: round2(effectiveAreaSqIn),
  };
}
