import { calculatePhotographyParcelDimensions } from '@/lib/shiprocket';
import { photographyGrade } from '@/lib/photography-pricing';
import { calculatePainterParcel, getDefaultPainterPackagingDepth, getDefaultPainterPackagingMethod } from '@/lib/painter-packaging';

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

/**
 * Resolve a painter parcel from the saved artwork presentation and packaging
 * settings. The rate-quote and order routes must call this exact function.
 */
export function calculatePainterShipmentParcel(painting) {
  const savedPackaging = painting?.presentation_options || {};
  const framedStatus = painting?.framed_status || 'Unframed';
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
    : (packagingMethod === savedMethod
      ? (savedPackaging.packaging_depth_in ?? getDefaultPainterPackagingDepth(packagingMethod))
      : getDefaultPainterPackagingDepth(packagingMethod));

  return calculatePainterParcel({
    artworkWidthIn: painting?.artwork_width_in ?? (Number(painting?.artwork_width_cm) / 2.54),
    artworkHeightIn: painting?.artwork_height_in ?? (Number(painting?.artwork_height_cm) / 2.54),
    framedStatus,
    outerFramedWidthIn: savedPackaging.framed_outer_width_in,
    outerFramedHeightIn: savedPackaging.framed_outer_height_in,
    packagingMethod,
    packagingDepthIn: packagingDepth,
    manualPackedWeightKg: savedPackaging.manual_packed_weight_kg ?? null,
  });
}
