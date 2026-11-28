import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

export const COA_STORAGE_BUCKET = 'coa-assets';
const MM_TO_PT = 2.83465;
const PAGE_WIDTH_PT = 148 * MM_TO_PT;
const PAGE_HEIGHT_PT = 210 * MM_TO_PT;
const PAPER = rgb(0xFA / 255, 0xF7 / 255, 0xF0 / 255);

// Pin to the last Google Fonts revision that still published these Cormorant
// Garamond faces as static TTF files.
const GOOGLE_FONTS_STATIC_BASE_URL =
  'https://raw.githubusercontent.com/google/fonts/c06520efccd2c99d970b536d4f62cb4d95b4e6b2/ofl/cormorantgaramond';

const CINZEL_VARIABLE_FONT_URL =
  'https://raw.githubusercontent.com/google/fonts/main/ofl/cinzel/Cinzel%5Bwght%5D.ttf';

const CORMORANT_STATIC_FONT_FILES = new Set([
  'CormorantGaramond-Bold.ttf',
  'CormorantGaramond-Italic.ttf',
]);

// Cache downloaded font bytes across COA generations.
const staticFontCache = new Map();

const cleanVariable = (value) => String(value ?? '')
  .replace(/[\[\]]/g, '')
  .replace(/_{2,}/g, ' ')
  .replace(/[\r\n\t]+/g, ' ')
  .replace(/\s{2,}/g, ' ')
  .trim();

const safePathPart = (value) => cleanVariable(value)
  .replace(/[^a-zA-Z0-9._-]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 120) || 'certificate';

const pdfY = (yMm) => (210 - Number(yMm)) * MM_TO_PT;
const mm = (value) => Number(value) * MM_TO_PT;


// ============================================================
// ASSET DOWNLOAD HELPERS
// ============================================================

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
        error?.message || error
      );
    }
  }

  return null;
}


async function downloadGoogleStaticFont(fileName) {
  const url =
    `${GOOGLE_FONTS_STATIC_BASE_URL}/${encodeURIComponent(fileName)}`;

  if (!staticFontCache.has(fileName)) {
    const downloadPromise = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        12000
      );

      try {
        const response = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'application/octet-stream',
          },
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(
            `Google Fonts returned HTTP ${response.status} for ${fileName}.`
          );
        }

        const bytes = Buffer.from(await response.arrayBuffer());

        if (bytes.length < 10000) {
          throw new Error(
            `Google Fonts returned an invalid or incomplete TTF for ${fileName}.`
          );
        }

        return bytes;
      } finally {
        clearTimeout(timeout);
      }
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


async function downloadCinzelVariableFont() {
  const cacheKey = 'google-fonts:Cinzel-variable';

  if (!staticFontCache.has(cacheKey)) {
    const downloadPromise = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        12000
      );

      try {
        const response = await fetch(CINZEL_VARIABLE_FONT_URL, {
          method: 'GET',
          headers: {
            Accept: 'application/octet-stream',
          },
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(
            `Google Fonts returned HTTP ${response.status} for Cinzel variable font.`
          );
        }

        const bytes = Buffer.from(await response.arrayBuffer());

        if (bytes.length < 10000) {
          throw new Error(
            'Google Fonts returned an invalid or incomplete Cinzel TTF.'
          );
        }

        return bytes;
      } finally {
        clearTimeout(timeout);
      }
    })();

    staticFontCache.set(cacheKey, downloadPromise);
  }

  try {
    return await staticFontCache.get(cacheKey);
  } catch (error) {
    staticFontCache.delete(cacheKey);
    throw error;
  }
}


// ============================================================
// FONT EMBEDDING
// ============================================================

async function embedCinzelBoldFont(pdfDoc, supabase) {
  // First preference: static Cinzel-Bold.ttf from Supabase.
  const storedFont = await downloadStorageAsset(
    supabase,
    [
      'fonts/Cinzel-Bold.ttf',
      'Cinzel-Bold.ttf',
    ]
  );

  if (storedFont?.bytes?.length) {
    try {
      return await pdfDoc.embedFont(
        storedFont.bytes,
        { subset: true }
      );
    } catch (error) {
      console.warn(
        'Stored Cinzel-Bold.ttf could not be embedded; trying Google Fonts:',
        error?.message || error
      );
    }
  }

  // Second preference: Google Fonts variable Cinzel TTF.
  try {
    const bytes = await downloadCinzelVariableFont();

    return await pdfDoc.embedFont(
      bytes,
      { subset: true }
    );
  } catch (error) {
    console.warn(
      'Google Fonts Cinzel could not be loaded; using the configured font fallbacks:',
      error?.message || error
    );

    return null;
  }
}


async function embedFont(pdfDoc, supabase, fileName, fallbackFont) {
  // Cormorant Garamond uses Google's static TTF files.
  if (CORMORANT_STATIC_FONT_FILES.has(fileName)) {
    try {
      const staticFontBytes =
        await downloadGoogleStaticFont(fileName);

      return await pdfDoc.embedFont(
        staticFontBytes,
        { subset: true }
      );
    } catch (error) {
      console.warn(
        `Static Google Cormorant font ${fileName} is unavailable; trying the stored font:`,
        error?.message || error
      );
    }
  }

  // Montserrat and stored font fallbacks come from Supabase.
  const asset = await downloadStorageAsset(
    supabase,
    [
      `fonts/${fileName}`,
      fileName,
    ]
  );

  if (asset?.bytes?.length) {
    try {
      return await pdfDoc.embedFont(
        asset.bytes,
        { subset: true }
      );
    } catch (error) {
      console.warn(
        `COA font ${fileName} could not be embedded; using PDF fallback:`,
        error?.message || error
      );
    }
  }

  return pdfDoc.embedFont(fallbackFont);
}


// ============================================================
// TYPOGRAPHY HELPERS
// ============================================================

function fitFontSize(
  text,
  font,
  requestedSize,
  maxWidthPt,
  minimumSize = requestedSize
) {
  let size = requestedSize;

  while (
    size > minimumSize &&
    font.widthOfTextAtSize(text, size) > maxWidthPt
  ) {
    size = Math.max(
      minimumSize,
      size - 0.25
    );
  }

  if (font.widthOfTextAtSize(text, size) > maxWidthPt) {
    size = Math.max(
      4.5,
      size * maxWidthPt /
        Math.max(1, font.widthOfTextAtSize(text, size))
    );
  }

  return size;
}


function colorFromHex(colorHex) {
  const hex = String(colorHex || '').replace('#', '');

  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    throw new Error(`Invalid COA color: ${colorHex}`);
  }

  return rgb(
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255
  );
}


// Measure complete line width INCLUDING character tracking.
function trackedTextWidth(
  characters,
  font,
  size,
  trackingPt
) {
  const glyphWidth = characters.reduce(
    (total, character) => (
      total + font.widthOfTextAtSize(character, size)
    ),
    0
  );

  return (
    glyphWidth +
    Math.max(0, characters.length - 1) * trackingPt
  );
}


/**
 * drawTrackedCentered()
 *
 * Draws individual characters to reproduce Canva-style
 * character tracking, since pdf-lib drawText() does not
 * support native letter-spacing.
 *
 * Parameters:
 * page         PDF page
 * text         Text to draw
 * font         Embedded font
 * size         Font size in points
 * yMm          Baseline position in millimetres
 * colorHex     Hexadecimal text color
 * trackingPt   Additional spacing between characters in points
 * maxWidthMm   Maximum complete line width in millimetres
 *
 * The complete line, including tracking, is centered.
 */
function drawTrackedCentered(
  page,
  text,
  font,
  size,
  yMm,
  colorHex,
  trackingPt,
  maxWidthMm
) {
  // Preserve intentional spaces while removing unsafe line breaks.
  const safeText = String(text ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();

  if (!safeText) return;

  const characters = Array.from(safeText);

  const tracking = Number.isFinite(Number(trackingPt))
    ? Number(trackingPt)
    : 0;

  const maxWidthPt = mm(maxWidthMm);

  let finalSize = size;

  let width = trackedTextWidth(
    characters,
    font,
    finalSize,
    tracking
  );

  // Fit the complete tracked line inside MaxW when necessary.
  if (maxWidthPt > 0 && width > maxWidthPt) {
    const trackedGapWidth =
      Math.max(0, characters.length - 1) * tracking;

    const availableGlyphWidth = Math.max(
      0,
      maxWidthPt - trackedGapWidth
    );

    const glyphWidth = characters.reduce(
      (total, character) => (
        total + font.widthOfTextAtSize(character, finalSize)
      ),
      0
    );

    if (glyphWidth > 0 && availableGlyphWidth > 0) {
      // Font glyph widths scale linearly with point size.
      // Character tracking remains fixed in points.
      finalSize = Math.max(
        4.5,
        Math.min(
          size,
          size * availableGlyphWidth / glyphWidth
        )
      );

      width = trackedTextWidth(
        characters,
        font,
        finalSize,
        tracking
      );
    }
  }

  // Calculate the exact starting point for centered alignment.
  let cursorX = (PAGE_WIDTH_PT - width) / 2;

  const baselineY = pdfY(yMm);
  const color = colorFromHex(colorHex);

  characters.forEach((character, index) => {
    const characterWidth = font.widthOfTextAtSize(
      character,
      finalSize
    );

    // Spaces advance the cursor but do not need a visible draw call.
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

    // Apply tracking between characters, never after the last one.
    if (index < characters.length - 1) {
      cursorX += tracking;
    }
  });
}


// ============================================================
// MIXED-STYLE CENTERED TEXT HELPER
// ============================================================

/**
 * Draw two differently styled text runs as one combined,
 * precisely centered line on the same baseline.
 *
 * Used for:
 * "by {artistName} · Represented by " (Cormorant Italic)
 * "ARTISTE ™" (Cinzel Bold / Montserrat Bold)
 */
function drawMixedCentered(
  page,
  firstText,
  firstFont,
  firstSize,
  firstColorHex,
  secondText,
  secondFont,
  secondSize,
  secondColorHex,
  yMm
) {
  // Do not trim firstText: its ending space is intentional.
  const first = String(firstText ?? '')
    .replace(/[\r\n\t]+/g, ' ');

  const second = String(secondText ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();

  if (!first && !second) return;

  const firstWidth = first
    ? firstFont.widthOfTextAtSize(first, firstSize)
    : 0;

  const secondWidth = second
    ? secondFont.widthOfTextAtSize(second, secondSize)
    : 0;

  // Measure both runs before drawing either one.
  const totalWidth = firstWidth + secondWidth;

  const startX = (PAGE_WIDTH_PT - totalWidth) / 2;

  const baselineY = pdfY(yMm);

  // First run: Cormorant Garamond Italic.
  if (first) {
    page.drawText(first, {
      x: startX,
      y: baselineY,
      size: firstSize,
      font: firstFont,
      color: colorFromHex(firstColorHex),
    });
  }

  // Second run: Cinzel Bold / Montserrat Bold.
  if (second) {
    page.drawText(second, {
      x: startX + firstWidth,
      y: baselineY,
      size: secondSize,
      font: secondFont,
      color: colorFromHex(secondColorHex),
    });
  }
}


// ============================================================
// MASK — INTENTIONALLY EMPTY
// ============================================================

function drawMask(page, yMm, heightMm) {
  // Intentionally empty.
  // Do not paint over the master certificate shell.
  // Do not draw anything inside the center seal zone.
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
    ]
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
        error.message
      );
    }
  }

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

  const heading = pdfDoc.embedFont(
    StandardFonts.TimesRomanBold
  );

  page.drawText(
    'ARTISTE  ·  THE INDIAN ART HOUSE',
    {
      x: mm(19),
      y: pdfY(34),
      size: 8,
      font: await heading,
      color: rgb(0.60, 0.45, 0.24),
    }
  );

  return false;
}


// ============================================================
// DATE AND ARTWORK YEAR HELPERS
// ============================================================

function formatIssueMonthYear(value) {
  const date = value
    ? new Date(value)
    : new Date();

  const valid = Number.isFinite(date.getTime())
    ? date
    : new Date();

  return new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
    .format(valid)
    .toUpperCase();
}


function extractArtworkYear(item, order) {
  const explicit = cleanVariable(
    item.artwork_year ||
    item.year ||
    item.creation_year ||
    item.created_year
  );

  if (explicit) return explicit;

  const date =
    item.created_at ||
    order.paid_at ||
    order.created_at;

  return (
    date &&
    Number.isFinite(new Date(date).getTime())
  )
    ? String(new Date(date).getFullYear())
    : '';
}


// ============================================================
// MAIN COA PDF GENERATOR
// ============================================================

export async function buildCoaPdf(
  supabase,
  details = {}
) {
  const pdfDoc = await PDFDocument.create();

  pdfDoc.registerFontkit(fontkit);

  pdfDoc.setTitle(
    `Certificate of Authenticity · ${cleanVariable(details.serial_no)}`
  );

  pdfDoc.setAuthor(
    'Artiste · The Indian Art House'
  );

  pdfDoc.setSubject(
    'Fine-Art Photography Certificate of Authenticity'
  );

  pdfDoc.setCreator(
    'Artiste COA Generator'
  );

  const page = pdfDoc.addPage([
    PAGE_WIDTH_PT,
    PAGE_HEIGHT_PT,
  ]);

  await embedShell(
    pdfDoc,
    page,
    supabase
  );


  // ----------------------------------------------------------
  // PRESERVE THE ORIGINAL MASTER SHELL
  // ----------------------------------------------------------

  drawMask(page, 71, 6);
  drawMask(page, 90, 44);
  drawMask(page, 170, 5);


  // ----------------------------------------------------------
  // LOAD ALL REQUIRED FONTS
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
      StandardFonts.Helvetica
    ),

    embedFont(
      pdfDoc,
      supabase,
      'Montserrat-Bold.ttf',
      StandardFonts.HelveticaBold
    ),

    embedFont(
      pdfDoc,
      supabase,
      'Montserrat-Regular.ttf',
      StandardFonts.Helvetica
    ),

    embedFont(
      pdfDoc,
      supabase,
      'CormorantGaramond-Bold.ttf',
      StandardFonts.TimesRomanBold
    ),

    embedFont(
      pdfDoc,
      supabase,
      'CormorantGaramond-Italic.ttf',
      StandardFonts.TimesRomanItalic
    ),
  ]);

  // Cinzel preference:
  // 1. Supabase fonts/Cinzel-Bold.ttf
  // 2. Google Fonts Cinzel variable TTF
  // 3. Cormorant Garamond Bold for the artwork title
  // 4. Montserrat Bold for the ARTISTE wordmark
  const cinzelBold = await embedCinzelBoldFont(
    pdfDoc,
    supabase
  );

  const artworkTitleFont =
    cinzelBold || cormorantBold;

  const houseWordmarkFont =
    cinzelBold || montBold;


  // ----------------------------------------------------------
  // PREPARE CERTIFICATE DATA
  // ----------------------------------------------------------

  const serial = cleanVariable(
    details.serial_no ||
    details.coa_serial ||
    details.certificate_id
  );

  const monthYear = formatIssueMonthYear(
    details.issued_at ||
    details.paid_at
  );

  const collectorName = cleanVariable(
    details.collector_name ||
    details.buyer_name ||
    'Artiste Collector'
  );

  const title = cleanVariable(
    details.artwork_title ||
    details.title ||
    'Fine-Art Photograph'
  );

  const year = extractArtworkYear(
    details.item || details,
    details.order || details
  );

  const artistName = cleanVariable(
    details.artist_name ||
    'Artiste Artist'
  );

  const editionNumber = cleanVariable(
    details.edition_number || '1'
  );

  const editionCap = cleanVariable(
    details.edition_total ||
    details.edition_cap ||
    '30'
  );

  const size = cleanVariable(
    details.size ||
    details.edition_size ||
    details.dimensions ||
    '12 × 18'
  );

  const substrate = cleanVariable(
    details.substrate ||
    details.substrate_specs ||
    'Hahnemühle archival fine-art substrate'
  );


  // ==========================================================
  // 1. ARCHIVE SERIAL & DATE
  // ==========================================================
  //
  // Y:            74 mm
  // Font:         Montserrat SemiBold
  // Size:         6.8 pt
  // Color:        #B89347
  // Tracking:     0.85 pt
  //
  // Exact format:
  // ARCHIVE NO. {serial}  ·  {MONTH YEAR}
  // ==========================================================

  drawTrackedCentered(
    page,
    `ARCHIVE NO. ${serial}  ·  ${monthYear}`,
    montSemi,
    6.8,
    74,
    '#B89347',
    0.85,
    128
  );


  // ==========================================================
  // 2. COLLECTOR NAME
  // ==========================================================
  //
  // IMPORTANT:
  // master_coa_shell.png already contains:
  // "Private Collection of"
  //
  // Do NOT draw that text again.
  //
  // Y:            95.5 mm
  // Font:         Cormorant Garamond Italic
  // Size:         10.5 pt
  // Color:        #5A544E
  // Tracking:     0 pt
  // Maximum:      100 mm
  // ==========================================================

  drawTrackedCentered(
    page,
    collectorName,
    cormorantItalic,
    10.5,
    95.5,
    '#5A544E',
    0,
    100
  );


  // ==========================================================
  // 3. ARTWORK TITLE & YEAR
  // ==========================================================
  //
  // Y:            105 mm
  // Font:         Cinzel Bold
  // Fallback:     Cormorant Garamond Bold
  // Size:         11 pt
  // Color:        #231F1E
  // Tracking:     0.9 pt
  // Maximum:      108 mm
  //
  // Format:
  // {TITLE IN UPPERCASE}, {YEAR}
  // ==========================================================

  drawTrackedCentered(
    page,
    year
      ? `${title.toUpperCase()}, ${year}`
      : title.toUpperCase(),
    artworkTitleFont,
    11,
    105,
    '#231F1E',
    0.9,
    108
  );


  // ==========================================================
  // 4. MIXED-STYLE ARTIST & HOUSE CREDIT
  // ==========================================================
  //
  // One combined, precisely centered line.
  //
  // First portion:
  // "by {artistName} · Represented by "
  // Cormorant Garamond Italic
  // 9.5 pt
  // #5A544E
  //
  // Second portion:
  // "ARTISTE ™"
  // Cinzel Bold / Montserrat Bold
  // 8 pt
  // #231F1E
  //
  // Shared baseline: 112.5 mm
  // ==========================================================

  drawMixedCentered(
    page,
    `by ${artistName} · Represented by `,
    cormorantItalic,
    9.5,
    '#5A544E',
    'ARTISTE ™',
    houseWordmarkFont,
    8,
    '#231F1E',
    112.5
  );


  // ==========================================================
  // 5. LIMITED EDITION & DIMENSIONS
  // ==========================================================
  //
  // Y:            122 mm
  // Font:         Montserrat SemiBold
  // Size:         7 pt
  // Color:        #B89347
  // Tracking:     0.85 pt
  // Maximum:      112 mm
  //
  // Format:
  // LIMITED EDITION {editionNumber} OF {editionCap}
  // · {size} INCHES
  // ==========================================================

  drawTrackedCentered(
    page,
    `LIMITED EDITION ${editionNumber} OF ${editionCap}  ·  ${size} INCHES`,
    montSemi,
    7,
    122,
    '#B89347',
    0.85,
    112
  );


  // ==========================================================
  // 6. ARCHIVAL SUBSTRATE SPECIFICATION
  // ==========================================================
  //
  // Y:            128.5 mm
  // Font:         Montserrat SemiBold
  // Size:         6.8 pt
  // Color:        #4A4A45
  // Tracking:     0.15 pt
  // Maximum:      112 mm
  // ==========================================================

  drawTrackedCentered(
    page,
    substrate,
    montSemi,
    6.8,
    128.5,
    '#4A4A45',
    0.15,
    112
  );


  // ==========================================================
  // 7. ARTIST SIGNATURE PNG
  // ==========================================================
  //
  // Original signature box preserved:
  //
  // X:       20 mm
  // Y:       155 mm
  // Width:   38 mm
  // Height:  14 mm
  //
  // Signature image remains proportionally scaled
  // and centered inside its original box.
  // ==========================================================

  const signaturePath = cleanVariable(
    details.signature_storage_path || ''
  );

  const signature = signaturePath
    ? await downloadStorageAsset(
        supabase,
        [signaturePath]
      )
    : null;

  if (signature?.bytes?.length) {
    try {
      const image = await pdfDoc.embedPng(
        signature.bytes
      );

      const boxX = mm(20);

      const boxY =
        PAGE_HEIGHT_PT - mm(155 + 14);

      const boxW = mm(38);
      const boxH = mm(14);

      const scale = Math.min(
        boxW / image.width,
        boxH / image.height
      );

      const width = image.width * scale;
      const height = image.height * scale;

      page.drawImage(image, {
        x: boxX + (boxW - width) / 2,
        y: boxY + (boxH - height) / 2,
        width,
        height,
      });

    } catch (error) {
      console.warn(
        'Artist COA signature PNG could not be embedded:',
        error.message
      );
    }
  }


  // ==========================================================
  // 8. ARTIST NAME BELOW SIGNATURE
  // ==========================================================
  //
  // Center X:     39 mm
  // Maximum:      38 mm
  // Y:            173.5 mm
  // Font:         Montserrat Bold
  // Size:         7.5 pt
  // Color:        #231F1E
  //
  // Baseline aligned with:
  // "Co-Founders, ARTISTE ™" on the right.
  // ==========================================================

  const nameSize = fitFontSize(
    artistName,
    montBold,
    7.5,
    mm(38),
    6
  );

  const nameWidth = montBold.widthOfTextAtSize(
    artistName,
    nameSize
  );

  page.drawText(artistName, {
    x: mm(39) - nameWidth / 2,
    y: pdfY(173.5),
    size: nameSize,
    font: montBold,
    color: rgb(
      0x23 / 255,
      0x1F / 255,
      0x1E / 255
    ),
  });


  // ==========================================================
  // 9. CENTER GOLD-FOIL SEAL ZONE
  // ==========================================================
  //
  // X: 54–94 mm
  //
  // Keep the central seal area free from additional
  // text, drawing, masks, and decorative elements.
  //
  // drawMask() remains intentionally empty.
  // ==========================================================

  return Buffer.from(
    await pdfDoc.save()
  );
}


// ============================================================
// GENERATE, STORE & REGISTER ORDER COA
// ============================================================

export async function generateAndStoreOrderCoa(
  supabase,
  order,
  item
) {
  const serial = cleanVariable(
    item?.coa_serial ||
    item?.certificate_id
  );

  if (!serial) {
    throw new Error(
      'The confirmed photography order has no reserved COA serial number.'
    );
  }


  // ----------------------------------------------------------
  // CHECK FOR AN EXISTING CERTIFICATE
  // ----------------------------------------------------------

  const {
    data: existing,
    error: existingError,
  } = await supabase
    .from('certificates')
    .select('*')
    .eq('order_id', order.id)
    .eq('order_item_id', item.id)
    .maybeSingle();

  if (existingError) {
    throw existingError;
  }

  // Return the already-generated PDF when it exists.
  if (existing?.storage_path) {
    const {
      data: existingPdf,
      error: downloadError,
    } = await supabase.storage
      .from(COA_STORAGE_BUCKET)
      .download(existing.storage_path);

    if (!downloadError && existingPdf) {
      return {
        certificate: existing,
        bytes: Buffer.from(
          await existingPdf.arrayBuffer()
        ),
      };
    }
  }


  // ----------------------------------------------------------
  // FETCH ARTIST DETAILS
  // ----------------------------------------------------------

  let artist = null;

  if (item.artist_id) {
    const {
      data,
      error,
    } = await supabase
      .from('artists')
      .select(
        'id,artist_name,signature_storage_path'
      )
      .eq('id', item.artist_id)
      .maybeSingle();

    if (error) {
      throw error;
    }

    artist = data || null;
  }


  // ----------------------------------------------------------
  // PREPARE CERTIFICATE DETAILS
  // ----------------------------------------------------------

  const detail = {
    serial_no: serial,

    issued_at:
      order.paid_at ||
      new Date().toISOString(),

    paid_at: order.paid_at,

    collector_name:
      order.customer_name ||
      order.buyer_name ||
      '',

    collector_email:
      order.customer_email ||
      order.buyer_email ||
      '',

    artwork_title:
      item.title ||
      item.painting_title ||
      'Fine-Art Photograph',

    artist_name:
      item.artist_name ||
      artist?.artist_name ||
      'Artiste Artist',

    artist_id:
      item.artist_id || null,

    signature_storage_path:
      artist?.signature_storage_path ||
      (
        item.artist_id
          ? `signatures/artist_${item.artist_id}_sign.png`
          : ''
      ),

    edition_number:
      item.edition_number,

    edition_total:
      item.edition_total ||
      item.edition_limit,

    size:
      item.edition_size ||
      item.dimensions ||
      '',

    substrate:
      item.substrate_specs ||
      item.medium ||
      'Hahnemühle archival fine-art substrate',

    item,
    order,
  };


  // ----------------------------------------------------------
  // GENERATE PDF
  // ----------------------------------------------------------

  const bytes = await buildCoaPdf(
    supabase,
    detail
  );


  // ----------------------------------------------------------
  // UPLOAD PDF TO SUPABASE STORAGE
  // ----------------------------------------------------------

  const storagePath =
    `issued/COA-${safePathPart(serial)}.pdf`;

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
      }
    );

  if (uploadError) {
    throw uploadError;
  }


  // ----------------------------------------------------------
  // SAVE CERTIFICATE RECORD
  // ----------------------------------------------------------

  const {
    data: certificate,
    error: saveError,
  } = await supabase
    .from('certificates')
    .upsert(
      {
        order_id: order.id,

        order_item_id: item.id,

        artist_id:
          item.artist_id || null,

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
            30
          ),

        substrate:
          detail.substrate,

        issued_at:
          detail.issued_at,
      },
      {
        onConflict: 'order_id,order_item_id',
      }
    )
    .select('*')
    .single();

  if (saveError) {
    throw saveError;
  }


  // ----------------------------------------------------------
  // RETURN GENERATED CERTIFICATE
  // ----------------------------------------------------------

  return {
    certificate,
    bytes,
  };
}
