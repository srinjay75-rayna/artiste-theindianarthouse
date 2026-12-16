/**
 * Public, display-only Version 24 fine-art photography grade catalogue.
 * Production costs, vendor quotations and artist payout multipliers live only
 * in the server-only lib/pricingEngine.js module.
 */

/** PhotoStop size groups. Prices are computed privately on the server. */
// package.weight values below are internal reference parcel weights used only
// as quote inputs. They are not vendor-weighed actual weights; the shipping
// route scales the reference by fitted print area and Shiprocket returns its
// own chargeable/billable weight for each courier quote.
export const PHOTOGRAPHY_SIZE_OPTIONS = [
  { key: '8x12', size: '8 × 12 Inches · Approx. A4', width_inches: 8, height_inches: 12 },
  { key: '12x18', size: '12 × 18 Inches · Approx. A3', width_inches: 12, height_inches: 18 },
  { key: '16x24', size: '16 × 24 Inches', width_inches: 16, height_inches: 24 },
  { key: '20x30', size: '20 × 30 Inches', width_inches: 20, height_inches: 30 },
  { key: '24x36', size: '24 × 36 Inches', width_inches: 24, height_inches: 36 },
  { key: '30x40', size: '30 × 40 Inches', width_inches: 30, height_inches: 40 },
  { key: '36x48', size: '36 × 48 Inches', width_inches: 36, height_inches: 48 },
];

export const PHOTOGRAPHY_GRADES = [
  {
    grade: 1, key: 'grade_1', name: 'The Cotton Sheet', label: 'GRADE I', size: '12 × 18 Inches', edition: 30,
    width_inches: 12, height_inches: 18, aspect_ratio: '2 / 3', media_key: 'edition_etching_rag', frame_style: 'sheet',
    substrate: 'Canson® Edition Etching Rag 310 gsm · 100% cotton archival paper',
    framing: 'Unframed archival sheet with a 2-inch cotton handling border. No frame, glazing or hanging hardware is supplied.',
    finish: 'Unframed Archival Sheet',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'An unframed archival cotton sheet presented with a generous 2-inch handling border.',
    package: { weight: 1, length_cm: 48, breadth_cm: 36, height_cm: 6 },
  },
  {
    grade: 2, key: 'grade_2', name: 'The Etching Frame', label: 'GRADE II', size: '16 × 24 Inches', edition: 20,
    width_inches: 16, height_inches: 24, aspect_ratio: '2 / 3', media_key: 'photo_rag_ultra_smooth', frame_style: 'gallery',
    substrate: 'Hahnemühle Photo Rag® Ultra Smooth 305 gsm · 100% cotton archival paper',
    framing: 'Photo Rag Ultra Smooth print with a 2-inch conservation margin and a 2-inch Standard Gallery Frame.',
    finish: 'Print + 2-inch Conservation Margin + 2-inch Standard Gallery Frame',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A smooth archival Photo Rag print, conservation-matted and museum framed.',
    package: { weight: 3, length_cm: 68, breadth_cm: 54, height_cm: 14 },
  },
  {
    grade: 3, key: 'grade_3', name: 'The Photo Rag Edition', label: 'GRADE III', size: '24 × 36 Inches', edition: 10,
    width_inches: 24, height_inches: 36, aspect_ratio: '2 / 3', media_key: 'photo_rag', frame_style: 'gallery',
    substrate: 'Hahnemühle Photo Rag® 308 gsm · 100% cotton archival paper',
    framing: 'Select Only Print, Print + 1-inch Frame, or 2-inch Margin + 1-inch Frame in the presentation options.',
    finish: 'Archival Photo Rag Print · Presentation selected separately',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'An archival 308 GSM Photo Rag print, with the selected presentation prepared for collection.',
    package: { weight: 3, length_cm: 68, breadth_cm: 54, height_cm: 14 },
  },
  {
    grade: 4, key: 'grade_4', name: 'The Baryta Floating Edition', label: 'GRADE IV', size: '36 × 48 Inches', edition: 5,
    width_inches: 36, height_inches: 48, aspect_ratio: '3 / 4', media_key: 'photo_rag_baryta', frame_style: 'floating',
    substrate: '315 GSM German Hahnemühle Photo Rag Baryta',
    framing: 'Monumental 3 × 4 ft Photo Rag Baryta with a 2-inch floating margin and a deep L-profile floating frame.',
    finish: '2-inch Floating Margin + Deep L-Profile Floating Frame',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A monumental Photo Rag Baryta edition finished with a deep L-profile floating frame.',
    package: { weight: 14, length_cm: 132, breadth_cm: 108, height_cm: 28 },
  },
  {
    grade: 5, key: 'grade_5', name: 'The Sovereign Museum Edition — Single Edition 1 of 1', label: 'GRADE V · THE SOVEREIGN MUSEUM EDITION',
    size: '24 × 36 Inches or 36 × 54 Inches', sizes: [
      { key: 'smaller', label: 'Smaller Size', size: '24 × 36 Inches', width_inches: 24, height_inches: 36 },
      { key: 'large', label: 'Large Size', size: '36 × 54 Inches', width_inches: 36, height_inches: 54 },
    ],
    edition: 1, width_inches: 24, height_inches: 36, aspect_ratio: '2 / 3', media_key: 'photo_rag_baryta', frame_style: 'sovereign',
    substrate: '325 GSM German Hahnemühle Photo Rag Baryta · 3 mm Aluminum Dibond® 3D float-mounted in a bespoke solid hardwood shadow box with Tru Vue® Optium Museum Acrylic® (99% UV, anti-reflective and shatterproof).',
    framing: 'Bespoke solid hardwood shadow box and Tru Vue® Optium Museum Acrylic®. Available finishes are configured privately by the Host.',
    finish: 'Bespoke 3D Float-Mounted Museum Shadow Box',
    permanence: 'A singular museum-grade presentation; the two available sizes share one worldwide 1 of 1 edition pool.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a unique 1-of-1 edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured, specialist-handled doorstep transit protection.',
    copy: 'A singular worldwide 1-of-1 Sovereign edition, available in two sizes from one shared edition pool.',
    package: { weight: 18, length_cm: 160, breadth_cm: 120, height_cm: 34 },
  },
];

/** Customer-selectable Grade II frame finishes. */
export const GRADE_II_FRAME_FINISHES = [
  { id: 'elegant-mahogany', name: 'Elegant Mahogany', color: '#5E2419', profile: 'wood' },
  { id: 'ornate-antique-gold-mahogany', name: 'Ornate Antique Gold & Mahogany', color: '#5E2419', innerLip: '#C5A059', profile: 'ornate' },
  { id: 'matte-gallery-black', name: 'Matte Gallery Black', color: '#1C1C1E', profile: 'matte' },
  { id: 'warm-natural-teak', name: 'Warm Natural Teak', color: '#A86B3E', profile: 'wood' },
  { id: 'deep-espresso-walnut', name: 'Deep Espresso Walnut', color: '#3B261D', profile: 'wood' },
  { id: 'crisp-gallery-white', name: 'Crisp Gallery White', color: '#F5F4F0', profile: 'painted' },
];

/** Customer-selectable Grade IV deep-channel floating frame finishes. */
export const GRADE_IV_FRAME_FINISHES = [
  { id: 'elegant-mahogany-floating', name: 'Elegant Mahogany Floating', color: '#5E2419', innerLip: '#2B110C', profile: 'wood' },
  { id: 'matte-charcoal-black-floating', name: 'Matte Charcoal Black Floating', color: '#1D1E20', innerLip: '#111113', profile: 'matte' },
];

export function photographyGrade(value) {
  const grade = Number(value || 1);
  return PHOTOGRAPHY_GRADES.find((entry) => entry.grade === grade) || PHOTOGRAPHY_GRADES[0];
}
