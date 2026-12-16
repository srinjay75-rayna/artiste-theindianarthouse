import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { resolvePhotographyCoaMetadata } from '@/lib/photography-master-gradation';
import { inflateSync } from 'node:zlib';

export const COA_STORAGE_BUCKET = 'coa-assets';
const MM_TO_PT = 2.83465;
const PAGE_WIDTH_PT = 148 * MM_TO_PT;
const PAGE_HEIGHT_PT = 210 * MM_TO_PT;
const PAPER = rgb(0xF5 / 255, 0xEF / 255, 0xE4 / 255);

// Static, regular-weight editorial faces are downloaded and embedded in the
// generated PDF through fontkit. The public source repositories contain the
// named static TTF files, avoiding dependence on browser/system fonts or on a
// variable-font default axis instance at PDF generation time.
const GOOGLE_FONTS_STATIC_URLS = {
  'CormorantGaramond-Bold.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/cormorantgaramond-bower/master/CormorantGaramond-Bold.ttf',
  ],
  'CormorantGaramond-Regular.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/cormorantgaramond-bower/master/CormorantGaramond-Regular.ttf',
  ],
  'CormorantGaramond-Italic.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/cormorantgaramond-bower/master/CormorantGaramond-Italic.ttf',
    'https://raw.githubusercontent.com/google/fonts/c06520efccd2c99d970b536d4f62cb4d95b4e6b2/ofl/cormorantgaramond/CormorantGaramond-Italic.ttf',
  ],
  'Cinzel-Bold.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/cinzel-bower/master/Cinzel-Bold.ttf',
  ],
  'Cinzel-Regular.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/cinzel-bower/master/Cinzel-Regular.ttf',
  ],
  'Montserrat-Regular.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/montserrat-bower/master/Montserrat-Regular.ttf',
  ],
  'Montserrat-SemiBold.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/montserrat-bower/master/Montserrat-SemiBold.ttf',
  ],
  'Montserrat-Bold.ttf': [
    'https://raw.githubusercontent.com/google-fonts-bower/montserrat-bower/master/Montserrat-Bold.ttf',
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
const pdfY = (topY_mm) =>
  (210 - Number(topY_mm)) * MM_TO_PT;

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

async function embedFont(pdfDoc, supabase, fileName, fallbackFont, requireExact = false) {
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

  if (requireExact) {
    throw new Error(`The required embedded COA font ${fileName} is unavailable from both the configured static source and the private COA font storage. The certificate was not generated with a substitute font.`);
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
    x: mm(8),
    y: mm(8),
    width: mm(132),
    height: mm(194),
    borderColor: colorFromHex('#B88746'),
    borderWidth: 2,
  });

  page.drawRectangle({
    x: mm(10.5),
    y: mm(10.5),
    width: mm(127),
    height: mm(189),
    borderColor: colorFromHex('#231F1E'),
    borderWidth: 1,
  });

  return false;
}

function drawFallbackEmblem(page, font) {
  const centerX = mm(74);
  const centerY = PAGE_HEIGHT_PT - mm(29);
  const outerRadius = mm(10.5);
  const innerRadius = mm(8.7);
  page.drawCircle({ x: centerX, y: centerY, size: outerRadius, borderColor: colorFromHex('#B88746'), borderWidth: 1.05 });
  page.drawCircle({ x: centerX, y: centerY, size: innerRadius, borderColor: colorFromHex('#B88746'), borderWidth: 0.55 });
  const rayColor = colorFromHex('#231F1E');
  const brass = colorFromHex('#B88746');
  const angles = [0, Math.PI / 2, Math.PI, Math.PI * 1.5, Math.PI / 4, Math.PI * 3 / 4, Math.PI * 5 / 4, Math.PI * 7 / 4];
  angles.forEach((angle, index) => {
    const startRadius = mm(3.2);
    const endRadius = index < 4 ? mm(7.4) : mm(6.7);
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

function maskShellRegion(page, xMm, topYmm, widthMm, heightMm) {
  page.drawRectangle({
    x: mm(xMm),
    y: PAGE_HEIGHT_PT - mm(topYmm + heightMm),
    width: mm(widthMm),
    height: mm(heightMm),
    color: PAPER,
    borderColor: PAPER,
    borderWidth: 0,
  });
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Return the non-transparent pixel bounds of a PNG without changing the
 * original bytes. Supports common 8-bit, non-interlaced PNG colour types.
 * Unsupported PNG encodings safely fall back to the complete image bounds.
 */
function getPngVisibleBounds(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  const fullBounds = (width, height) => ({
    left: 0,
    top: 0,
    right: Math.max(0, width - 1),
    bottom: Math.max(0, height - 1),
    width,
    height,
  });

  try {
    if (bytes.length < 33 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = -1;
    let interlace = 0;
    const idat = [];
    let transparency = null;

    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      const type = bytes.toString('ascii', offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bytes.length) return null;
      const chunk = bytes.subarray(dataStart, dataEnd);
      if (type === 'IHDR') {
        width = chunk.readUInt32BE(0);
        height = chunk.readUInt32BE(4);
        bitDepth = chunk[8];
        colorType = chunk[9];
        interlace = chunk[12];
      } else if (type === 'IDAT') {
        idat.push(chunk);
      } else if (type === 'tRNS') {
        transparency = Buffer.from(chunk);
      } else if (type === 'IEND') {
        break;
      }
      offset = dataEnd + 4;
    }

    if (!width || !height || width * height > 40000000) return null;
    if (bitDepth !== 8 || interlace !== 0) return fullBounds(width, height);

    const channelsByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
    const channels = channelsByType[colorType];
    if (!channels || !idat.length) return fullBounds(width, height);

    const rowBytes = width * channels;
    const decoded = inflateSync(Buffer.concat(idat));
    if (decoded.length < (rowBytes + 1) * height) return fullBounds(width, height);
    const previous = Buffer.alloc(rowBytes);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let cursor = 0;

    for (let y = 0; y < height; y += 1) {
      const filter = decoded[cursor];
      cursor += 1;
      const row = Buffer.from(decoded.subarray(cursor, cursor + rowBytes));
      cursor += rowBytes;
      for (let i = 0; i < rowBytes; i += 1) {
        const raw = row[i];
        const left = i >= channels ? row[i - channels] : 0;
        const up = previous[i] || 0;
        const upperLeft = i >= channels ? (previous[i - channels] || 0) : 0;
        let predictor = 0;
        if (filter === 1) predictor = left;
        else if (filter === 2) predictor = up;
        else if (filter === 3) predictor = Math.floor((left + up) / 2);
        else if (filter === 4) predictor = paethPredictor(left, up, upperLeft);
        else if (filter !== 0) return fullBounds(width, height);
        row[i] = (raw + predictor) & 0xff;
      }

      for (let x = 0; x < width; x += 1) {
        let alpha = 255;
        if (colorType === 6) alpha = row[x * 4 + 3];
        else if (colorType === 4) alpha = row[x * 2 + 1];
        else if (colorType === 3 && transparency) {
          const paletteIndex = row[x];
          alpha = paletteIndex < transparency.length ? transparency[paletteIndex] : 255;
        }
        if (alpha > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      row.copy(previous);
    }

    if (maxX < minX || maxY < minY) return fullBounds(width, height);
    return { left: minX, top: minY, right: maxX, bottom: maxY, width, height };
  } catch (error) {
    console.warn('Could not inspect transparent PNG padding; using full image bounds:', error?.message || error);
    return null;
  }
}

async function drawPngVisibleBoundsInBox(pdfDoc, page, input, box) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  const image = await pdfDoc.embedPng(bytes);
  const bounds = getPngVisibleBounds(bytes) || {
    left: 0,
    top: 0,
    right: image.width - 1,
    bottom: image.height - 1,
    width: image.width,
    height: image.height,
  };
  const visibleWidth = Math.max(1, bounds.right - bounds.left + 1);
  const visibleHeight = Math.max(1, bounds.bottom - bounds.top + 1);
  const boxWidth = mm(box.widthMm);
  const boxHeight = mm(box.heightMm) - Number(box.bottomGapPt || 0);
  const scale = Math.min(boxWidth / visibleWidth, boxHeight / visibleHeight);
  const fullWidth = image.width * scale;
  const fullHeight = image.height * scale;
  const visibleLeftX = mm(box.xMm);
  const visibleBottomY = PAGE_HEIGHT_PT - mm(box.topMm + box.heightMm) + Number(box.bottomGapPt || 0);
  const imageX = visibleLeftX - bounds.left * scale;
  const imageY = visibleBottomY - (image.height - bounds.bottom - 1) * scale;

  page.drawImage(image, {
    x: imageX,
    y: imageY,
    width: fullWidth,
    height: fullHeight,
  });

  return { width: visibleWidth * scale, height: visibleHeight * scale };
}

async function drawFallbackBrandAndFooter(pdfDoc, page, supabase, fonts) {
  const { montMedium, montRegular, cormorantRegular, cormorantBold } = fonts;
  const lockup = await downloadStorageAsset(supabase, [
    'templates/artiste_coa_lockup.png',
    'templates/artiste_logo_lockup.png',
    'brand/artiste_logo_lockup.png',
    'logos/artiste_logo_lockup.png',
    'templates/artiste_crest_logo.png',
  ]);
  let lockupEmbedded = false;
  if (lockup?.bytes?.length) {
    try {
      const image = await pdfDoc.embedPng(lockup.bytes);
      const boxX = mm(53);
      const boxTopY = mm(18);
      const boxW = mm(42);
      const boxH = mm(33);
      const scale = Math.min(boxW / image.width, boxH / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      page.drawImage(image, {
        x: boxX + (boxW - width) / 2,
        y: PAGE_HEIGHT_PT - boxTopY - height,
        width,
        height,
      });
      lockupEmbedded = true;
    } catch (error) {
      console.warn('Artiste COA logo lockup could not be embedded; using vector fallback:', error?.message || error);
    }
  }

  if (!lockupEmbedded) {
    drawFallbackEmblem(page, cormorantRegular);
    const wordmark = 'Artiste™';
    const wordmarkSize = 22;
    const wordmarkWidth = cormorantBold.widthOfTextAtSize(wordmark, wordmarkSize);
    page.drawText(wordmark, {
      x: (PAGE_WIDTH_PT - wordmarkWidth) / 2,
      y: pdfY(42, wordmarkSize),
      size: wordmarkSize,
      font: cormorantBold,
      color: colorFromHex('#231F1E'),
    });
    drawTrackedCentered(page, '· THE INDIAN ART HOUSE ·', montMedium, 5.5, 49, '#6A665E', 170, 90, 5.5);
  }

  // The dynamic certificate body and both signature blocks are drawn later
  // from the selected Artist/order data, identically for shell and fallback.
}

function wrapTextToWidth(text, font, fontSizePt, canvaSpacing, maxWidthMm) {
  const words = cleanVariable(text).split(' ').filter(Boolean);
  const maxWidthPt = mm(maxWidthMm);
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || trackedTextWidth(candidate, font, fontSizePt, canvaSpacing) <= maxWidthPt) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawWrappedCenteredLines(page, text, font, fontSizePt, firstTopYmm, lineGapMm, colorHex, canvaSpacing, widthMm, maxLines = 2) {
  const lines = wrapTextToWidth(text, font, fontSizePt, canvaSpacing, widthMm);
  if (lines.length > maxLines) {
    throw new Error(`COA text needs ${lines.length} lines but the approved layout permits ${maxLines}; shorten the source text rather than shrinking its font.`);
  }
  lines.forEach((line, index) => {
    drawTrackedCentered(
      page,
      line,
      font,
      fontSizePt,
      firstTopYmm + index * lineGapMm,
      colorHex,
      canvaSpacing,
      widthMm,
      fontSizePt,
    );
  });
  return lines;
}

// ============================================================
// DATE AND ARTWORK YEAR HELPERS
// ============================================================

function formatIssueDate(value) {
  const date = value ? new Date(value) : new Date();
  const valid = Number.isFinite(date.getTime()) ? date : new Date();
  return cleanVariable(new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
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

// ============================================================
// MAIN COA PDF GENERATOR
// ============================================================

export async function buildCoaPdf(supabase, details = {}) {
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

  const shellEmbedded = await embedShell(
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
    montMedium,
    montRegular,
    montSemiBold,
    montBold,
    cormorantRegular,
    cormorantItalic,
    cormorantBold,
    cinzelBold,
  ] = await Promise.all([
    embedFont(pdfDoc, supabase, 'Montserrat-Medium.ttf', StandardFonts.Helvetica, true),
    embedFont(pdfDoc, supabase, 'Montserrat-Regular.ttf', StandardFonts.Helvetica, true),
    embedFont(pdfDoc, supabase, 'Montserrat-SemiBold.ttf', StandardFonts.Helvetica, true),
    embedFont(pdfDoc, supabase, 'Montserrat-Bold.ttf', StandardFonts.Helvetica, true),
    embedFont(pdfDoc, supabase, 'CormorantGaramond-Regular.ttf', StandardFonts.TimesRoman, true),
    embedFont(pdfDoc, supabase, 'CormorantGaramond-Italic.ttf', StandardFonts.TimesRomanItalic, true),
    embedFont(pdfDoc, supabase, 'CormorantGaramond-Bold.ttf', StandardFonts.TimesRoman, true),
    embedFont(pdfDoc, supabase, 'Cinzel-Bold.ttf', StandardFonts.TimesRoman, true),
  ]);

  if (!shellEmbedded) {
    await drawFallbackBrandAndFooter(pdfDoc, page, supabase, {
      montMedium,
      montRegular,
      cormorantRegular,
      cormorantBold,
    });
  } else {
    // Clear only the shell's dynamic-text/signature zones with the exact page
    // ivory. The logo, divider, double frame and fixed artwork remain intact.
    [
      [18, 55, 112, 10],   // main certificate title
      [20, 70, 108, 9],    // archive serial/date
      [20, 81, 108, 15],   // both collector dedication lines
      [18, 100, 112, 8],   // artwork title/year
      [20, 109, 108, 8],   // Artist / house credit
      [16, 118, 116, 8],   // edition and dimensions
      [16, 126, 116, 13],  // two-line archival specification
      [21, 145, 106, 9],   // two-line copyright clause
      [20, 154, 34, 25],   // selected Artist signature, rule and labels
      [90, 154, 42, 25],   // Co-Founders signature, rule and labels
    ].forEach(([x, topY, width, height]) => maskShellRegion(page, x, topY, width, height));
  }

  page.drawLine({
    start: { x: mm(51), y: PAGE_HEIGHT_PT - mm(53) },
    end: { x: mm(97), y: PAGE_HEIGHT_PT - mm(53) },
    thickness: 1.5,
    color: colorFromHex('#B88746'),
  });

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
    details.edition_total || details.edition_cap || details.item?.edition_total || details.item?.edition_limit || '30',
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
  // 0. MAIN CERTIFICATE TITLE
  // ==========================================================
  drawTrackedCentered(
    page,
    'CERTIFICATE OF AUTHENTICITY',
    cinzelBold,
    14,
    58,
    '#231F1E',
    180,
    128,
    14,
  );

  // ==========================================================
  // 1. ARCHIVE SERIAL & DATE
  // ==========================================================
  const archiveCode = /^ART[-:]/i.test(serial) ? serial.replace(/^ART:/i, 'ART-') : `ART-${serial}`;
  drawTrackedCentered(
    page,
    `ARCHIVE NO. ${archiveCode} • ${formatIssueDate(details.issued_at || details.paid_at)}`,
    montSemiBold,
    7,
    74,
    '#5A5852',
    150,
    128,
    7,
  );

  // ==========================================================
  // 2. COLLECTOR DEDICATION
  // ==========================================================
  // Both lines use this same embedded Cormorant Garamond Italic instance,
  // exactly 10 pt, zero tracking, and the same colour and width.
  drawWrappedCenteredLines(
    page,
    `This deed certifies that the accompanying work of fine art has been acquired for the Private Collection of ${collectorName}.`,
    cormorantItalic,
    10,
    84,
    5,
    '#4A4A45',
    0,
    108,
    2,
  );

  // ==========================================================
  // 3. ARTWORK TITLE & YEAR
  // ==========================================================
  const artworkTitleText = `${title.toUpperCase()}, ${year}`;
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
    `By ${artistName} • Represented by ARTISTE ™`,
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
  // Montserrat Bold
  // Size: 7.5 pt
  // Canva spacing: 160 = 1.2 pt tracking
  // Color: #B88746
  // topY: 122 mm
  // MaxW: 120 mm
  // ==========================================================

  const editionNumberDisplay = String(editionNumber).padStart(2, '0');
  const editionCapDisplay = String(editionCap).padStart(2, '0');
  const editionLine = `LIMITED EDITION ${editionNumberDisplay} OF ${editionCapDisplay} • ${size} INCHES`;

  drawTrackedCentered(
    page,
    editionLine,
    montSemiBold,
    7.5,
    122,
    '#B88746',
    160,
    120,
    7.5,
  );

  // ==========================================================
  // 6. ARCHIVAL SUBSTRATE & INK SPECIFICATION
  // ==========================================================
  //
  // Both centered lines use Montserrat Regular, 7 pt and Canva spacing 40.
  // The specification wraps at word boundaries without reducing its font size.
  // Color: #5A5852 · top baselines: 130 mm and 134.5 mm.
  // Max width: 126 mm (inside the inner charcoal border).
  // ==========================================================

  const archivalFullText = `${archivalPaperLine} · ${archivalAttributesLine}`;
  const archivalMaxWidthPt = mm(126);
  const preferredArchivalLines = [archivalPaperLine, archivalAttributesLine].filter(Boolean);
  const archivalLines = preferredArchivalLines.every(
    (line) => trackedTextWidth(line, montRegular, 7, 40) <= archivalMaxWidthPt,
  )
    ? preferredArchivalLines
    : wrapTextToWidth(archivalFullText, montRegular, 7, 40, 126);
  if (archivalLines.length > 2) {
    throw new Error('The selected archival paper specification exceeds the approved two-line COA layout. Shorten the Host material description rather than shrinking its type.');
  }
  archivalLines.forEach((line, index) => {
    drawTrackedCentered(page, line, montRegular, 7, 130 + (index * 4.5), '#5A5852', 40, 126, 7);
  });

  // ==========================================================
  // 7. COPYRIGHT & LEGAL CLAUSE
  // ==========================================================
  drawWrappedCenteredLines(
    page,
    'Authentic limited-edition creation authorized by the artist. All copyright and reproduction rights remain strictly reserved.',
    montRegular,
    6.5,
    148,
    4,
    '#6A665E',
    20,
    106,
    2,
  );

  // ==========================================================
  // 8. ARTIST SIGNATURE PNG
  // ==========================================================
  //
  // Storage: signatures/artist_${id}_sign.png
  // Visible ink bounds auto-trimmed from transparent PNG padding.
  // Box: X=22 mm, topY=158 mm, 30 × 10 mm.
  // Visible ink finishes 1.5 pt above the 168 mm signature rule.
  // The source PNG remains unchanged and keeps its aspect ratio.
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
      await drawPngVisibleBoundsInBox(pdfDoc, page, signature.bytes, {
        xMm: 22,
        topMm: 158,
        widthMm: 30,
        heightMm: 10,
        bottomGapPt: 0,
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
      y: pdfY(160),
      size: signatureFontSize,
      font: cormorantItalic,
      color: colorFromHex('#231F1E'),
    });
  }

  // ==========================================================
  // 8. ARTIST NAME
  // ==========================================================
  //
  // Montserrat Bold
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
  drawTrackedAtCenterX(page, 'Authorized Artist', montRegular, 6.5, 175, '#5A5852', 0, 34, 37);

  // ==========================================================
  // RIGHT CO-FOUNDERS SIGNATURE BLOCK
  // ==========================================================
  const founderAsset = await downloadStorageAsset(supabase, [
    'signatures/cofounders_sign.png',
    'signatures/co_founders_sign.png',
    'signatures/cofounder_sign.png',
    'signatures/artiste_cofounders_sign.png',
    'templates/cofounders_sign.png',
  ]);
  let founderSignatureEmbedded = false;
  if (founderAsset?.bytes?.length) {
    try {
      // Keep all visible ink inside the right 34 mm signature block. The source
      // signature canvas may be 42 mm wide at X=90 mm, with transparent left
      // padding over the reserved seal edge.
      await drawPngVisibleBoundsInBox(pdfDoc, page, founderAsset.bytes, {
        xMm: 94,
        topMm: 154,
        widthMm: 34,
        heightMm: 14,
        bottomGapPt: 0,
      });
      founderSignatureEmbedded = true;
    } catch (error) {
      console.warn('Co-Founders signature asset could not be embedded:', error?.message || error);
    }
  }
  if (!founderSignatureEmbedded) {
    const founderMark = 'Artiste™';
    const founderSize = 15;
    const founderWidth = cormorantItalic.widthOfTextAtSize(founderMark, founderSize);
    page.drawText(founderMark, {
      x: mm(111) - founderWidth / 2,
      y: pdfY(164),
      size: founderSize,
      font: cormorantItalic,
      color: colorFromHex('#231F1E'),
    });
  }

  const signatureRuleY = PAGE_HEIGHT_PT - mm(168);
  const signatureRuleColor = colorFromHex('#231F1E');
  page.drawLine({ start: { x: mm(20), y: signatureRuleY }, end: { x: mm(54), y: signatureRuleY }, thickness: 1, color: signatureRuleColor });
  page.drawLine({ start: { x: mm(94), y: signatureRuleY }, end: { x: mm(128), y: signatureRuleY }, thickness: 1, color: signatureRuleColor });
  drawTrackedAtCenterX(page, 'Co-Founders, ARTISTE ™', montBold, 7.5, 171, '#231F1E', 0, 34, 111);
  drawTrackedAtCenterX(page, 'The Indian Art House', montRegular, 6.5, 175, '#5A5852', 0, 34, 111);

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
