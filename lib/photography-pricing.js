/**
 * Public Honeycomb fine-art photography edition catalogue.
 * Display-only specifications. Internal production costs and all pricing math
 * live exclusively in the server-only lib/pricingEngine.js module.
 */
export const PHOTOGRAPHY_GRADES = [
  {
    grade: 1, key: 'grade_1', name: 'The Cotton Sheet', label: 'GRADE I', size: '12 × 18 Inches', edition: 30,
    width_inches: 18, height_inches: 12, media_key: 'photo_rag', frame_style: 'sheet',
    substrate: '308 GSM German Hahnemühle Photo Rag · 100% cotton archival paper',
    framing: 'Print only · unframed archival sheet with a 2-inch cotton handling border.',
    finish: 'Print Only',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'An unframed archival sheet presented with a generous warm cotton handling border.',
    package: { weight: 1, length_cm: 48, breadth_cm: 36, height_cm: 6 },
  },
  {
    grade: 2, key: 'grade_2', name: 'The Etching Frame', label: 'GRADE II', size: '16 × 24 Inches', edition: 20,
    width_inches: 24, height_inches: 16, media_key: 'german_etching', frame_style: 'gallery',
    substrate: '310 GSM German Hahnemühle German Etching mould-made paper',
    framing: 'Print + 2-inch margin + 2-inch museum frame, with conservation-grade protective glazing and ready-to-hang hardware.',
    finish: 'Print + 2-inch Margin + 2-inch Frame',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A mould-made German Etching print, museum framed and ready to hang.',
    package: { weight: 3, length_cm: 68, breadth_cm: 54, height_cm: 14 },
  },
  {
    grade: 3, key: 'grade_3', name: 'The Baryta Salon', label: 'GRADE III', size: '20 × 30 Inches', edition: 10,
    width_inches: 30, height_inches: 20, media_key: 'photo_rag_baryta', frame_style: 'baryta',
    substrate: '315 GSM German Hahnemühle Photo Rag Baryta',
    framing: 'Print + 2-inch margin + 2-inch museum frame, finished for a refined salon presentation with ready-to-hang hardware.',
    finish: 'Print + 2-inch Margin + 2-inch Frame',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A luminous Baryta salon print in a bespoke museum frame.',
    package: { weight: 5, length_cm: 84, breadth_cm: 64, height_cm: 18 },
  },
  {
    grade: 4, key: 'grade_4', name: 'The Daguerre Atelier', label: 'GRADE IV', size: '24 × 36 Inches', edition: 5,
    width_inches: 36, height_inches: 24, media_key: 'daguerre_canvas', frame_style: 'atelier',
    substrate: '400 GSM German Hahnemühle Daguerre Canvas',
    framing: 'Print + 2-inch margin + 2-inch museum frame, with the archival canvas presentation professionally finished and ready to hang.',
    finish: 'Print + 2-inch Margin + 2-inch Frame',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A generous archival canvas edition for a considered gallery wall.',
    package: { weight: 9, length_cm: 104, breadth_cm: 80, height_cm: 24 },
  },
  {
    grade: 5, key: 'grade_5', name: 'The Sovereign Baryta (Single Edition 1 of 1)', label: 'GRADE V · THE SOVEREIGN BARYTA', size: '36 × 48 Inches', edition: 1,
    width_inches: 48, height_inches: 36, media_key: 'photo_rag_baryta', frame_style: 'sovereign',
    substrate: '315 GSM German Hahnemühle Photo Rag Baryta',
    framing: 'Monumental 3 × 4 ft print + 2-inch margin + 2-inch museum frame, individually finished as the sole Sovereign edition.',
    finish: 'Monumental Print + 2-inch Margin + 2-inch Frame',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a unique 1-of-1 edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A singular 1-of-1 Sovereign edition, created for a monumental gallery wall.',
    package: { weight: 14, length_cm: 150, breadth_cm: 112, height_cm: 30 },
  },
];

export function photographyGrade(value) {
  const grade = Number(value || 1);
  return PHOTOGRAPHY_GRADES.find((entry) => entry.grade === grade) || PHOTOGRAPHY_GRADES[0];
}
