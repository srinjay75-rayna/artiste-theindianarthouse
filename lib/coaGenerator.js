import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { resolvePhotographyCoaMetadata } from '@/lib/photography-master-gradation';

export const COA_STORAGE_BUCKET = 'coa-assets';
const MM_TO_PT = 2.83465;
const PAGE_WIDTH_PT = 148 * MM_TO_PT;
const PAGE_HEIGHT_PT = 210 * MM_TO_PT;
const PAPER = rgb(0xFA / 255, 0xF7 / 255, 0xF0 / 255);

// Try the exact current-main URLs requested by the design manual first.
// Those two static filenames currently return HTTP 404 on main, so retain a
// pinned Google Fonts revision containing the static TTF binaries as fallback.
const GOOGLE_FONTS_STATIC_URLS = {
  'CormorantGaramond-Bold.ttf': [
    'https://raw.githubusercontent.com/google/fonts/main/ofl/cormorantgaramond/CormorantGaramond-Bold.ttf',
    'https://raw.githubusercontent.com/google/fonts/c06520efccd2c99d970b536d4f62cb4d95b4e6b2/ofl/cormorantgaramond/CormorantGaramond-Bold.ttf',
  ],
  'CormorantGaramond-Italic.ttf': [
    'https://raw.githubusercontent.com/google/fonts/main/ofl/cormorantgaramond/CormorantGaramond-Italic.ttf',
    'https://raw.githubusercontent.com/google/fonts/c06520efccd2c99d970b536d4f62cb4d95b4e6b2/ofl/cormorantgaramond/CormorantGaramond-Italic.ttf',
  ],
};

const CORMORANT_STATIC_FONT_FILES = new Set([
  'CormorantGaramond-Bold.ttf',
  'CormorantGaramond-Italic.ttf',
]);

// Cache in-flight and downloaded font bytes while allowing failed requests to retry.
const staticFontCache = new Map();

// Strip unsafe characters from visible text. Keep intentional internal spacing
// when drawing complete template lines, but normalize user-supplied fields.
const sanitizeRenderedText = (value) => String(value ?? '')
  .replace(/\u00AE/g, '')
  .replace(/[\[\]]/g, '')
  .replace(/_+/g, ' ')
  .replace(/[\r\n\t]+/g, ' ')
  .trim();

const cleanVariable = (value) => sanitizeRenderedText(value)
  .replace(/\s{2,}/g, ' ')
  .trim();

const safePathPart = (value) => cleanVariable(value)
  .replace(/[^a-zA-Z0-9.-]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 120) || 'certificate';

// Exact Canva top-Y to pdf-lib baseline conversion.
const pdfY = (topY_mm, fontSizePt) =>
  (210 - Number(topY_mm)) * MM_TO_PT - (Number(fontSizePt) * 0.72);

const mm = (value) => Number(value) * MM_TO_PT;

function normalizeStoragePath(value) {
  const path = String(value ?? '').trim().replace(/^\/+/, '');
  const bucketPrefix = `${COA_STORAGE_BUCKET}/`;
  return path.startsWith(bucketPrefix)
    ? path.slice(bucketPrefix.length)
    : path;
}

async function downloadStorageAsset(supabase, candidates) {
  for (const path of candidates) {
    try {
      const { data, error } = await supabase.storage
        .from(COA_STORAGE_BUCKET)
        .download(path);

      if (!error && data) {
        return {
          bytes: Buffer.from(await data.arrayBuffer()),
          path,
        };
      }
    } catch (error) {
      console.warn(
        `COA asset unavailable (${path}):`,
        error?.message || error,
      );
    }
  }

  return null;
}

async function downloadGoogleStaticFont(fileName) {
  const urls = GOOGLE_FONTS_STATIC_URLS[fileName];

  if (!CORMORANT_STATIC_FONT_FILES.has(fileName) || !urls?.length) {
    throw new Error(`No static Cormorant font is configured for ${fileName}.`);
  }

  if (!staticFontCache.has(fileName)) {
    const downloadPromise = (async () => {
      let lastError = null;

      for (const url of urls) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);

        try {
          const response = await fetch(url, {
            method: 'GET',
            headers: { Accept: 'application/octet-stream' },
            signal: controller.signal,
          });

          if (!response.ok) {
            throw new Error(
              `Google Fonts returned HTTP ${response.status} for ${fileName} at ${url}.`,
            );
          }

          const bytes = Buffer.from(await response.arrayBuffer());

          if (bytes.length < 10000) {
            throw new Error(
              `Google Fonts returned an invalid or incomplete TTF for ${fileName}.`,
            );
          }

          return bytes;
        } catch (error) {
          lastError = error;

          console.warn(
            `Cormorant static font source unavailable for ${fileName}; trying the next source:`,
            error?.message || error,
          );
        } finally {
          clearTimeout(timeout);
        }
      }

      throw lastError || new Error(`Unable to download ${fileName}.`);
    })();

    staticFontCache.set(fileName, downloadPromise);
  }

  try {
    return await staticFontCache.get(fileName);
  } catch (error) {
    staticFontCache.delete(fileName);
    throw error;
  }
}

async function embedFont(pdfDoc, supabase, fileName, fallbackFont) {
  // Always try the requested static Google Fonts Cormorant face first.
  if (CORMORANT_STATIC_FONT_FILES.has(fileName)) {
    try {
      const staticFontBytes = await downloadGoogleStaticFont(fileName);

      return await pdfDoc.embedFont(
        staticFontBytes,
        { subset: true },
      );
    } catch (error) {
      console.warn(
        `Static Google Cormorant font ${fileName} is unavailable; trying the stored font:`,
        error?.message || error,
      );
    }
  }

  // Keep the private Supabase font as a resilience fallback.
  const asset = await downloadStorageAsset(
    supabase,
    [`fonts/${fileName}`, fileName],
  );

  if (asset?.bytes?.length) {
    try {
      return await pdfDoc.embedFont(
        asset.bytes,
        { subset: true },
      );
    } catch (error) {
      console.warn(
        `COA font ${fileName} could not be embedded; using PDF fallback:`,
        error?.message || error,
      );
    }
  }

  return pdfDoc.embedFont(fallbackFont);
}

function colorFromHex(colorHex) {
  const hex = String(colorHex || '').replace('#', '');

  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    throw new Error(`Invalid COA color: ${colorHex}`);
  }

  return rgb(
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255,
  );
}

// Canva spacing N = (N / 1000) * fontSizePt.
function canvaTrackingPt(fontSizePt, canvaSpacing) {
  return (Number(canvaSpacing) / 1000) * Number(fontSizePt);
}

function trackedTextWidth(text, font, fontSizePt, canvaSpacing) {
  const characters = Array.from(sanitizeRenderedText(text));
  const trackingPt = canvaTrackingPt(fontSizePt, canvaSpacing);

  const glyphWidth = characters.reduce(
    (total, character) => (
      total + font.widthOfTextAtSize(character, fontSizePt)
    ),
    0,
  );

  return glyphWidth + Math.max(0, characters.length - 1) * trackingPt;
}

/**
 * Draw one line character-by-character using Canva's tracking conversion.
 * Canva spacing N is converted to (N / 1000) * fontSizePt points between
 * adjacent Unicode characters. The complete tracked line is centered on-page.
 */
function drawTrackedCentered(
  page,
  text,
  font,
  fontSizePt,
  topY_mm,
  colorHex,
  canvaSpacing,
  maxWidthMm,
  minimumFontSizePt = 4.5,
) {
  const safeText = sanitizeRenderedText(text);
  if (!safeText) return;

  const characters = Array.from(safeText);
  let finalSize = Number(fontSizePt);

  const minSize = Math.max(
    4.5,
    Number(minimumFontSizePt) || 4.5,
  );

  const maxWidthPt = mm(maxWidthMm);
  let trackingPt = canvaTrackingPt(finalSize, canvaSpacing);

  const measureAtSize = (candidateSize) => {
    const candidateTracking = canvaTrackingPt(
      candidateSize,
      canvaSpacing,
    );

    const glyphWidth = characters.reduce(
      (total, character) => (
        total + font.widthOfTextAtSize(character, candidateSize)
      ),
      0,
    );

    return (
      glyphWidth +
      Math.max(0, characters.length - 1) * candidateTracking
    );
  };

  // Preserve the specified size whenever the line fits; reduce only when MaxW
  // requires it. Canva tracking is recalculated with every candidate size.
  let totalWidth = measureAtSize(finalSize);

  while (
    maxWidthPt > 0 &&
    totalWidth > maxWidthPt &&
    finalSize > minSize
  ) {
    finalSize = Math.max(
      minSize,
      Math.round((finalSize - 0.1) * 100) / 100,
    );

    totalWidth = measureAtSize(finalSize);
  }

  trackingPt = canvaTrackingPt(finalSize, canvaSpacing);

  let cursorX = (PAGE_WIDTH_PT - totalWidth) / 2;

  const baselineY = pdfY(
    topY_mm,
    finalSize,
  );

  const color = colorFromHex(colorHex);

  characters.forEach((character, index) => {
    const characterWidth = font.widthOfTextAtSize(
      character,
      finalSize,
    );

    if (character !== ' ') {
      page.drawText(character, {
        x: cursorX,
        y: baselineY,
        size: finalSize,
        font,
        color,
      });
    }

    cursorX += characterWidth;

    if (index < characters.length - 1) {
      cursorX += trackingPt;
    }
  });
}

/** Draws a tracked line around a custom horizontal center, used by the signature block. */
function drawTrackedAtCenterX(
  page,
  text,
  font,
  fontSizePt,
  topY_mm,
  colorHex,
  canvaSpacing,
  maxWidthMm,
  centerX_mm,
) {
  const safeText = sanitizeRenderedText(text);
  if (!safeText) return;

  const characters = Array.from(safeText);
  let finalSize = Number(fontSizePt);

  const maxWidthPt = mm(maxWidthMm);
  const centerXPt = mm(centerX_mm);

  const measureAtSize = (candidateSize) => {
    const tracking = canvaTrackingPt(
      candidateSize,
      canvaSpacing,
    );

    const glyphWidth = characters.reduce(
      (total, character) => (
        total + font.widthOfTextAtSize(character, candidateSize)
      ),
      0,
    );

    return (
      glyphWidth +
      Math.max(0, characters.length - 1) * tracking
    );
  };

  let totalWidth = measureAtSize(finalSize);

  while (
    maxWidthPt > 0 &&
    totalWidth > maxWidthPt &&
    finalSize > 4.5
  ) {
    finalSize = Math.max(
      4.5,
      Math.round((finalSize - 0.1) * 100) / 100,
    );

    totalWidth = measureAtSize(finalSize);
  }

  const trackingPt = canvaTrackingPt(
    finalSize,
    canvaSpacing,
  );

  let cursorX = centerXPt - totalWidth / 2;

  const baselineY = pdfY(
    topY_mm,
    finalSize,
  );

  const color = colorFromHex(colorHex);

  characters.forEach((character, index) => {
    const characterWidth = font.widthOfTextAtSize(
      character,
      finalSize,
    );

    if (character !== ' ') {
      page.drawText(character, {
        x: cursorX,
        y: baselineY,
        size: finalSize,
        font,
        color,
      });
    }

    cursorX += characterWidth;

    if (index < characters.length - 1) {
      cursorX += trackingPt;
    }
  });
}

// ============================================================
// MASK — INTENTIONALLY EMPTY
// ============================================================

function drawMask(page, topY_mm, heightMm) {
  // Intentionally empty. The supplied master shell is already clean.
  // Never paint over the artwork, printed copy, signature lines, or seal zone.
}

// ============================================================
// MASTER CERTIFICATE BACKGROUND
// ============================================================

async function embedShell(pdfDoc, page, supabase) {
  const shell = await downloadStorageAsset(
    supabase,
    [
      'templates/master_coa_shell.png',
      'master_coa_shell.png',
    ],
  );

  if (shell?.bytes?.length) {
    try {
      const image = await pdfDoc.embedPng(shell.bytes);

      page.drawImage(image, {
        x: 0,
        y: 0,
        width: PAGE_WIDTH_PT,
        height: PAGE_HEIGHT_PT,
      });

      return true;
    } catch (error) {
      console.warn(
        'COA shell could not be embedded; using the clean fallback background:',
        error?.message || error,
      );
    }
  }

  // Fallback only applies when the master shell is unavailable.
  page.drawRectangle({
    x: 0,
    y: 0,
    width: PAGE_WIDTH_PT,
    height: PAGE_HEIGHT_PT,
    color: PAPER,
  });

  page.drawRectangle({
    x: mm(5),
    y: mm(5),
    width: PAGE_WIDTH_PT - mm(10),
    height: PAGE_HEIGHT_PT - mm(10),
    borderColor: rgb(0.72, 0.58, 0.28),
    borderWidth: 1.1,
  });

  page.drawRectangle({
    x: mm(7),
    y: mm(7),
    width: PAGE_WIDTH_PT - mm(14),
    height: PAGE_HEIGHT_PT - mm(14),
    borderColor: rgb(0.84, 0.76, 0.58),
    borderWidth: 0.45,
  });

  const heading = await pdfDoc.embedFont(
    StandardFonts.TimesRomanBold,
  );

  page.drawText(
    'ARTISTE™ • THE INDIAN ART HOUSE',
    {
      x: mm(19),
      y: pdfY(34, 8),
      size: 8,
      font: heading,
      color: rgb(0.60, 0.45, 0.24),
    },
  );

  return false;
}

// ============================================================
// DATE AND ARTWORK YEAR HELPERS
// ============================================================

function formatIssueDate(value) {
  const date = value ? new Date(value) : new Date();

  const valid = Number.isFinite(date.getTime())
    ? date
    : new Date();

  return cleanVariable(
    new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    })
      .format(valid)
      .toUpperCase(),
  );
}

function extractArtworkYear(item, order) {
  const explicit = cleanVariable(
    item.capture_year ||
    item.artwork_year ||
    item.year ||
    item.creation_year ||
    item.created_year,
  );

  // An artwork's creation/capture year is not its database upload date, order
  // date, or certificate issue date. Never substitute those unrelated dates.
  return explicit || 'YEAR NOT RECORDED';
}

// ============================================================
// MAIN COA PDF GENERATOR
// ============================================================

export async function buildCoaPdf(supabase, details = {}) {
  if (details.exact_artwork_test === true) {
    const item = details.item || {};
    const year = Number(item.capture_year);
    const editionCap = Number(details.edition_total || item.edition_total || item.edition_limit);
    if (!item.id || !item.artist_id || !String(item.title || details.artwork_title || '').trim()) {
      throw new Error('An exact-artwork COA test requires the selected artwork ID, linked Artist ID and artwork title.');
    }
    if (!Number.isInteger(year) || year < 1800 || year > 3000) {
      throw new Error('An exact-artwork COA test requires the actual saved artwork capture year.');
    }
    if (!Number.isInteger(editionCap) || editionCap < 1) {
      throw new Error('An exact-artwork COA test requires the selected artwork’s saved edition cap.');
    }
    if (!String(details.artist_name || '').trim() || String(details.artist_signature_owner_id || '') !== String(item.artist_id)
      || String(details.artist_name).trim() !== String(item.artist_name || '').trim()
      || String(details.artwork_title || '').trim() !== String(item.title || '').trim()) {
      throw new Error('An exact-artwork COA test requires the exact linked Artist name, artwork title and signature owner.');
    }
    const signatureBytes = Buffer.isBuffer(details.artist_signature_bytes)
      ? details.artist_signature_bytes
      : Buffer.from(details.artist_signature_bytes || []);
    if (signatureBytes.length < 8 || signatureBytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      throw new Error('The exact selected Artist signature PNG is missing or invalid. No COA was generated.');
    }
  }
  const pdfDoc = await PDFDocument.create();

  pdfDoc.registerFontkit(fontkit);

  pdfDoc.setTitle(
    `Certificate of Authenticity • ${cleanVariable(details.serial_no)}`,
  );

  pdfDoc.setAuthor(
    'Artiste™ • The Indian Art House',
  );

  pdfDoc.setSubject(
    'Fine-Art Photography Certificate of Authenticity',
  );

  pdfDoc.setCreator(
    'Artiste™ COA Generator',
  );

  const page = pdfDoc.addPage([
    PAGE_WIDTH_PT,
    PAGE_HEIGHT_PT,
  ]);

  await embedShell(
    pdfDoc,
    page,
    supabase,
  );

  // Keep the master shell unchanged; these calls deliberately draw nothing.
  drawMask(page, 71, 6);
  drawMask(page, 90, 44);
  drawMask(page, 170, 5);

  // ----------------------------------------------------------
  // LOAD FONTS
  // ----------------------------------------------------------

  const [
    montSemi,
    montBold,
    montRegular,
    cormorantBold,
    cormorantItalic,
  ] = await Promise.all([
    embedFont(
      pdfDoc,
      supabase,
      'Montserrat-SemiBold.ttf',
      StandardFonts.Helvetica,
    ),

    embedFont(
      pdfDoc,
      supabase,
      'Montserrat-Bold.ttf',
      StandardFonts.HelveticaBold,
    ),

    embedFont(
      pdfDoc,
      supabase,
      'Montserrat-Regular.ttf',
      StandardFonts.Helvetica,
    ),

    embedFont(
      pdfDoc,
      supabase,
      'CormorantGaramond-Bold.ttf',
      StandardFonts.TimesRomanBold,
    ),

    embedFont(
      pdfDoc,
      supabase,
      'CormorantGaramond-Italic.ttf',
      StandardFonts.TimesRomanItalic,
    ),
  ]);

  // ----------------------------------------------------------
  // PREPARE DYNAMIC CERTIFICATE DATA
  // ----------------------------------------------------------

  const serial = cleanVariable(
    details.serial_no ||
    details.coa_serial ||
    details.certificate_id,
  );

  const issueDate = formatIssueDate(
    details.issued_at || details.paid_at,
  );

  const collectorName = cleanVariable(
    details.layout_only === true
      ? 'LAYOUT ONLY · NO COLLECTOR'
      : details.test_only === true
        ? 'INTERNAL TEST · NO COLLECTOR ASSIGNED'
        : (details.collector_name || details.buyer_name || 'Artiste™ Collector'),
  );

  const title = cleanVariable(
    details.layout_only === true
      ? 'ARTWORK TITLE PLACEHOLDER'
      : (details.artwork_title || details.title || 'Fine-Art Photograph'),
  );

  const year = details.layout_only === true
    ? 'YEAR NOT RECORDED'
    : extractArtworkYear(details.item || details, details.order || details);

  const artistName = cleanVariable(
    details.layout_only === true ? 'ARTIST NAME PLACEHOLDER' : (details.artist_name || 'Artiste™ Artist'),
  );

  const editionNumber = cleanVariable(details.layout_only === true ? 'NOT APPLICABLE' : (details.edition_number || '1'));

  const editionCap = cleanVariable(
    details.layout_only === true ? 'NOT APPLICABLE' : (details.edition_total || details.edition_cap || '30'),
  );

  const size = cleanVariable(
    details.layout_only === true ? 'SIZE PLACEHOLDER' : (details.size || details.edition_size || details.dimensions || '12 × 18'),
  );

  const photographyMatrix = details.photography_master_gradation_matrix || details.item?.photography_master_gradation_matrix;
  const photographyMetadata = resolvePhotographyCoaMetadata(details.item || details, photographyMatrix);
  const substrate = cleanVariable(
    details.layout_only === true
      ? 'MATERIAL PLACEHOLDER — NOT A PRODUCTION SPECIFICATION'
      : (photographyMetadata.photography_substrate_key
        ? photographyMetadata.substrate_specs
        : (details.substrate || photographyMetadata.substrate_specs || details.substrate_specs || 'Hahnemühle archival fine-art substrate')),
  );

  const gradeNumber = details.layout_only === true ? 0 : Number(photographyMetadata.edition_grade || details.edition_grade || details.item?.edition_grade || 0);
  const gradeRoman = ['', 'I', 'II', 'III', 'IV', 'V'][gradeNumber] || '';
  const savedGradeLabel = cleanVariable(
    details.layout_only === true ? 'LAYOUT ONLY · NO GRADE' : (photographyMetadata.edition_grade_name || details.photography_substrate_label ||
    details.edition_grade_name || details.item?.photography_substrate_label || details.item?.edition_grade_name || ''),
  );
  const gradeDisplayName = details.layout_only === true
    ? 'LAYOUT ONLY · NO GRADE'
    : gradeNumber === 5
      ? 'Grade V · The Sovereign Baryta (Single Edition 1 of 1)'
      : gradeNumber > 0
        ? (/^Grade\s+(I|II|III|IV|V)\b/i.test(savedGradeLabel)
          ? savedGradeLabel
          : `Grade ${gradeRoman}${savedGradeLabel ? ` · ${savedGradeLabel}` : ''}`)
        : '';

  // ==========================================================
  // 1. ARCHIVE SERIAL & DATE
  // ==========================================================
  //
  // Montserrat-SemiBold.ttf
  // Size: 7 pt
  // Canva spacing: 150 = 1.05 pt tracking
  // Color: #5A5852
  // topY: 74 mm
  // MaxW: 128 mm
  //
  // ARCHIVE NO. ${serial} • ${issueDate}
  // ==========================================================

  if (details.test_only === true) {
    drawTrackedCentered(
      page,
      'TEST PREVIEW · NOT A COLLECTOR CERTIFICATE',
      montBold,
      6,
      68,
      '#8B4C39',
      90,
      128,
    );
  }

  drawTrackedCentered(
    page,
    `ARCHIVE NO. ${serial} • ${issueDate}`,
    montSemi,
    7,
    74,
    '#5A5852',
    150,
    128,
  );

  // ==========================================================
  // 2. COLLECTOR DEDICATION
  // ==========================================================
  //
  // The preceding deed sentence is baked into the master shell.
  // Draw the full private-collection line only once.
  //
  // CormorantGaramond-Italic.ttf
  // Size: 10 pt
  // Canva spacing: 0
  // Color: #4A4A45
  // topY: 89.5 mm
  // MaxW: 108 mm
  //
  // Private Collection of ${collectorName}.
  // ==========================================================

  drawTrackedCentered(
    page,
    details.layout_only === true
      ? 'LAYOUT ONLY · NO COLLECTOR'
      : details.test_only === true
        ? 'INTERNAL TEST · NO COLLECTOR ASSIGNED'
        : `Private Collection of ${collectorName}.`,
    cormorantItalic,
    10,
    89.5,
    '#4A4A45',
    0,
    108,
  );

  // ==========================================================
  // 3. ARTWORK TITLE & YEAR
  // ==========================================================
  //
  // CormorantGaramond-Bold.ttf
  // Size: 12 pt; reduce to 10 pt only if the line exceeds 112 mm.
  // Canva spacing: 100
  // Color: #231F1E
  // topY: 104 mm
  // MaxW: 112 mm
  // ==========================================================

  const artworkTitleText =
    `${title.toUpperCase()}, ${year}`;

  const artworkTitleMaxWidthPt = mm(112);

  const artworkTitleAt12Pt = trackedTextWidth(
    artworkTitleText,
    cormorantBold,
    12,
    100,
  );

  const artworkTitleSize = artworkTitleAt12Pt > artworkTitleMaxWidthPt
    ? 10
    : 12;

  drawTrackedCentered(
    page,
    artworkTitleText,
    cormorantBold,
    artworkTitleSize,
    104,
    '#231F1E',
    100,
    112,
    10,
  );

  // ==========================================================
  // 4. ARTIST & HOUSE CREDIT
  // ==========================================================
  //
  // CormorantGaramond-Italic.ttf
  // Size: 9.5 pt
  // Canva spacing: 0
  // Color: #4A4A45
  // topY: 113 mm
  // MaxW: 112 mm
  //
  // By ${artistName} • Represented by ARTISTE™
  // ==========================================================

  drawTrackedCentered(
    page,
    `By ${artistName} • Represented by ARTISTE™`,
    cormorantItalic,
    9.5,
    113,
    '#4A4A45',
    0,
    112,
  );

  // ==========================================================
  // 5. EDITION & DIMENSIONS
  // ==========================================================
  //
  // Montserrat-Bold.ttf
  // Size: 7.5 pt
  // Canva spacing: 160 = 1.2 pt tracking
  // Color: #C69249
  // topY: 122 mm
  // MaxW: 116 mm
  // ==========================================================

  const editionLine = details.layout_only === true
    ? 'LAYOUT ONLY · NO EDITION RESERVED · SIZE PLACEHOLDER'
    : details.test_only === true
      ? `TEST ONLY · EDITION CAP ${editionCap} · NO EDITION RESERVED · ${size} INCHES`
      : `LIMITED EDITION ${editionNumber} OF ${editionCap} • ${size} INCHES`;

  drawTrackedCentered(
    page,
    editionLine,
    montBold,
    details.test_only === true ? 6.8 : 7.5,
    122,
    details.test_only === true ? '#8B4C39' : '#C69249',
    details.test_only === true ? 75 : 160,
    116,
  );

  if (gradeDisplayName) {
    drawTrackedCentered(
      page,
      gradeDisplayName,
      montRegular,
      5.8,
      126,
      '#8A6B45',
      20,
      116,
    );
  }

  // ==========================================================
  // 6. ARCHIVAL SUBSTRATE SPECIFICATION
  // ==========================================================
  //
  // Montserrat-Regular.ttf
  // Size: 7 pt
  // Canva spacing: 40 = 0.28 pt tracking
  // Color: #5A5852
  // topY: 130 mm
  // MaxW: 116 mm
  // ==========================================================

  drawTrackedCentered(
    page,
    substrate,
    montRegular,
    7,
    130,
    '#5A5852',
    40,
    116,
  );

  const presentationKey = cleanVariable(
    details.photography_presentation_format || details.item?.photography_presentation_format || '',
  );
  const presentationLabels = {
    only_print: 'Only Print',
    print_1_frame: 'Print + 1-inch Frame',
    margin_2_frame: '2-inch Margin + 1-inch Frame',
    gallery_wrap: 'Gallery Wrap',
    floating_frame: 'Gallery Wrap',
    gallery_wrap_floating_frame: 'Gallery Wrap + Floating Frame',
  };
  const presentationLabel = presentationLabels[presentationKey] || cleanVariable(details.presentation_format || '');
  const frameFinishName = cleanVariable(details.frame_finish_name || details.item?.frame_finish_name || '');
  const frameFinishColor = cleanVariable(details.frame_finish_color || details.item?.frame_finish_color || '');
  const frameFinish = [frameFinishName, frameFinishColor].filter(Boolean).join(' · ');
  const presentationLine = [presentationLabel, frameFinish ? `Frame finish: ${frameFinish}` : ''].filter(Boolean).join(' · ');
  if (presentationLine) {
    drawTrackedCentered(
      page,
      presentationLine,
      montRegular,
      6.2,
      136,
      '#5A5852',
      12,
      116,
    );
  }

  // ==========================================================
  // 7. ARTIST SIGNATURE PNG
  // ==========================================================
  //
  // Storage: signatures/artist_${id}_sign.png
  // X: 20 mm (centered at X=37 mm)
  // topY: 156 mm (bottom edge aligns with Y=168 mm signature rule)
  // Width: 34 mm
  // Height: 12 mm
  //
  // Preserve the source image aspect ratio.
  // ==========================================================

  const signaturePath = normalizeStoragePath(
    details.signature_storage_path || (
      details.artist_id
        ? `signatures/artist_${details.artist_id}_sign.png`
        : ''
    ),
  );

  let signature = null;
  if (details.layout_only === true) {
    signature = null;
  } else if (details.artist_signature_bytes) {
    const suppliedBytes = Buffer.isBuffer(details.artist_signature_bytes)
      ? details.artist_signature_bytes
      : Buffer.from(details.artist_signature_bytes);
    if (details.artist_signature_owner_id && String(details.artist_signature_owner_id) !== String(details.artist_id || '')) {
      throw new Error('COA signature owner does not match the selected Artist ID.');
    }
    if (suppliedBytes.length < 8 || suppliedBytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      throw new Error('The selected Artist signature is not a valid PNG.');
    }
    signature = { bytes: suppliedBytes, path: signaturePath };
  } else if (signaturePath) {
    try {
      signature = await downloadStorageAsset(supabase, [signaturePath]);
    } catch (error) {
      if (details.require_artist_signature === true) {
        throw new Error(`The saved signature for the selected Artist could not be loaded: ${error?.message || error}`);
      }
      console.warn('Saved Artist signature could not be loaded; using the built-in signature fallback:', error?.message || error);
    }
  }

  if (details.require_artist_signature === true && !signature?.bytes?.length) {
    throw new Error('The selected Artist signature is required for this COA and could not be loaded. No substitute signature will be used.');
  }

  let signatureEmbedded = false;
  if (signature?.bytes?.length) {
    try {
      const image = await pdfDoc.embedPng(signature.bytes);
      const boxX = mm(20);
      const boxTopY = mm(156);
      const boxW = mm(34);
      const boxH = mm(12);
      const boxY = PAGE_HEIGHT_PT - boxTopY - boxH;
      const scale = Math.min(boxW / image.width, boxH / image.height);
      const width = image.width * scale;
      const height = image.height * scale;

      page.drawImage(image, {
        x: boxX + (boxW - width) / 2,
        y: boxY + (boxH - height) / 2,
        width,
        height,
      });
      signatureEmbedded = true;
    } catch (error) {
      if (details.require_artist_signature === true) {
        throw new Error(`The selected Artist signature PNG could not be embedded in the COA: ${error?.message || error}`);
      }
      console.warn('Saved Artist signature could not be embedded; using the built-in signature fallback:', error?.message || error);
    }
  }

  if (!signatureEmbedded && details.require_artist_signature === true) {
    throw new Error('The selected Artist signature was not embedded. The COA was stopped to prevent a wrong signature.');
  }

  if (!signatureEmbedded && details.layout_only === true) {
    const placeholder = 'SIGNATURE OMITTED · LAYOUT ONLY';
    const placeholderWidth = montRegular.widthOfTextAtSize(placeholder, 5.2);
    page.drawText(placeholder, { x: mm(37) - placeholderWidth / 2, y: pdfY(160, 5.2), size: 5.2, font: montRegular, color: rgb(0.48, 0.42, 0.34) });
  } else if (!signatureEmbedded) {
    // A restrained vector signature keeps a generic non-production COA
    // preview legible when no signature was supplied. Exact artwork tests and
    // paid certificates are strict and never reach this fallback.
    const fallbackSignature = cleanVariable(artistName || details.artist_name || 'Artiste Artist').slice(0, 44);
    const signatureBoxWidth = mm(34);
    const preferredSize = 17;
    const naturalWidth = cormorantItalic.widthOfTextAtSize(fallbackSignature, preferredSize) || 1;
    const signatureFontSize = Math.max(8, Math.min(preferredSize, signatureBoxWidth / naturalWidth * preferredSize));
    const signatureWidth = cormorantItalic.widthOfTextAtSize(fallbackSignature, signatureFontSize);
    page.drawText(fallbackSignature, {
      x: mm(37) - signatureWidth / 2,
      y: pdfY(160, signatureFontSize),
      size: signatureFontSize,
      font: cormorantItalic,
      color: rgb(0x2F / 255, 0x42 / 255, 0x39 / 255),
    });
  }

  // ==========================================================
  // 8. ARTIST NAME
  // ==========================================================
  //
  // Montserrat-Bold.ttf
  // Size: 7.5 pt
  // Canva spacing: 0
  // Color: #231F1E
  //
  // Left block: X=20 mm, Width=34 mm
  // Center X: 37 mm
  // topY: 171 mm
  //
  // ==========================================================

  drawTrackedAtCenterX(
    page,
    artistName,
    montBold,
    7.5,
    171,
    '#231F1E',
    0,
    34,
    37,
  );

  // ==========================================================
  // 9. CENTER GOLD-FOIL SEAL ZONE
  // ==========================================================
  //
  // X: 54–94 mm
  // Width: 40 mm
  // Center X: 74 mm
  //
  // Absolutely no drawing in this area.
  // Reserved for the physical 30 mm metallic gold-foil sticker.
  // ==========================================================

  return Buffer.from(
    await pdfDoc.save(),
  );
}

// ============================================================
// GENERATE, STORE & REGISTER ORDER COA
// ============================================================

export async function generateAndStoreOrderCoa(
  supabase,
  order,
  item,
  masterGradationMatrix,
) {
  const serial = cleanVariable(
    item?.coa_serial || item?.certificate_id,
  );

  if (!serial) {
    throw new Error(
      'The confirmed photography order has no reserved COA serial number.',
    );
  }

  // Always rebuild the print master from the confirmed order snapshot and current
  // verified Artist signature before dispatch. Keep the same reserved serial/path.

  // ----------------------------------------------------------
  // FETCH ARTIST DETAILS
  // ----------------------------------------------------------

  let artist = null;

  if (item.print_lab_managed && !item.artist_id) {
    throw new Error('COA cannot be issued: this photography order is missing its saved Artist ID.');
  }

  if (item.artist_id) {
    const {
      data,
      error,
    } = await supabase
      .from('artists')
      .select('id,artist_name,signature_storage_path')
      .eq('id', item.artist_id)
      .maybeSingle();

    if (error) throw error;

    artist = data || null;
  }

  // ----------------------------------------------------------
  // PREPARE CERTIFICATE DETAILS
  // ----------------------------------------------------------

  const collectorName = String(order.customer_name || order.buyer_name || '').trim();
  if (item.print_lab_managed && !artist) {
    throw new Error('COA cannot be issued: the exact Artist linked to this artwork could not be found.');
  }
  const artistName = String(artist?.artist_name || item.artist_name || '').trim();
  const captureYear = Number(item.capture_year);
  if (item.print_lab_managed && (!Number.isInteger(captureYear) || captureYear < 1800 || captureYear > 3000)) {
    throw new Error(`COA cannot be issued for “${item.title || item.id}”: the exact photograph has no valid saved capture year. Update the Artist artwork record and retry; no upload date or current year will be substituted.`);
  }
  const editionNumber = Number(item.edition_number || 0);
  const editionTotal = Number(item.edition_total || item.edition_limit || 0);
  const signaturePath = String(artist?.signature_storage_path || (item.artist_id ? `signatures/artist_${item.artist_id}_sign.png` : '')).trim();
  if (!collectorName) throw new Error('COA cannot be issued: collector name is missing from the confirmed order.');
  if (!artistName) throw new Error('COA cannot be issued: artist name is missing from the artwork record.');
  if (!Number.isInteger(editionNumber) || editionNumber < 1 || !Number.isInteger(editionTotal) || editionTotal < 1 || editionNumber > editionTotal) throw new Error('COA cannot be issued: the allocated edition number is missing or exceeds the declared edition limit.');

  const photographyMetadata = resolvePhotographyCoaMetadata(item, masterGradationMatrix);
  const serialGradeMatch = serial.match(/-G([1-5])-/i);
  if (serialGradeMatch && photographyMetadata.edition_grade && Number(serialGradeMatch[1]) !== Number(photographyMetadata.edition_grade)) {
    throw new Error(`COA serial ${serial} conflicts with the canonical ${photographyMetadata.edition_grade_name} substrate. The order requires Host review; no mismatched certificate was generated.`);
  }
  const canonicalItem = { ...item, ...photographyMetadata, artist_name: artistName };
  const detail = {
    serial_no: serial,

    issued_at:
      order.paid_at ||
      new Date().toISOString(),

    paid_at: order.paid_at,

    collector_name: collectorName,

    collector_email:
      order.customer_email ||
      order.buyer_email ||
      '',

    artwork_title:
      item.title ||
      item.painting_title ||
      'Fine-Art Photograph',

    artist_name: artistName,

    artist_id:
      item.artist_id || null,

    signature_storage_path: signaturePath,
    require_artist_signature: Boolean(signaturePath),
    artist_signature_owner_id: item.artist_id || null,

    edition_number: editionNumber,

    edition_total: editionTotal,

    edition_grade: photographyMetadata.edition_grade || item.edition_grade || null,
    edition_grade_name: Number(photographyMetadata.edition_grade) === 5 ? 'The Sovereign Baryta (Single Edition 1 of 1)' : (photographyMetadata.edition_grade_name || item.edition_grade_name || ''),
    photography_substrate_label: photographyMetadata.photography_substrate_label || '',
    photography_material_label: photographyMetadata.photography_material_label || '',
    photography_presentation_format: item.photography_presentation_format || '',
    frame_finish_name: item.frame_finish_name || '',
    frame_finish_color: item.frame_finish_color || '',

    size:
      item.edition_size ||
      item.dimensions ||
      '',

    substrate:
      photographyMetadata.substrate_specs ||
      item.substrate_specs ||
      item.medium ||
      'Hahnemühle archival fine-art substrate',

    item: canonicalItem,
    photography_master_gradation_matrix: masterGradationMatrix,
    order,
  };

  // ----------------------------------------------------------
  // GENERATE PDF
  // ----------------------------------------------------------

  const bytes = await buildCoaPdf(
    supabase,
    detail,
  );

  // ----------------------------------------------------------
  // UPLOAD PDF TO SUPABASE STORAGE
  // ----------------------------------------------------------

  const storagePath =
    `issued-coas/COA-${safePathPart(serial)}.pdf`;

  const {
    error: uploadError,
  } = await supabase.storage
    .from(COA_STORAGE_BUCKET)
    .upload(
      storagePath,
      bytes,
      {
        contentType: 'application/pdf',
        cacheControl: '31536000',
        upsert: true,
      },
    );

  if (uploadError) throw uploadError;

  // ----------------------------------------------------------
  // SAVE CERTIFICATE RECORD
  // ----------------------------------------------------------

  const {
    data: certificate,
    error: saveError,
  } = await supabase
    .from('certificates')
    .upsert({
      order_id: order.id,

      order_item_id: item.id,

      artist_id: item.artist_id || null,

      serial_no: serial,

      storage_path: storagePath,

      collector_name:
        detail.collector_name,

      collector_email:
        detail.collector_email,

      artwork_title:
        detail.artwork_title,

      artist_name:
        detail.artist_name,

      edition_number:
        Number(item.edition_number || 1),

      edition_total:
        Number(
          item.edition_total ||
          item.edition_limit ||
          30,
        ),

      substrate:
        detail.substrate,

      issued_at:
        detail.issued_at,
    }, {
      onConflict: 'order_id,order_item_id',
    })
    .select('*')
    .single();

  if (saveError) throw saveError;

  // The private Storage object path is stored on the order for the Host vault.
  // Signed download URLs are minted only by the authenticated owner API.
  const { error: orderCoaError } = await supabase.from('orders')
    .update({ coa_pdf_url: storagePath })
    .eq('id', order.id);
  if (orderCoaError) throw orderCoaError;

  return { certificate, bytes };
}
