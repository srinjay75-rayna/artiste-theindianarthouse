import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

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

// The manual specifies the top of the Canva text box, while pdf-lib needs a baseline.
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
      return await pdfDoc.embedFont(staticFontBytes, { subset: true });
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
      return await pdfDoc.embedFont(asset.bytes, { subset: true });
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

function canvaTrackingPt(fontSizePt, canvaSpacing) {
  return (Number(canvaSpacing) / 1000) * Number(fontSizePt);
}

function trackedTextWidth(text, font, fontSizePt, canvaSpacing) {
  const characters = Array.from(sanitizeRenderedText(text));
  const trackingPt = canvaTrackingPt(fontSizePt, canvaSpacing);
  const glyphWidth = characters.reduce(
    (total, character) => total + font.widthOfTextAtSize(character, fontSizePt),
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
  const minSize = Math.max(4.5, Number(minimumFontSizePt) || 4.5);
  const maxWidthPt = mm(maxWidthMm);
  let trackingPt = canvaTrackingPt(finalSize, canvaSpacing);

  const measureAtSize = (candidateSize) => {
    const candidateTracking = canvaTrackingPt(candidateSize, canvaSpacing);
    const glyphWidth = characters.reduce(
      (total, character) => total + font.widthOfTextAtSize(character, candidateSize),
      0,
    );
    return glyphWidth + Math.max(0, characters.length - 1) * candidateTracking;
  };

  // Preserve the specified size whenever the line fits; reduce only when MaxW
  // requires it. Canva tracking is recalculated with every candidate size.
  let totalWidth = measureAtSize(finalSize);
  while (maxWidthPt > 0 && totalWidth > maxWidthPt && finalSize > minSize) {
    finalSize = Math.max(minSize, Math.round((finalSize - 0.1) * 100) / 100);
    totalWidth = measureAtSize(finalSize);
  }

  trackingPt = canvaTrackingPt(finalSize, canvaSpacing);
  let cursorX = (PAGE_WIDTH_PT - totalWidth) / 2;
  const baselineY = pdfY(topY_mm, finalSize);
  const color = colorFromHex(colorHex);

  characters.forEach((character, index) => {
    const characterWidth = font.widthOfTextAtSize(character, finalSize);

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
    if (index < characters.length - 1) cursorX += trackingPt;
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
    const tracking = canvaTrackingPt(candidateSize, canvaSpacing);
    const glyphWidth = characters.reduce(
      (total, character) => total + font.widthOfTextAtSize(character, candidateSize),
      0,
    );
    return glyphWidth + Math.max(0, characters.length - 1) * tracking;
  };

  let totalWidth = measureAtSize(finalSize);
  while (maxWidthPt > 0 && totalWidth > maxWidthPt && finalSize > 4.5) {
    finalSize = Math.max(4.5, Math.round((finalSize - 0.1) * 100) / 100);
    totalWidth = measureAtSize(finalSize);
  }

  const trackingPt = canvaTrackingPt(finalSize, canvaSpacing);
  let cursorX = centerXPt - totalWidth / 2;
  const baselineY = pdfY(topY_mm, finalSize);
  const color = colorFromHex(colorHex);

  characters.forEach((character, index) => {
    const characterWidth = font.widthOfTextAtSize(character, finalSize);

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
    if (index < characters.length - 1) cursorX += trackingPt;
  });
}

/** Draws two differently styled runs as one horizontally centered line. */
function drawMixedCentered(
  page,
  firstText,
  firstFont,
  firstSizePt,
  firstColorHex,
  secondText,
  secondFont,
  secondSizePt,
  secondColorHex,
  topY_mm,
  maxWidthMm,
) {
  // Preserve the first run's intentional trailing space so the wordmark
  // follows it immediately without losing the designed inter-word gap.
  const first = String(firstText ?? '')
    .replace(/\u00AE/g, '')
    .replace(/[\[\]]/g, '')
    .replace(/_+/g, ' ')
    .replace(/[\r\n\t]+/g, ' ');
  const second = sanitizeRenderedText(secondText);

  if (!first && !second) return;

  const firstWidth = first
    ? firstFont.widthOfTextAtSize(first, firstSizePt)
    : 0;
  const secondWidth = second
    ? secondFont.widthOfTextAtSize(second, secondSizePt)
    : 0;
  const totalWidth = firstWidth + secondWidth;
  const maxWidthPt = mm(maxWidthMm);

  // Keep the specified font sizes. Center the measured combined phrase.
  // Both runs share the first run's baseline to form one typographic line.
  const startX = (PAGE_WIDTH_PT - totalWidth) / 2;
  const baselineY = pdfY(topY_mm, firstSizePt);

  if (maxWidthPt > 0 && totalWidth > maxWidthPt) {
    console.warn(
      `COA mixed artist credit exceeds its ${maxWidthMm} mm maximum width.`,
    );
  }

  if (first) {
    page.drawText(first, {
      x: startX,
      y: baselineY,
      size: firstSizePt,
      font: firstFont,
      color: colorFromHex(firstColorHex),
    });
  }

  if (second) {
    page.drawText(second, {
      x: startX + firstWidth,
      y: baselineY,
      size: secondSizePt,
      font: secondFont,
      color: colorFromHex(secondColorHex),
    });
  }
}

function drawMask(page, topY_mm, heightMm) {
  // Intentionally empty. The supplied master shell is already clean.
  // Never paint over the artwork, printed copy, signature lines, or seal zone.
}

async function embedShell(pdfDoc, page, supabase) {
  const shell = await downloadStorageAsset(
    supabase,
    ['templates/master_coa_shell.png', 'master_coa_shell.png'],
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

  const heading = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  page.drawText('ARTISTE • THE INDIAN ART HOUSE', {
    x: mm(19),
    y: pdfY(34, 8),
    size: 8,
    font: heading,
    color: rgb(0.60, 0.45, 0.24),
  });

  return false;
}

function formatIssueDate(value) {
  const date = value ? new Date(value) : new Date();
  const valid = Number.isFinite(date.getTime()) ? date : new Date();
  return cleanVariable(
    new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    }).format(valid).toUpperCase(),
  );
}

function extractArtworkYear(item, order) {
  const explicit = cleanVariable(
    item.artwork_year || item.year || item.creation_year || item.created_year,
  );
  if (explicit) return explicit;

  const date = item.created_at || order.paid_at || order.created_at;
  return date && Number.isFinite(new Date(date).getTime())
    ? String(new Date(date).getFullYear())
    : '';
}

export async function buildCoaPdf(supabase, details = {}) {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  pdfDoc.setTitle(
    `Certificate of Authenticity • ${cleanVariable(details.serial_no)}`,
  );
  pdfDoc.setAuthor('Artiste • The Indian Art House');
  pdfDoc.setSubject('Fine-Art Photography Certificate of Authenticity');
  pdfDoc.setCreator('Artiste COA Generator');

  const page = pdfDoc.addPage([PAGE_WIDTH_PT, PAGE_HEIGHT_PT]);
  await embedShell(pdfDoc, page, supabase);

  // Keep the master shell unchanged; these calls deliberately draw nothing.
  drawMask(page, 71, 6);
  drawMask(page, 90, 44);
  drawMask(page, 170, 5);

  const [montSemi, montBold, montRegular, cormorantBold, cormorantItalic] =
    await Promise.all([
      embedFont(pdfDoc, supabase, 'Montserrat-SemiBold.ttf', StandardFonts.Helvetica),
      embedFont(pdfDoc, supabase, 'Montserrat-Bold.ttf', StandardFonts.HelveticaBold),
      embedFont(pdfDoc, supabase, 'Montserrat-Regular.ttf', StandardFonts.Helvetica),
      embedFont(pdfDoc, supabase, 'CormorantGaramond-Bold.ttf', StandardFonts.TimesRomanBold),
      embedFont(pdfDoc, supabase, 'CormorantGaramond-Italic.ttf', StandardFonts.TimesRomanItalic),
    ]);

  const serial = cleanVariable(
    details.serial_no || details.coa_serial || details.certificate_id,
  );
  const issueDate = formatIssueDate(details.issued_at || details.paid_at);
  const collectorName = cleanVariable(
    details.collector_name || details.buyer_name || 'Artiste Collector',
  );
  const title = cleanVariable(
    details.artwork_title || details.title || 'Fine-Art Photograph',
  );
  const year = extractArtworkYear(
    details.item || details,
    details.order || details,
  );
  const artistName = cleanVariable(details.artist_name || 'Artiste Artist');
  const editionNumber = cleanVariable(details.edition_number || '1');
  const editionCap = cleanVariable(
    details.edition_total || details.edition_cap || '30',
  );
  const size = cleanVariable(
    details.size || details.edition_size || details.dimensions || '12 × 18',
  );
  const substrate = cleanVariable(
    details.substrate || details.substrate_specs || 'Hahnemühle archival fine-art substrate',
  );

  // 1. ARCHIVE SERIAL & DATE
  // Montserrat SemiBold, 7 pt, Canva spacing 150 = 1.05 pt at 7 pt.
  drawTrackedCentered(
    page,
    `ARCHIVE NO. ${serial} • ${issueDate}`,
    montSemi,
    7,
    74,
    '#6E5D38',
    150,
    128,
  );

  // 2. COLLECTOR DEDICATION
  // The master shell already contains "Private Collection of".
  // Draw only the collector's name beneath that printed label.
  drawTrackedCentered(
    page,
    `${collectorName}.`,
    cormorantItalic,
    10,
    89.5,
    '#231F1E',
    0,
    108,
  );

  // 3. ARTWORK TITLE & YEAR
  // The specified 12 pt size is retained unless the measured line exceeds
  // 112 mm; in that case use the manual's 10 pt fallback size.
  const artworkTitleText = `${title.toUpperCase()}, ${year}`;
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

  // 4. ARTIST & HOUSE CREDIT
  // Cormorant Italic artist credit followed by a bold Montserrat wordmark.
  // Both runs share one baseline and are centered as a combined phrase.
  drawMixedCentered(
    page,
    `By ${artistName} • Represented by `,
    cormorantItalic,
    9.5,
    '#4A4A45',
    'ARTISTE ™',
    montBold,
    7.5,
    '#231F1E',
    113,
    112,
  );

  // 5. EDITION & DIMENSIONS
  // Montserrat Bold, 7.5 pt, Canva spacing 160 = 1.2 pt at 7.5 pt.
  drawTrackedCentered(
    page,
    `LIMITED EDITION ${editionNumber} OF ${editionCap} • ${size} INCHES`,
    montBold,
    7.5,
    122,
    '#B88746',
    160,
    116,
  );

  // 6. ARCHIVAL SUBSTRATE SPECIFICATION
  // Montserrat Regular, 7 pt, Canva spacing 40 = 0.28 pt at 7 pt.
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

  // 7. ARTIST SIGNATURE PNG
  // Preserve the image aspect ratio inside X=22 mm, topY=158 mm, 30 x 10 mm.
  const signaturePath = normalizeStoragePath(
    details.signature_storage_path || (
      details.artist_id
        ? `signatures/artist_${details.artist_id}_sign.png`
        : ''
    ),
  );
  const signature = signaturePath
    ? await downloadStorageAsset(supabase, [signaturePath])
    : null;

  if (signature?.bytes?.length) {
    try {
      const image = await pdfDoc.embedPng(signature.bytes);
      const boxX = mm(22);
      const boxTopY = mm(158);
      const boxW = mm(30);
      const boxH = mm(10);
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
    } catch (error) {
      console.warn(
        'Artist COA signature PNG could not be embedded:',
        error?.message || error,
      );
    }
  }

  // 8. ARTIST NAME
  // Center X=37 mm, maximum width 34 mm, topY=171.6 mm.
  drawTrackedAtCenterX(
    page,
    artistName,
    montBold,
    7.5,
    171.6,
    '#231F1E',
    0,
    34,
    37,
  );

  // 9. GOLD-FOIL SEAL ZONE
  // X=54–94 mm remains entirely untouched for the physical 30 mm sticker.
  return Buffer.from(await pdfDoc.save());
}

export async function generateAndStoreOrderCoa(supabase, order, item) {
  const serial = cleanVariable(item?.coa_serial || item?.certificate_id);
  if (!serial) {
    throw new Error(
      'The confirmed photography order has no reserved COA serial number.',
    );
  }

  const { data: existing, error: existingError } = await supabase
    .from('certificates')
    .select('*')
    .eq('order_id', order.id)
    .eq('order_item_id', item.id)
    .maybeSingle();

  if (existingError) throw existingError;

  if (existing?.storage_path) {
    const { data: existingPdf, error: downloadError } = await supabase.storage
      .from(COA_STORAGE_BUCKET)
      .download(existing.storage_path);

    if (!downloadError && existingPdf) {
      return {
        certificate: existing,
        bytes: Buffer.from(await existingPdf.arrayBuffer()),
      };
    }
  }

  let artist = null;

  if (item.artist_id) {
    const { data, error } = await supabase
      .from('artists')
      .select('id,artist_name,signature_storage_path')
      .eq('id', item.artist_id)
      .maybeSingle();

    if (error) throw error;
    artist = data || null;
  }

  const detail = {
    serial_no: serial,
    issued_at: order.paid_at || new Date().toISOString(),
    paid_at: order.paid_at,
    collector_name: order.customer_name || order.buyer_name || '',
    collector_email: order.customer_email || order.buyer_email || '',
    artwork_title: item.title || item.painting_title || 'Fine-Art Photograph',
    artist_name: item.artist_name || artist?.artist_name || 'Artiste Artist',
    artist_id: item.artist_id || null,
    signature_storage_path:
      artist?.signature_storage_path || (
        item.artist_id
          ? `signatures/artist_${item.artist_id}_sign.png`
          : ''
      ),
    edition_number: item.edition_number,
    edition_total: item.edition_total || item.edition_limit,
    size: item.edition_size || item.dimensions || '',
    substrate:
      item.substrate_specs || item.medium || 'Hahnemühle archival fine-art substrate',
    item,
    order,
  };

  const bytes = await buildCoaPdf(supabase, detail);
  const storagePath = `issued/COA-${safePathPart(serial)}.pdf`;

  const { error: uploadError } = await supabase.storage
    .from(COA_STORAGE_BUCKET)
    .upload(storagePath, bytes, {
      contentType: 'application/pdf',
      cacheControl: '31536000',
      upsert: true,
    });

  if (uploadError) throw uploadError;

  const { data: certificate, error: saveError } = await supabase
    .from('certificates')
    .upsert({
      order_id: order.id,
      order_item_id: item.id,
      artist_id: item.artist_id || null,
      serial_no: serial,
      storage_path: storagePath,
      collector_name: detail.collector_name,
      collector_email: detail.collector_email,
      artwork_title: detail.artwork_title,
      artist_name: detail.artist_name,
      edition_number: Number(item.edition_number || 1),
      edition_total: Number(item.edition_total || item.edition_limit || 30),
      substrate: detail.substrate,
      issued_at: detail.issued_at,
    }, { onConflict: 'order_id,order_item_id' })
    .select('*')
    .single();

  if (saveError) throw saveError;

  return { certificate, bytes };
}
