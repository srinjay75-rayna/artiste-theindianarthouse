const INCH_TO_CM = 2.54;
const MAX_ARTWORK_DIMENSION_IN = 1000;
const MAX_PARCEL_DIMENSION_CM = 300;
const VOLUMETRIC_DIVISOR = 5000;
const money3 = (value) => Math.round(Number(value) * 1000) / 1000;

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
    guidance: 'Rolled with acid-free tissue inside a crush-proof spiral kraft/PVC tube. Tube diameter defaults to 5 inches.',
    defaultDepthIn: 5,
  },
  {
    key: 'reinforced_framed_box',
    label: 'Reinforced Box / Crate — Framed Artwork (Shatterproof Acrylic/Plexiglass Only)',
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
  return methodMap.get(String(methodKey || ''))?.defaultDepthIn ?? 0.5;
}

function positiveDimension(value, label, maximum = MAX_ARTWORK_DIMENSION_IN) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > maximum) {
    throw new Error(`${label} must be greater than zero and no more than ${maximum} inches.`);
  }
  return number;
}

/**
 * Create the courier outer parcel from the Painter's true artwork dimensions
 * and selected protection method. Box methods add 1 inch of clearance to each
 * edge (2 inches overall). Rolled tubes use the artwork's shorter side + 4 in
 * as tube length and the selected tube diameter for both cross-section axes.
 * The returned weight is an estimated chargeable input (max of optional
 * measured dead weight and computed volumetric weight), never a claimed
 * physical weigh-in.
 */
export function calculatePainterParcel({
  artworkWidthIn,
  artworkHeightIn,
  packagingMethod,
  packagingDepthIn,
  manualPackedWeightKg = null,
} = {}) {
  const width = positiveDimension(artworkWidthIn, 'Artwork width');
  const height = positiveDimension(artworkHeightIn, 'Artwork height');
  const method = methodMap.get(String(packagingMethod || ''));
  if (!method) throw new Error('Choose one of the four supported Painter packaging methods.');

  const depth = packagingDepthIn === '' || packagingDepthIn === null || packagingDepthIn === undefined
    ? method.defaultDepthIn
    : positiveDimension(packagingDepthIn, 'Packaging depth', 24);
  let parcelLengthIn;
  let parcelWidthIn;
  let parcelHeightIn;

  if (method.key === 'heavy_duty_rolled_tube') {
    parcelLengthIn = Math.min(width, height) + 4;
    parcelWidthIn = depth;
    parcelHeightIn = depth;
  } else {
    parcelLengthIn = Math.max(width, height) + 2;
    parcelWidthIn = Math.min(width, height) + 2;
    parcelHeightIn = depth;
  }

  const lengthCm = Number((parcelLengthIn * INCH_TO_CM).toFixed(2));
  const breadthCm = Number((parcelWidthIn * INCH_TO_CM).toFixed(2));
  const heightCm = Number((parcelHeightIn * INCH_TO_CM).toFixed(2));
  for (const [label, value] of [['length', lengthCm], ['width', breadthCm], ['height', heightCm]]) {
    if (!Number.isFinite(value) || value <= 0 || value > MAX_PARCEL_DIMENSION_CM) {
      throw new Error(`Calculated parcel ${label} must be between 0 and ${MAX_PARCEL_DIMENSION_CM} cm. Review the artwork dimensions and packaging depth.`);
    }
  }

  const volumetricWeightKg = money3((lengthCm * breadthCm * heightCm) / VOLUMETRIC_DIVISOR);
  const manualWeight = manualPackedWeightKg === '' || manualPackedWeightKg === null || manualPackedWeightKg === undefined
    ? null
    : Number(manualPackedWeightKg);
  if (manualWeight !== null && (!Number.isFinite(manualWeight) || manualWeight < 0.2 || manualWeight > 200)) {
    throw new Error('Optional manual packed weight must be between 0.2 kg and 200 kg. Leave it blank to use the volumetric estimate.');
  }
  const shiprocketWeightKg = money3(Math.max(0.2, volumetricWeightKg, manualWeight || 0));

  return {
    packaging_method: method.key,
    packaging_method_label: method.label,
    packaging_depth_in: Number(depth.toFixed(2)),
    length_cm: lengthCm,
    breadth_cm: breadthCm,
    height_cm: heightCm,
    volumetric_weight_kg: volumetricWeightKg,
    manual_packed_weight_kg: manualWeight === null ? null : money3(manualWeight),
    weight_kg: shiprocketWeightKg,
    weight_basis: manualWeight === null ? 'volumetric_estimate' : (manualWeight >= volumetricWeightKg ? 'manual_actual' : 'volumetric_estimate'),
  };
}
