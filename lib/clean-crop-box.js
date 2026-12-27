import 'server-only';

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

function normalizeCropBox(raw) {
  let value = raw;

  // Gemini may return a single-item wrapper around either an object or an array.
  while (
    Array.isArray(value) &&
    value.length === 1 &&
    value[0] !== null &&
    typeof value[0] === 'object'
  ) {
    value = value[0];
  }

  let coordinates;

  if (Array.isArray(value)) {
    coordinates = value;
  } else if (value && typeof value === 'object') {
    if (Array.isArray(value.box_2d)) {
      coordinates = value.box_2d;
    } else if (Array.isArray(value.bounding_box)) {
      coordinates = value.bounding_box;
    } else {
      coordinates = [value.ymin, value.xmin, value.ymax, value.xmax];
    }
  }

  if (!Array.isArray(coordinates) || coordinates.length !== 4) {
    throw new Error('Invalid artwork bounding box structure.');
  }

  const keys = ['ymin', 'xmin', 'ymax', 'xmax'];
  const box = {};

  for (let index = 0; index < keys.length; index += 1) {
    const rawCoordinate = coordinates[index];
    if (
      rawCoordinate === null ||
      rawCoordinate === undefined ||
      (typeof rawCoordinate === 'string' && rawCoordinate.trim() === '')
    ) {
      throw new Error(`Invalid ${keys[index]} coordinate.`);
    }

    const number = Number(rawCoordinate);
    if (!Number.isFinite(number)) {
      throw new Error(`Invalid ${keys[index]} coordinate.`);
    }

    box[keys[index]] = Math.max(0, Math.min(1000, Math.round(number)));
  }

  if (
    box.ymax - box.ymin < 50 ||
    box.xmax - box.xmin < 50
  ) {
    throw new Error('Artwork bounding box is empty or too small.');
  }

  return box;
}

export async function detectArtworkBoundingBox(imageUrl) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured.');
  const source = String(imageUrl || '').trim();
  if (!/^https:\/\//i.test(source)) throw new Error('A secure artwork image URL is required.');

  const imageResponse = await fetch(source, {
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  if (!imageResponse.ok) throw new Error(`Artwork image download failed (${imageResponse.status}).`);
  const contentType = String(imageResponse.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  // Gemini inlineData accepts JPEG, PNG and WEBP. Keep supported lossless
  // preview types; AVIF and every unknown response type use the JPEG MIME label.
  const mimeType = contentType === 'image/png' || contentType === 'image/webp'
    ? contentType
    : 'image/jpeg';
  const declaredLength = Number(imageResponse.headers.get('content-length') || 0);
  if (declaredLength > 20 * 1024 * 1024) throw new Error('Artwork preview is too large for AI isolation (20 MB maximum).');
  const bytes = Buffer.from(await imageResponse.arrayBuffer());
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('Artwork preview is empty or exceeds the 20 MB limit.');

  const prompt = [
    'You are an image-boundary detector, not an image editor.',
    'Return ONLY the tightest axis-aligned bounding box around the complete physical artwork itself (the painted canvas, board, or paper) in this photograph.',
    'Exclude every surrounding room wall, sofa, furniture, floor, frame display stand, decor, and other background.',
    'Include the entire visible artwork surface and its physical outer canvas/paper edges; do not crop any painted area.',
    'Coordinates must be integers normalized from 0 to 1000 relative to the full input image: ymin, xmin, ymax, xmax.',
    'If the complete painting already fills the photograph cleanly edge-to-edge, return the full-frame coordinates: ymin 0, xmin 0, ymax 1000, xmax 1000.',
    'Do not generate, reconstruct, enhance, retouch, recolor, redraw, or otherwise alter any image pixels.',
  ].join(' ');

  let lastError = null;
  for (const model of ['gemini-3.5-flash-lite', 'gemini-3-flash-preview']) {
    try {
      const geminiResponse = await fetch(`${GEMINI_ENDPOINT}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { mimeType, data: bytes.toString('base64') } },
            ],
          }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 2048,
          },
        }),
      });
      const payload = await geminiResponse.json().catch(() => ({}));
      if (!geminiResponse.ok) {
        throw new Error(payload?.error?.message || `Gemini Vision returned HTTP ${geminiResponse.status}.`);
      }
      const rawText = payload?.candidates?.[0]?.content?.parts
        ?.map((part) => part?.text || '')
        .join('')
        .trim() || '';
      try {
        // Remove markdown fences, then extract the JSON object or array.
        const unfencedText = rawText
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/, '')
          .trim();
        const jsonMatch = unfencedText.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
        const parsed = JSON.parse(jsonMatch ? jsonMatch[1] : unfencedText);
        return normalizeCropBox(parsed);
      } catch {
        throw new Error(
          `Gemini did not return a valid artwork bounding box: ${rawText.slice(0, 140)}`
        );
      }
    } catch (modelError) {
      lastError = modelError;
    }
  }
  throw new Error(lastError?.message || 'Gemini Vision could not detect the artwork bounding box.');
}

export async function detectAndSaveCleanCropBox(supabase, paintingId, imageUrl = '') {
  const id = String(paintingId || '').trim();
  if (!id) throw new Error('A painting ID is required to save the crop coordinates.');
  const { data: painting, error: paintingError } = await supabase.from('paintings')
    .select('id,image_url,category,artist_id,clean_crop_box')
    .eq('id', id)
    .maybeSingle();
  if (paintingError) throw paintingError;
  if (!painting) throw new Error('Painting not found.');
  if (String(painting.category || '').trim().toLowerCase() === 'photography') return null;

  if (painting.artist_id) {
    const { data: artist, error: artistError } = await supabase.from('artists')
      .select('creator_role')
      .eq('id', painting.artist_id)
      .maybeSingle();
    if (artistError) throw artistError;
    if (artist?.creator_role === 'Photographer') return null;
  }

  const targetImageUrl = String(imageUrl || painting.image_url || '').trim();
  if (!targetImageUrl) throw new Error('The painting does not have a master preview URL.');
  const box = await detectArtworkBoundingBox(targetImageUrl);
  const { error: saveError } = await supabase.from('paintings')
    .update({ clean_crop_box: box })
    .eq('id', id);
  if (saveError) throw saveError;
  return box;
}
