import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { resolvePhotographyCoaMetadata } from '@/lib/photography-master-gradation';
import { buildPaintingCoaPdf, paintingSizeInInches, paintingSurface } from '@/lib/painting-coa';

export const COA_STORAGE_BUCKET = 'coa-assets';
const MM_TO_PT = 2.83465;
const PAGE_WIDTH_PT = 148 * MM_TO_PT;
const PAGE_HEIGHT_PT = 210 * MM_TO_PT;
const PAPER = rgb(0xF7 / 255, 0xF2 / 255, 0xE7 / 255);

// Static, regular-weight editorial faces are downloaded and embedded in the
// generated PDF through fontkit. The public source repositories contain the
// named static TTF files, avoiding dependence on browser/system fonts or on a
// variable-font default axis instance at PDF generation time.
const GOOGLE_FONTS_STATIC_URLS = {
  'CormorantGaramond-Regular.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/cormorantgaramond-bower/master/CormorantGaramond-Regular.ttf',
  ],
  'CormorantGaramond-Bold.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/cormorantgaramond-bower/master/CormorantGaramond-Bold.ttf',
  ],
  'CormorantGaramond-Italic.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/cormorantgaramond-bower/master/CormorantGaramond-Italic.ttf',
    'https://raw.githubusercontent.com/google/fonts/c06520efccd2c99d970b536d4f62cb4d95b4e6b2/ofl/cormorantgaramond/CormorantGaramond-Italic.ttf',
  ],
  'Cinzel-Regular.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/cinzel-bower/master/Cinzel-Regular.ttf',
  ],
  'Montserrat-Regular.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/montserrat-bower/master/Montserrat-Regular.ttf',
  ],
  'Montserrat-Medium.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/montserrat-bower/master/Montserrat-Medium.ttf',
  ],
};

const STATIC_EDITORIAL_FONT_FILES = new Set(Object.keys(GOOGLE_FONTS_STATIC_URLS));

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

  if (!STATIC_EDITORIAL_FONT_FILES.has(fileName) || !urls?.length) {
    throw new Error(`No static editorial font is configured for ${fileName}.`);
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
            `Static editorial font source unavailable for ${fileName}; trying the next source:`,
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

async function embedFont(pdfDoc, supabase, fileName, fallbackFont, required = false) {
  // Always try the requested static editorial face first so the generated
  // PDF embeds the specified family and optical weight rather than relying
  // on a host machine's font substitution.
  if (STATIC_EDITORIAL_FONT_FILES.has(fileName)) {
    try {
      const staticFontBytes = await downloadGoogleStaticFont(fileName);

      return await pdfDoc.embedFont(
        staticFontBytes,
        { subset: true },
      );
    } catch (error) {
      console.warn(
        `Static editorial font ${fileName} is unavailable; trying the stored font:`,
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

  if (required) {
    throw new Error(`Required COA font ${fileName} could not be loaded from its static or stored source.`);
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

/**
 * Word-wrap text at a fixed embedded-font size without shrinking or applying
 * horizontal scaling. All returned lines use the same font object and size.
 */
function wrapTextAtFixedFontSize(text, font, fontSizePt, maxWidthMm) {
  const sourceLines = Array.isArray(text) ? text : [text];
  const maxWidthPt = mm(maxWidthMm);
  const lines = [];

  for (const sourceLine of sourceLines) {
    const safeText = sanitizeRenderedText(sourceLine);
    const words = safeText.split(/\s+/).filter(Boolean);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      const candidateWidth = font.widthOfTextAtSize(candidate, fontSizePt);

      if (currentLine && candidateWidth > maxWidthPt) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        currentLine = candidate;
      }

      if (font.widthOfTextAtSize(currentLine, fontSizePt) > maxWidthPt) {
        throw new Error('A COA dedication word exceeds the fixed 108 mm line width at 10 pt.');
      }
    }

    if (currentLine) lines.push(currentLine);
  }

  return lines;
}

/** Draw fixed-size centered lines with native 1:1 glyph width and zero tracking. */
function drawFixedSizeCenteredLines(
  page,
  text,
  font,
  fontSizePt,
  firstLineTopYmm,
  lineGapMm,
  colorHex,
  maxWidthMm,
) {
  const lines = wrapTextAtFixedFontSize(text, font, fontSizePt, maxWidthMm);
  const maxWidthPt = mm(maxWidthMm);
  const verticalAdjustment = Math.max(0, lines.length - 2) * (lineGapMm / 2);
  const firstTopY = firstLineTopYmm - verticalAdjustment;

  lines.forEach((line, index) => {
    const lineWidth = font.widthOfTextAtSize(line, fontSizePt);
    if (lineWidth > maxWidthPt) {
      throw new Error('A COA dedication line exceeds the fixed 108 mm line width.');
    }

    page.drawText(line, {
      x: (PAGE_WIDTH_PT - lineWidth) / 2,
      y: pdfY(firstTopY + (index * lineGapMm), fontSizePt),
      size: fontSizePt,
      font,
      characterSpacing: 0,
      color: colorFromHex(colorHex),
    });
  });

  return lines;
}

function textWithTrademarkFallback(text, font) {
  try {
    font.encodeText('™');
    return text;
  } catch {
    return String(text).replace(/™/g, 'TM');
  }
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

  // Complete A5 fallback shell. The private master image normally supplies
  // this fixed artwork; when it is unavailable, reproduce the same restrained
  // parchment / espresso / antique-brass frame instead of a plain page.
  page.drawRectangle({
    x: 0,
    y: 0,
    width: PAGE_WIDTH_PT,
    height: PAGE_HEIGHT_PT,
    color: PAPER,
  });

  page.drawRectangle({
    x: mm(5.5),
    y: mm(5.5),
    width: PAGE_WIDTH_PT - mm(11),
    height: PAGE_HEIGHT_PT - mm(11),
    borderColor: colorFromHex('#2B231D'),
    borderWidth: 1.5,
  });

  page.drawRectangle({
    x: mm(8.2),
    y: mm(8.2),
    width: PAGE_WIDTH_PT - mm(16.4),
    height: PAGE_HEIGHT_PT - mm(16.4),
    borderColor: colorFromHex('#B88746'),
    borderWidth: 0.9,
  });

  return false;
}

// Original paintings use a separate Art O Adda-specific shell. The Fine-Art
// Photography master shell above intentionally remains unchanged.
async function embedPaintingShell(pdfDoc, page, supabase) {
  const shell = await downloadStorageAsset(
    supabase,
    [
      'templates/art_o_adda_painting_coa_shell.png',
      'art_o_adda_painting_coa_shell.png',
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
        'Art O Adda painting COA shell could not be embedded; using the clean parchment fallback:',
        error?.message || error,
      );
    }
  }

  // Deliberately minimal fallback: parchment and brass borders only. The
  // custom artwork, printed copy and center seal are never synthesized.
  page.drawRectangle({
    x: 0,
    y: 0,
    width: PAGE_WIDTH_PT,
    height: PAGE_HEIGHT_PT,
    color: PAPER,
  });
  page.drawRectangle({
    x: mm(5.5),
    y: mm(5.5),
    width: PAGE_WIDTH_PT - mm(11),
    height: PAGE_HEIGHT_PT - mm(11),
    borderColor: colorFromHex('#2B231D'),
    borderWidth: 1.5,
  });
  page.drawRectangle({
    x: mm(8.2),
    y: mm(8.2),
    width: PAGE_WIDTH_PT - mm(16.4),
    height: PAGE_HEIGHT_PT - mm(16.4),
    borderColor: colorFromHex('#B88746'),
    borderWidth: 0.9,
  });
  return false;
}

function drawFallbackEmblem(page, font) {
  const centerX = mm(74);
  const centerY = PAGE_HEIGHT_PT - mm(23.5);
  const outerRadius = mm(9.2);
  const innerRadius = mm(7.5);
  page.drawCircle({ x: centerX, y: centerY, size: outerRadius, borderColor: colorFromHex('#B88746'), borderWidth: 1.05 });
  page.drawCircle({ x: centerX, y: centerY, size: innerRadius, borderColor: colorFromHex('#8E6B3F'), borderWidth: 0.55 });
  const rayColor = colorFromHex('#2B231D');
  const brass = colorFromHex('#B88746');
  const angles = [0, Math.PI / 2, Math.PI, Math.PI * 1.5, Math.PI / 4, Math.PI * 3 / 4, Math.PI * 5 / 4, Math.PI * 7 / 4];
  angles.forEach((angle, index) => {
    const startRadius = mm(2.7);
    const endRadius = index < 4 ? mm(6.2) : mm(5.7);
    page.drawLine({
      start: { x: centerX + Math.cos(angle) * startRadius, y: centerY + Math.sin(angle) * startRadius },
      end: { x: centerX + Math.cos(angle) * endRadius, y: centerY + Math.sin(angle) * endRadius },
      thickness: index < 4 ? 0.85 : 0.55,
      color: index % 2 ? rayColor : brass,
    });
  });
  page.drawText('A', {
    x: centerX - font.widthOfTextAtSize('A', 13) / 2,
    y: centerY - 4.4,
    size: 13,
    font,
    color: rayColor,
  });
}

async function drawFallbackBrandAndFooter(pdfDoc, page, supabase, fonts) {
  const { montMedium, montRegular, cormorantRegular, cormorantItalic, cinzelRegular } = fonts;
  drawFallbackEmblem(page, cormorantRegular);

  const wordmark = 'Artiste™';
  const wordmarkSize = 22;
  const wordmarkWidth = cormorantRegular.widthOfTextAtSize(wordmark, wordmarkSize);
  page.drawText(wordmark, {
    x: (PAGE_WIDTH_PT - wordmarkWidth) / 2,
    y: pdfY(41, wordmarkSize),
    size: wordmarkSize,
    font: cormorantRegular,
    color: colorFromHex('#18221D'),
  });
  drawTrackedCentered(page, '· THE INDIAN ART HOUSE ·', montMedium, 5.5, 47, '#827666', 170, 90, 4.5);
  drawTrackedCentered(page, 'CERTIFICATE OF AUTHENTICITY', cinzelRegular, 12.5, 60, '#231F1E', 95, 128, 10);

  drawTrackedCentered(page, 'Authentic limited-edition creation authorized by the artist.', cormorantItalic, 7.5, 148, '#75634B', 0, 120, 6);
  drawTrackedCentered(page, 'All copyright and reproduction rights remain strictly reserved.', cormorantItalic, 7.5, 153, '#75634B', 0, 120, 6);

  const lineColor = colorFromHex('#2B231D');
  const lineY = PAGE_HEIGHT_PT - mm(169.5);
  page.drawLine({ start: { x: mm(20), y: lineY }, end: { x: mm(54), y: lineY }, thickness: 0.75, color: lineColor });
  page.drawLine({ start: { x: mm(94), y: lineY }, end: { x: mm(128), y: lineY }, thickness: 0.75, color: lineColor });

  const founderAsset = await downloadStorageAsset(supabase, [
    'signatures/cofounders_sign.png',
    'signatures/co_founders_sign.png',
    'signatures/cofounder_sign.png',
    'signatures/artiste_cofounders_sign.png',
    'templates/cofounders_sign.png',
  ]);
  let founderEmbedded = false;
  if (founderAsset?.bytes?.length) {
    try {
      const image = await pdfDoc.embedPng(founderAsset.bytes);
      const boxX = mm(94);
      const boxY = PAGE_HEIGHT_PT - mm(156) - mm(12);
      const boxW = mm(34);
      const boxH = mm(12);
      const scale = Math.min(boxW / image.width, boxH / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      page.drawImage(image, { x: boxX + (boxW - width) / 2, y: boxY + (boxH - height) / 2, width, height });
      founderEmbedded = true;
    } catch (error) {
      console.warn('Co-Founders signature asset could not be embedded:', error?.message || error);
    }
  }
  if (!founderEmbedded) {
    const founderMark = 'Artiste™';
    const fontSize = 15;
    const width = cormorantItalic.widthOfTextAtSize(founderMark, fontSize);
    page.drawText(founderMark, { x: mm(111) - width / 2, y: pdfY(164, fontSize), size: fontSize, font: cormorantItalic, color: colorFromHex('#2F4239') });
  }
  drawTrackedAtCenterX(page, 'Co-Founders, ARTISTE™', montMedium, 6.4, 175, '#231F1E', 0, 34, 111);
  drawTrackedAtCenterX(page, 'The Indian Art House', montRegular, 5.8, 181, '#75634B', 0, 34, 111);
}


// ============================================================
// DATE AND ARTWORK YEAR HELPERS
// ============================================================

function formatIssueMonthYear(value) {
  const date = value ? new Date(value) : new Date();
  const valid = Number.isFinite(date.getTime()) ? date : new Date();
  return cleanVariable(new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(valid)).toUpperCase();
}

function extractArtworkYear(item, order) {
  const explicit = cleanVariable(
    item.capture_year ||
    item.artwork_year ||
    item.year ||
    item.creation_year ||
    item.created_year ||
    item.captureYear,
  );

  // An artwork's creation/capture year is not its database upload date, order
  // date, or certificate issue date. Never substitute those unrelated dates.
  return explicit || 'YEAR NOT RECORDED';
}


function exactPhotographyPresentationLine(details, photographyMetadata = {}) {
  const item = details?.item || details || {};
  const key = cleanVariable(item.photography_presentation_format || details?.photography_presentation_format).toLowerCase();
  const formats = {
    only_print: 'Only Print',
    print_1_frame: 'Print + 1" Frame',
    margin_2_frame: '2" Margin + 1" Frame',
    gallery_wrap: 'Gallery Wrap',
    floating_frame: 'Gallery Wrap',
    gallery_wrap_floating_frame: 'Gallery Wrap + Floating Frame',
  };
  const format = formats[key];
  if (!format) return '';
  const substrateByKey = {
    grade_1: 'Canson® Edition Etching Rag 310 gsm',
    grade_2: 'Hahnemühle Photo Rag Ultra Smooth 305 gsm',
    grade_2_canvas: 'Hahnemühle Daguerre Canvas 400 gsm',
    grade_3: 'Hahnemühle Photo Rag 308 gsm',
    grade_4: 'Hahnemühle Photo Rag Baryta 315 gsm',
  };
  const substrate = cleanVariable(
    photographyMetadata.photography_material_label
      || details?.photography_material_label
      || substrateByKey[cleanVariable(item.photography_substrate_key || photographyMetadata.photography_substrate_key)]
      || photographyMetadata.substrate_specs
      || details?.substrate
      || 'Archival Fine-Art Paper',
  );
  const framed = ['print_1_frame', 'margin_2_frame', 'gallery_wrap_floating_frame'].includes(key);
  if (!framed && key === 'gallery_wrap') return `${substrate} · Gallery Wrap`;
  if (!framed) return `${substrate} · ${format} · Not Applicable — Unframed`;

  const category = cleanVariable(item.frame_catalogue_category || item.frame_finish_category || details?.frame_catalogue_category || 'standard');
  const frameId = cleanVariable(item.frame_finish_id || details?.frame_finish_id);
  const number = frameId.match(/(\d+)$/)?.[1] || '';
  const defaultCode = number
    ? `${category === 'floating_canvas' ? 'CANVAS FLOATING FINISH' : 'STANDARD FINISH'} ${String(number).padStart(2, '0')}`
    : '';
  const frameCode = cleanVariable(details?.frame_finish_code || item.frame_finish_code || defaultCode);
  const frameTitle = cleanVariable(details?.frame_finish_title || item.frame_finish_title || item.frame_finish_name || '');
  const frameIdentity = [frameCode, frameTitle].filter(Boolean).join(' — ') || 'Selected frame catalogue finish not recorded';
  return `${substrate} · ${format} · ${frameIdentity}`;
}

// ============================================================
// MAIN COA PDF GENERATOR
// ============================================================

export async function buildCoaPdf(supabase, details = {}) {
  // Original paintings have their own approved format. Everything below is the
  // Fine-Art Photography certificate and is unchanged.
  if (details.painting_original === true) return buildPaintingCoaPdf(supabase, details);
  if (details.exact_artwork_test === true) {
    const item = details.item || {};
    const year = Number(item.capture_year);
    const editionCap = Number(details.edition_total || item.edition_total || item.edition_limit);
    const editionNumber = Number(details.edition_number || item.edition_number || 0);
    if (!item.id || !item.artist_id || !String(item.title || details.artwork_title || '').trim()) {
      throw new Error('An exact-artwork COA test requires the selected artwork ID, linked Artist ID and artwork title.');
    }
    if (!Number.isInteger(year) || year < 1800 || year > 3000) {
      throw new Error('An exact-artwork COA test requires the actual saved artwork capture year.');
    }
    if (!Number.isInteger(editionCap) || editionCap < 1 || !Number.isInteger(editionNumber) || editionNumber < 1 || editionNumber > editionCap) {
      throw new Error('An exact-artwork COA test requires a valid next-available edition preview number and the saved edition cap.');
    }
    if (!String(details.artist_name || '').trim() || String(details.artist_signature_owner_id || '') !== String(item.artist_id)
      || String(details.artist_name).trim() !== String(item.artist_name || '').trim()
      || String(details.artwork_title || '').trim() !== String(item.title || '').trim()) {
      throw new Error('An exact-artwork COA test requires the exact linked Artist name, artwork title and signature owner.');
    }
    const signatureBytes = Buffer.isBuffer(details.artist_signature_bytes)
      ? details.artist_signature_bytes
      : Buffer.from(details.artist_signature_bytes || []);
    const validSignature = signatureBytes.length >= 8 && signatureBytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
    if (signatureBytes.length && !validSignature) {
      throw new Error('The exact selected Artist signature file exists but is not a valid PNG. Repair that Artist signature before generating the COA.');
    }
    if (!validSignature && details.allow_signature_fallback !== true) {
      throw new Error('The selected Artist has no saved signature image. Enable the artist-name calligraphic fallback only when no signature has been uploaded.');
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

  const isOriginalPainting = details.painting_original === true;
  const shellEmbedded = isOriginalPainting
    ? await embedPaintingShell(pdfDoc, page, supabase)
    : await embedShell(pdfDoc, page, supabase);

  // Keep the master shell unchanged; these calls deliberately draw nothing.
  drawMask(page, 71, 6);
  drawMask(page, 90, 44);
  drawMask(page, 170, 5);

  // ----------------------------------------------------------
  // LOAD FONTS
  // ----------------------------------------------------------

  const [
    montMedium,
    montRegular,
    cormorantRegular,
    cormorantItalic,
    cormorantBold,
    cinzelRegular,
  ] = await Promise.all([
    embedFont(
      pdfDoc,
      supabase,
      'Montserrat-Medium.ttf',
      StandardFonts.Helvetica,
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
      'CormorantGaramond-Regular.ttf',
      StandardFonts.TimesRoman,
    ),

    embedFont(
      pdfDoc,
      supabase,
      'CormorantGaramond-Italic.ttf',
      StandardFonts.HelveticaOblique,
    ),

    embedFont(
      pdfDoc,
      supabase,
      'CormorantGaramond-Bold.ttf',
      StandardFonts.TimesRomanBold,
      true,
    ),

    embedFont(
      pdfDoc,
      supabase,
      'Cinzel-Regular.ttf',
      StandardFonts.TimesRoman,
    ),
  ]);

  if (!shellEmbedded && !isOriginalPainting) {
    await drawFallbackBrandAndFooter(pdfDoc, page, supabase, {
      montMedium,
      montRegular,
      cormorantRegular,
      cormorantItalic,
      cinzelRegular,
    });
  }

  // ----------------------------------------------------------
  // PREPARE DYNAMIC CERTIFICATE DATA
  // ----------------------------------------------------------

  const serial = cleanVariable(
    details.serial_no ||
    details.coa_serial ||
    details.certificate_id,
  );

  const collectorName = cleanVariable(
    details.layout_only === true
      ? (details.collector_name || 'Artiste™ Design Archive')
      : details.test_only === true
        ? (details.collector_name || 'Artiste™ Internal Test Archive')
        : (details.collector_name || details.buyer_name || 'Artiste™ Collector'),
  );

  const title = cleanVariable(
    details.artwork_title || details.title || details.item?.title || 'Untitled Artwork',
  );

  const year = extractArtworkYear(details.item || details, details.order || details);

  const artistName = cleanVariable(
    details.artist_name || details.item?.artist_name || 'Artiste™ Studio',
  );

  const editionNumber = cleanVariable(details.edition_number || details.item?.edition_number || '1');
  const editionCap = cleanVariable(
    isOriginalPainting ? '1' : (details.edition_total || details.edition_cap || details.item?.edition_total || details.item?.edition_limit || '30'),
  );

  const size = cleanVariable(
    details.size || details.edition_size || details.dimensions || details.item?.edition_size || details.item?.dimensions || '12 × 18',
  ).replace(
    /(\d+(?:\.\d+)?)\s*[x*×]\s*(\d+(?:\.\d+)?)/gi,
    '$1 × $2',
  );

  const photographyMatrix = details.photography_master_gradation_matrix || details.item?.photography_master_gradation_matrix;
  const photographyMetadata = resolvePhotographyCoaMetadata(details.item || details, photographyMatrix);
  const substrate = cleanVariable(
    photographyMetadata.photography_substrate_key
      ? photographyMetadata.substrate_specs
      : (details.substrate || photographyMetadata.substrate_specs || details.substrate_specs || 'Archival Fine-Art Paper'),
  );
  const rawArchivalSpecification = cleanVariable(substrate);
  const inkSpecification = '12-Color Archival Pigment Inks';
  const substrateWithoutInk = rawArchivalSpecification
    .replace(/\s*(?:[·•]\s*)?12[- ]color archival pigment inks\s*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const substrateSpecificationParts = substrateWithoutInk
    .split(/\s*[·•]\s*/)
    .map((part) => cleanVariable(part))
    .filter(Boolean);
  const gsmPartIndex = substrateSpecificationParts.findIndex((part) => /\b\d{2,4}\s*gsm\b/i.test(part));
  const paperPartEndIndex = gsmPartIndex >= 0 ? gsmPartIndex : 0;
  const archivalPaperLine = substrateSpecificationParts
    .slice(0, paperPartEndIndex + 1)
    .join(' · ') || rawArchivalSpecification || 'Archival Fine-Art Paper';
  const archivalAttributeParts = substrateSpecificationParts.slice(paperPartEndIndex + 1);
  if (!archivalAttributeParts.some((part) => /12[- ]color archival pigment inks/i.test(part))) {
    archivalAttributeParts.push(inkSpecification);
  }
  const archivalAttributesLine = archivalAttributeParts.join(' · ');

  // ==========================================================
  // 1. ARCHIVE SERIAL & MONTH / YEAR
  // ==========================================================
  drawTrackedCentered(
    page,
    `ARCHIVE NO. ART: ${serial} · ${formatIssueMonthYear(details.issued_at || details.paid_at)}`,
    montRegular,
    7,
    74,
    '#5A5852',
    100,
    128,
    4.2,
  );

  // ==========================================================
  // 2. COLLECTOR DEDICATION
  // ==========================================================
  // The master shell contains a fixed dedication sample. Cover only that
  // printed text area, then draw the complete dynamic sentence using one
  // Cormorant Garamond Italic font instance at exactly 10 pt. No tracking,
  // horizontal scaling, font substitution, or per-line size fitting is used.
  // Text box: X=20 mm, Width=108 mm. Baselines are separated by 5 mm.
  // ==========================================================

  if (shellEmbedded && !isOriginalPainting) {
    // Match the flat parchment tone visible in the approved COA reference.
    // The mask is confined to the dedication text area; all shell artwork,
    // borders, signatures, archival specification and footer remain intact.
    page.drawRectangle({
      x: mm(18),
      y: PAGE_HEIGHT_PT - mm(94),
      width: mm(112),
      height: mm(13),
      color: PAPER,
    });
  }

  const collectorNameForDedication = collectorName.replace(/[.?!]+$/g, '').trim();
  const dedicationLines = [
    textWithTrademarkFallback(
      'This deed certifies that the accompanying work of fine art has been acquired for the',
      cormorantItalic,
    ),
    textWithTrademarkFallback(
      `Private Collection of ${collectorNameForDedication}.`,
      cormorantItalic,
    ),
  ];

  drawFixedSizeCenteredLines(
    page,
    dedicationLines,
    cormorantItalic,
    10,
    84.5,
    5,
    '#4A4A45',
    108,
  );

  // ==========================================================
  // 3. ARTWORK TITLE & YEAR
  // ==========================================================
  //
  // CormorantGaramond-Bold.ttf
  // Fixed size: 12 pt (never shrunk); Canva spacing: 100 = 1.2 pt tracking.
  // Color: #231F1E · topY: 104 mm · MaxW: 112 mm.
  // ==========================================================

  const artworkTitleText = isOriginalPainting ? title.toUpperCase() : `${title.toUpperCase()}, ${year}`;

  const artworkTitleMaxWidthPt = mm(112);

  const artworkTitleAt12Pt = trackedTextWidth(
    artworkTitleText,
    cormorantBold,
    12,
    100,
  );

  if (artworkTitleAt12Pt > artworkTitleMaxWidthPt) {
    throw new Error('The artwork title exceeds the 112 mm COA title width at the required 12 pt Cormorant Garamond Bold size. Shorten the displayed title rather than shrinking the typography.');
  }

  drawTrackedCentered(
    page,
    artworkTitleText,
    cormorantBold,
    12,
    104,
    '#231F1E',
    100,
    112,
    12,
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
    `By ${artistName} · Represented by ARTISTE™`,
    cormorantItalic,
    9.5,
    113,
    '#4A4A45',
    0,
    112,
  );
  if (isOriginalPainting && String(details.organization_name || details.item?.organization_name || '') === 'Art O Adda') {
    drawTrackedCentered(
      page,
      'Presented in collaboration with Art O Adda, Kolkata · Founder & Mentor: Sri Pranab Roy',
      cormorantItalic,
      6.8,
      118,
      '#8A672E',
      0,
      126,
      4.8,
    );
  }

  // ==========================================================
  // 5. EDITION & DIMENSIONS
  // ==========================================================
  //
  // Montserrat-Medium.ttf
  // Size: 7.5 pt
  // Canva spacing: 267 = approximately 2 pt tracking
  // Color: #B88746
  // topY: 122 mm
  // MaxW: 120 mm
  // ==========================================================

  const editionNumberDisplay = String(editionNumber).padStart(2, '0');
  const editionCapDisplay = String(editionCap).padStart(2, '0');
  const editionLine = isOriginalPainting
    ? `UNIQUE ORIGINAL WORK · 1 OF 1 · ${size} INCHES`
    : `LIMITED EDITION ${editionNumberDisplay} OF ${editionCapDisplay} · ${size} INCHES`;

  drawTrackedCentered(
    page,
    editionLine,
    montMedium,
    7.5,
    122,
    '#B88746',
    267,
    120,
    5.8,
  );

  // ==========================================================
  // 6. ARCHIVAL SUBSTRATE & INK SPECIFICATION
  // ==========================================================
  //
  // Both lines retain the full 8 pt Cormorant Garamond Italic size.
  // Line 1: paper / substrate name and GSM.
  // Line 2: archival attributes and 12-Color Archival Pigment Inks.
  // The two centered baselines leave clear space after the edition line
  // and before the copyright footer.
  // Color: #5A5852 · no tracking
  // topY: 130 mm and 135 mm
  // MaxW: 126 mm (inside the inner antique-gold border)
  // ==========================================================

  drawTrackedCentered(
    page,
    isOriginalPainting ? `Medium: ${cleanVariable(details.medium || details.item?.medium || 'Original fine art')}` : archivalPaperLine,
    cormorantItalic,
    8,
    130,
    '#5A5852',
    0,
    126,
    8,
  );

  drawTrackedCentered(
    page,
    isOriginalPainting ? `Surface: ${cleanVariable(details.surface || details.item?.surface || details.item?.substrate_specs || 'Artist-declared surface')}` : archivalAttributesLine,
    cormorantItalic,
    8,
    135,
    '#5A5852',
    0,
    126,
    8,
  );

  const presentationLine = isOriginalPainting ? '' : exactPhotographyPresentationLine(details, photographyMetadata);
  if (presentationLine) {
    drawTrackedCentered(
      page,
      presentationLine,
      cormorantItalic,
      7.5,
      141,
      '#5A5852',
      0,
      126,
      5,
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
    Object.prototype.hasOwnProperty.call(details, 'signature_storage_path')
      ? details.signature_storage_path
      : (details.artist_id ? `signatures/artist_${details.artist_id}_sign.png` : ''),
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
      const signatureLineTopYmm = shellEmbedded ? 168 : 169.5;
      const signatureLineY = PAGE_HEIGHT_PT - mm(signatureLineTopYmm);
      const centeredImageY = boxY + (boxH - height) / 2;
      const previousImageY = Math.max(signatureLineY + 2, centeredImageY - 10);
      // Signature PNGs can contain transparent canvas padding below the ink.
      // Lower the complete image by a further 16 pt from the previous layout
      // so the visible ink, rather than the transparent canvas edge, sits
      // immediately above the printed signature rule. Keep the source PNG
      // and its aspect ratio unchanged; only its placement is adjusted.
      const imageY = previousImageY - 16;

      page.drawImage(image, {
        x: boxX + (boxW - width) / 2,
        y: imageY,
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

  if (!signatureEmbedded && details.layout_only !== true) {
    // A missing uploaded signature leaves the real Artist name in place and
    // uses only a restrained calligraphic rendering above the existing rule.
    // A generic layout specimen keeps this signing space clean and blank.
    // No placeholder or warning copy is printed on the certificate itself.
    const fallbackSignature = cleanVariable(artistName || 'Artiste™ Studio').slice(0, 44);
    const signatureBoxWidth = mm(34);
    const preferredSize = 17;
    const naturalWidth = cormorantItalic.widthOfTextAtSize(fallbackSignature, preferredSize) || 1;
    const signatureFontSize = Math.max(7, Math.min(preferredSize, signatureBoxWidth / naturalWidth * preferredSize));
    const signatureWidth = cormorantItalic.widthOfTextAtSize(fallbackSignature, signatureFontSize);
    page.drawText(fallbackSignature, {
      x: mm(37) - signatureWidth / 2,
      y: pdfY(160, signatureFontSize),
      size: signatureFontSize,
      font: cormorantItalic,
      color: colorFromHex('#2F4239'),
    });
  }

  // ==========================================================
  // 8. ARTIST NAME
  // ==========================================================
  //
  // Montserrat-Medium.ttf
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
    montMedium,
    7.5,
    171,
    '#231F1E',
    0,
    34,
    37,
  );

  if (!shellEmbedded && !isOriginalPainting) {
    drawTrackedAtCenterX(page, 'Authorized Artist', montRegular, 5.8, 181, '#75634B', 0, 34, 37);
  }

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
  const signaturePath = String(artist?.signature_storage_path || '').trim();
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
    photography_material_label: photographyMetadata.photography_material_label || item.photography_material_label || '',
    frame_finish_id: item.frame_finish_id || '',
    frame_finish_code: item.frame_finish_code || '',
    frame_finish_title: item.frame_finish_title || item.frame_finish_name || '',
    frame_catalogue_category: item.frame_catalogue_category || item.frame_finish_category || '',
    frame_finish_name: item.frame_finish_title || item.frame_finish_name || '',
    frame_finish_color: '',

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


/** Generate the same A5 COA shell for a sold one-of-one original painting. */
/** Next certificate number in the approved form: ART-PTG-2026-001. */
async function nextPaintingSerial(supabase, year, skip = 0) {
  const prefix = `ART-PTG-${year}-`;
  const { data, error } = await supabase.from('certificates').select('serial_no').like('serial_no', `${prefix}%`);
  if (error) throw error;
  const highest = (data || []).reduce((top, row) => {
    const number = String(row.serial_no || '').slice(prefix.length);
    return /^\d{1,6}$/.test(number) ? Math.max(top, Number(number)) : top;
  }, 0);
  return `${prefix}${String(highest + 1 + skip).padStart(3, '0')}`;
}

export async function generateAndStorePaintingCoa(supabase, order, item) {
  if (!item?.id || !order?.id) throw new Error('Painting COA requires a confirmed order and order item.');
  let artist = null;
  if (item.artist_id) {
    const { data, error } = await supabase.from('artists')
      .select('id,artist_name,signature_storage_path,organization_name,organization_owner_name')
      .eq('id', item.artist_id).maybeSingle();
    if (error) throw error;
    artist = data || null;
  }
  // The listing holds the support and exact inches even if the order item does not.
  const { data: listing, error: listingError } = await supabase.from('paintings')
    .select('medium,dimensions,artwork_width_in,artwork_height_in,delivery_format,delivery_format_other').eq('id', item.id).maybeSingle();
  if (listingError) console.warn('Painting COA listing details could not be refreshed:', listingError.message);

  const artistName = String(artist?.artist_name || item.artist_name || '').trim();
  const collectorName = String(order.customer_name || order.buyer_name || '').trim();
  if (!collectorName || !artistName) throw new Error('Painting COA requires the saved collector and artist names.');
  const size = paintingSizeInInches({
    dimensions: item.dimensions || listing?.dimensions,
    artwork_width_in: item.artwork_width_in || listing?.artwork_width_in,
    artwork_height_in: item.artwork_height_in || listing?.artwork_height_in,
  });
  const medium = String(item.medium || listing?.medium || 'Original fine art').trim();
  const surface = paintingSurface({ surface: item.surface, medium, delivery_format: listing?.delivery_format || item.delivery_format, delivery_format_other: listing?.delivery_format_other });
  const organizationName = String(artist?.organization_name || item.organization_name || '').trim();
  const issuedAt = order.paid_at || new Date().toISOString();
  const year = new Intl.DateTimeFormat('en-IN', { year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(issuedAt));

  // A retry keeps the number that was already issued for this painting.
  const { data: issued, error: issuedError } = await supabase.from('certificates')
    .select('serial_no').eq('order_id', order.id).eq('order_item_id', item.id).maybeSingle();
  if (issuedError) throw issuedError;
  let serial = String(issued?.serial_no || item.coa_serial || '').trim();

  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (!serial) serial = await nextPaintingSerial(supabase, year, attempt);
    const bytes = await buildCoaPdf(supabase, {
      painting_original: true,
      organization_name: organizationName,
      require_artist_signature: organizationName === "Art O Adda",
      serial_no: serial,
      issued_at: issuedAt,
      collector_name: collectorName,
      artwork_title: item.title || item.painting_title || 'Original Painting',
      artist_name: artistName,
      signature_storage_path: String(artist?.signature_storage_path || '').trim(),
      size,
      medium,
      surface,
      item,
    });
    const storagePath = `issued-coas/COA-${safePathPart(serial)}.pdf`;
    // Reserve the number first: two sales in the same second cannot share one.
    const { data: certificate, error: saveError } = await supabase.from('certificates').upsert({
      order_id: order.id,
      order_item_id: item.id,
      artist_id: item.artist_id || null,
      serial_no: serial,
      storage_path: storagePath,
      collector_name: collectorName,
      collector_email: order.customer_email || order.buyer_email || '',
      artwork_title: item.title || item.painting_title || 'Original Painting',
      artist_name: artistName,
      edition_number: 1,
      edition_total: 1,
      substrate: [medium, surface].filter(Boolean).join(' · '),
      issued_at: issuedAt,
    }, { onConflict: 'order_id,order_item_id' }).select('*').single();
    if (saveError) {
      if (String(saveError.code) === '23505' && !issued?.serial_no) { serial = ''; continue; }
      throw saveError;
    }
    const { error: uploadError } = await supabase.storage.from(COA_STORAGE_BUCKET).upload(storagePath, bytes, {
      contentType: 'application/pdf', cacheControl: '31536000', upsert: true,
    });
    if (uploadError) throw uploadError;
    const { error: orderCoaError } = await supabase.from('orders').update({ coa_pdf_url: storagePath }).eq('id', order.id);
    if (orderCoaError) console.warn('Painting COA link could not be saved on the order:', orderCoaError.message);
    return { certificate, bytes };
  }
  throw new Error('A unique painting certificate number could not be reserved.');
}
