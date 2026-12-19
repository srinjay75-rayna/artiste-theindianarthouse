import { calculatePhotographyParcelDimensions } from '@/lib/shiprocket';
import { photographyGrade } from '@/lib/photography-pricing';
import { calculatePainterParcel, getArtworkDimensionsIn, getDefaultPainterPackagingDepth, getDefaultPainterPackagingMethod, resolveFramedOuterDimensions } from '@/lib/painter-packaging';

const PHOTOGRAPHY_BASE_AREAS = Object.freeze({
  1: 12 * 18,
  2: 16 * 24,
  3: 24 * 36,
  4: 36 * 48,
});

/**
 * Resolve the Shiprocket parcel for a photography selection. This is shared by
 * the rate-quote and create-order routes so the same grade, substrate, fitted
 * print dimensions and presentation always produce the same parcel envelope.
 */
export function calculatePhotographyShipmentParcel({
  grade,
  widthIn,
  heightIn,
  presentationFormat,
  substrateKey = '',
  basePackage = null,
}) {
  const gradeNumber = Number(grade?.grade || 1);
  const packageGradeNumber = gradeNumber <= 4
    ? (substrateKey === 'grade_2_canvas' ? 3 : (substrateKey && gradeNumber === 3 ? 2 : gradeNumber))
    : gradeNumber;
  const referencePackage = basePackage || photographyGrade(packageGradeNumber).package;
  const width = Number(widthIn);
  const height = Number(heightIn);

  if (gradeNumber > 4 || !Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    return { ...referencePackage };
  }

  const baseArea = PHOTOGRAPHY_BASE_AREAS[packageGradeNumber] || PHOTOGRAPHY_BASE_AREAS[1];
  const scaledWeight = Math.max(
    1,
    Math.round(Number(referencePackage.weight) * Math.sqrt((width * height) / baseArea) * 1000) / 1000,
  );

  return {
    ...referencePackage,
    weight: scaledWeight,
    ...calculatePhotographyParcelDimensions({
      widthIn: width,
      heightIn: height,
      presentationFormat: presentationFormat || 'only_print',
      grade: gradeNumber,
      basePackage: referencePackage,
    }),
  };
}

function validSavedLegacyParcel(painting) {
  const weight = Number(painting?.weight_kg);
  const length = Number(painting?.length_cm);
  const breadth = Number(painting?.breadth_cm);
  const height = Number(painting?.height_cm);
  if (![weight, length, breadth, height].every((value) => Number.isFinite(value) && value > 0)) return null;
  return { weight, length, breadth, height };
}

/**
 * Resolve a painter parcel from the saved artwork presentation and packaging
 * settings. The rate-quote and order routes must call this exact function.
 */
export function calculatePainterShipmentParcel(painting) {
  const savedPackaging = painting?.presentation_options && typeof painting.presentation_options === 'object'
    ? painting.presentation_options
    : {};
  const explicitFramedStatus = String(painting?.framed_status || '').trim();
  const selectedPresentationKey = String(
    painting?.presentation_key || savedPackaging.default_key || (explicitFramedStatus === 'Framed' ? 'framed' : 'unframed')
  ).toLowerCase();
  // Selected presentation data from cart/rate requests is authoritative. For
  // old rows without a cart selection or explicit status, use the saved default.
  const framedStatus = selectedPresentationKey === 'framed'
    || (explicitFramedStatus === 'Framed' && !painting?.presentation_key)
    || String(painting?.delivery_format || '').trim() === 'Framed Artwork (Canvas or Paper, Ready to Hang)'
    ? 'Framed'
    : 'Unframed';

  const artworkDimensions = getArtworkDimensionsIn(painting);
  if (!Number.isFinite(artworkDimensions.widthIn) || artworkDimensions.widthIn <= 0
    || !Number.isFinite(artworkDimensions.heightIn) || artworkDimensions.heightIn <= 0) {
    // Some historic rows pre-date the dedicated artwork-dimension columns and
    // contain a non-standard dimensions label. Preserve their previously saved
    // valid parcel until the Artist opens Edit and confirms the actual size.
    // This prevents a legacy listing with a valid existing parcel from breaking
    // checkout merely because its display-size text cannot be parsed.
    const legacyParcel = validSavedLegacyParcel(painting);
    if (legacyParcel) {
      const volumetricWeightKg = Number(((legacyParcel.length * legacyParcel.breadth * legacyParcel.height) / 5000).toFixed(3));
      return {
        weight_kg: Number(Math.max(0.5, legacyParcel.weight).toFixed(3)),
        length_cm: Math.ceil(legacyParcel.length),
        breadth_cm: Math.ceil(legacyParcel.breadth),
        height_cm: Math.ceil(legacyParcel.height),
        dead_weight_kg: Number(Math.max(0.5, legacyParcel.weight).toFixed(3)),
        volumetric_weight_kg: volumetricWeightKg,
        billable_weight_kg: Number(Math.max(legacyParcel.weight, volumetricWeightKg, 0.5).toFixed(3)),
        weight_basis: 'legacy_saved_packed_weight',
        dimensions_basis: 'legacy_saved_package_dimensions',
        framed_status: framedStatus,
      };
    }
    throw new Error(`“${painting?.title || 'This artwork'}” needs confirmed artwork dimensions and a valid saved parcel before courier checkout. Open Edit Artwork in Artist Studio and save its size and packaging details.`);
  }

  const inferredMethod = getDefaultPainterPackagingMethod({
    framedStatus,
    deliveryFormat: painting?.delivery_format,
  });
  const savedMethod = String(savedPackaging.packaging_method || inferredMethod);
  const packagingMethod = framedStatus === 'Framed'
    ? 'reinforced_framed_box'
    : (savedMethod === 'reinforced_framed_box' ? inferredMethod : savedMethod);
  const packagingDepth = packagingMethod === 'heavy_duty_rolled_tube'
    ? null
    : (framedStatus === 'Framed'
      ? 2.2
      : (packagingMethod === savedMethod
        ? (savedPackaging.packaging_depth_in ?? getDefaultPainterPackagingDepth(packagingMethod))
        : getDefaultPainterPackagingDepth(packagingMethod)));
  const frameDimensions = resolveFramedOuterDimensions({ ...painting, presentation_options: savedPackaging });
  const offeredOptions = Array.isArray(savedPackaging.options) ? savedPackaging.options : [];
  const hasPairedPresentation = offeredOptions.some((option) => option?.key === 'framed') && offeredOptions.some((option) => option?.key === 'unframed');
  const measuredPackingKey = String(savedPackaging.manual_packed_for_key || '').toLowerCase();
  const measuredPackingApplies = measuredPackingKey
    ? measuredPackingKey === selectedPresentationKey
    : (!hasPairedPresentation || selectedPresentationKey === String(savedPackaging.default_key || 'unframed').toLowerCase());
  const measuredWeight = measuredPackingApplies ? (savedPackaging.manual_packed_weight_kg ?? null) : null;
  const legacyWeight = measuredPackingApplies
    && (!savedPackaging.weight_basis || savedPackaging.weight_basis === 'legacy_saved_packed_weight')
    ? (Number(painting?.weight_kg) > 0 ? painting.weight_kg : null)
    : null;

  return calculatePainterParcel({
    artworkWidthIn: artworkDimensions.widthIn,
    artworkHeightIn: artworkDimensions.heightIn,
    framedStatus,
    outerFramedWidthIn: frameDimensions.framed_outer_width_in,
    outerFramedHeightIn: frameDimensions.framed_outer_height_in,
    packagingMethod,
    packagingDepthIn: packagingDepth,
    manualPackedWeightKg: measuredWeight,
    legacyPackedWeightKg: legacyWeight,
    manualPackedDimensionsCm: measuredPackingApplies ? {
      length_cm: savedPackaging.manual_packed_length_cm,
      breadth_cm: savedPackaging.manual_packed_breadth_cm,
      height_cm: savedPackaging.manual_packed_height_cm,
    } : null,
  });
}
