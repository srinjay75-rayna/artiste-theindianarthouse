const INCH_TO_CM = 2.54;
const MAX_ARTWORK_DIMENSION_IN = 1000;
const MAX_PARCEL_DIMENSION_CM = 300;
const VOLUMETRIC_DIVISOR = 5000;
const round2 = (value) => Math.round(Number(value) * 100) / 100;
const round3 = (value) => Math.round(Number(value) * 1000) / 1000;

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
    guidance: 'Rolled with acid-free tissue inside a crush-proof spiral kraft/PVC tube. Courier dimensions use a 13 cm tube diameter.',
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
 * Calculate a courier-safe Painter parcel from the artwork's real dimensions.
 * The returned weight_kg is the estimated dead weight sent to Shiprocket;
 * Shiprocket independently compares it with its own volumetric calculation.
 * manualPackedWeightKg remains an ignored compatibility argument for older
 * saved listings and is never required from a Painter.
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

  const outerWidth = isFramed ? positiveDimension(outerFramedWidthIn, 'Outer framed width') : artworkWidth;
  const outerHeight = isFramed ? positiveDimension(outerFramedHeightIn, 'Outer framed height') : artworkHeight;
  let lengthCm;
  let breadthCm;
  let heightCm;
  let depthIn = null;

  if (method.key === 'heavy_duty_rolled_tube') {
    // Shiprocket accepts a rectangular envelope for this cylindrical parcel.
    lengthCm = Math.ceil(Math.min(artworkWidth, artworkHeight) * INCH_TO_CM) + 10;
    breadthCm = 13;
    heightCm = 13;
  } else {
    const longSideIn = Math.max(outerWidth, outerHeight);
    const shortSideIn = Math.min(outerWidth, outerHeight);
    const selectedDepth = packagingDepthIn === '' || packagingDepthIn === null || packagingDepthIn === undefined
      ? method.defaultDepthIn
      : positiveDimension(packagingDepthIn, 'Packaging depth', 24);
    depthIn = selectedDepth;
    lengthCm = round2((longSideIn * INCH_TO_CM) + 6);
    breadthCm = round2((shortSideIn * INCH_TO_CM) + 6);
    heightCm = round2(Math.max(4, (selectedDepth * INCH_TO_CM) + 2.5));
  }

  for (const [label, value] of [['length', lengthCm], ['width', breadthCm], ['height', heightCm]]) {
    if (!Number.isFinite(value) || value <= 0 || value > MAX_PARCEL_DIMENSION_CM) {
      throw new Error(`Calculated parcel ${label} must be between 0 and ${MAX_PARCEL_DIMENSION_CM} cm. Review the artwork dimensions and packaging method.`);
    }
  }

  const effectiveAreaSqIn = artworkWidth * artworkHeight;
  const deadWeightKg = method.key === 'heavy_duty_rolled_tube'
    ? Math.max(0.6, round2((artworkWidth * artworkHeight * 0.0018) + 0.45))
    : Math.max(0.8, round2((effectiveAreaSqIn * (isFramed ? 0.0055 : 0.003)) + 0.6));
  const volumetricWeightKg = round3((lengthCm * breadthCm * heightCm) / VOLUMETRIC_DIVISOR);
  const billableWeightKg = round2(Math.max(deadWeightKg, volumetricWeightKg));

  return {
    packaging_method: method.key,
    packaging_method_label: method.label,
    packaging_depth_in: depthIn,
    length_cm: lengthCm,
    breadth_cm: breadthCm,
    height_cm: heightCm,
    volumetric_weight_kg: volumetricWeightKg,
    dead_weight_kg: deadWeightKg,
    billable_weight_kg: billableWeightKg,
    // Shiprocket's `weight` parameter is the dead-weight estimate. The carrier
    // calculates the final MAX(dead weight, volumetric weight) from dimensions.
    weight_kg: deadWeightKg,
    manual_packed_weight_kg: null,
    weight_basis: 'auto_calculated_dead_weight',
    framed_status: isFramed ? 'Framed' : 'Unframed',
    effective_width_in: round2(outerWidth),
    effective_height_in: round2(outerHeight),
    area_sq_in: round2(effectiveAreaSqIn),
  };
}
