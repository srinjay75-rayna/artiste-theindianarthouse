import 'server-only';
import sharp from 'sharp';
import { findArtworkCorners } from './artwork-edges';
import { detectedBox } from './painting-window';

export async function detectArtworkBoundingBox(imageUrl, targetRatio) {
  const url = new URL(imageUrl);
  if (url.protocol !== 'https:' || url.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin ||
      !url.pathname.startsWith('/storage/v1/object/')) throw new Error('Expected a stored artwork.');
  const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(12000), cache:'no-store'});
  if (!response.ok) throw new Error('Artwork unavailable.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 64*1024*1024) throw new Error('Preview exceeds detector limit.');
    chunks.push(chunk);
  }
  const {data, info} = await sharp(Buffer.concat(chunks), {limitInputPixels:100000000})
    .autoOrient().resize(480,480,{fit:'inside',withoutEnlargement:true})
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
  return detectedBox(findArtworkCorners(data,info.width,info.height,targetRatio));
}

export async function detectAndSaveCleanCropBox(supabase, paintingId, imageUrl = '', {manual, retry = false} = {}) {
  const id = String(paintingId || '').trim();
  if (!id) throw new Error('A painting ID is required to save the crop coordinates.');
  const { data: painting, error: paintingError } = await supabase.from('paintings')
    .select('id,image_url,category,artist_id,clean_crop_box,artwork_width_in,artwork_height_in')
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
  if (painting.image_url !== targetImageUrl) throw new Error('Artwork changed. Refresh the collection.');
  if (!manual && !retry && painting.clean_crop_box?.manual) return painting.clean_crop_box;
  const ratio = Number(painting.artwork_width_in) / Number(painting.artwork_height_in);
  const box = manual || await detectArtworkBoundingBox(targetImageUrl, Number.isFinite(ratio) && ratio > 0 ? ratio : undefined);
  if (!box && retry) throw new Error('No clear boundary. Adjust the edges manually.');
  if (!box) return null;
  let update = supabase.from('paintings')
    .update({ clean_crop_box: box })
    .eq('id', id).eq('image_url',targetImageUrl);
  if (!manual && !retry) update = update.is('clean_crop_box->manual',null);
  const {error:saveError} = await update.select('id').single();
  if (saveError) throw saveError;
  return box;
}
