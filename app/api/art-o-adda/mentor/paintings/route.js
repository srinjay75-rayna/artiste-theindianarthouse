import { otpHash } from '@/lib/mentor-verification';
import sharp from 'sharp';
import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { isPranabRoyAuthenticated } from '@/lib/pranab-roy-session';
import { PAINTING_UNFRAMED_FORMATS, validatePaintingPresentationOptions } from '@/lib/artist-presentation';
import { calculatePainterParcel, getDefaultPainterPackagingDepth, getDefaultPainterPackagingMethod } from '@/lib/painter-packaging';

export async function POST(request) {
  if (!isPranabRoyAuthenticated(request)) return NextResponse.json({ error: 'Mentor login required.' }, { status: 401 });
  const supabase = requireServiceRole();
  const uploaded = [];
  try {
    const form = await request.formData();
    const field = key => String(form.get(key) || '').trim();
    const name = field('artist_name');
    const email = field('email').toLowerCase();
    const title = field('title');
    const medium = field('medium');
    if (!name || name.length > 100 || !title || title.length > 120 || !medium || medium.length > 120) throw new Error('Enter the exact artist name, painting title and medium.');
    if (!email || (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('Enter a valid artist email.');
    const width = Number(field('width'));
    const height = Number(field('height'));
    if (![width,height].every(n => Number.isFinite(n) && n > 0 && n <= 1000)) throw new Error('Enter dimensions between 0 and 1000 inches.');
    const format = field('format');
    if (!PAINTING_UNFRAMED_FORMATS.includes(format) || format.startsWith('Other')) throw new Error('Choose a painting format.');
    const price = Number(field('price'));
    const presentation = validatePaintingPresentationOptions(null, { price, delivery_format: format, self_packing_cost: field('packing') });
    const method = getDefaultPainterPackagingMethod({ framedStatus: 'Unframed', deliveryFormat: format });
    const parcel = calculatePainterParcel({ artworkWidthIn: width, artworkHeightIn: height, packagingMethod: method, packagingDepthIn: getDefaultPainterPackagingDepth(method) });
    const file = form.get('image');
    if (!file?.size || file.size > 4 * 1024 * 1024) throw new Error('Choose a JPEG, PNG or WebP image up to 4 MB.');
    const bytes = Buffer.from(await file.arrayBuffer());
    const meta = await sharp(bytes).metadata();
    const ext = { jpeg: 'jpg', png: 'png', webp: 'webp' }[meta.format];
    if (!ext) throw new Error('Choose a JPEG, PNG or WebP image.');
    const code = field('otp');
    if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit upload approval code.');
    const approval = await supabase.rpc('consume_email_otp', {
      p_email: email, p_account_type: 'artist', p_purpose: 'mentor_upload',
      p_otp_hash: otpHash({ email, accountType: 'artist', purpose: 'mentor_upload', code }),
    });
    if (approval.error) throw approval.error;
    const resultRow = approval.data?.[0];
    if (!resultRow?.is_valid || resultRow.payload?.artist_name !== name) throw new Error('Request a new upload code for this artist name and email.');
    const id = crypto.randomUUID();
    const path = `mentor/${id}/original.${ext}`;
    const master = `artist-masters/${path}`;
    for (const [bucket, key] of [['artist-masters', master], ['artworks', path]]) {
      const result = await supabase.storage.from(bucket).upload(key, bytes, { contentType: `image/${meta.format}`, upsert: false });
      if (result.error) throw result.error;
      uploaded.push([bucket,key]);
    }
    const url = supabase.storage.from('artworks').getPublicUrl(path).data.publicUrl;
    const result = await supabase.rpc('add_mentor_painting', {
      p_name: name, p_email: email,
      p_work: {
        id, title, medium, price, dimensions: `${width} x ${height} in`,
        artwork_width_in: width, artwork_height_in: height, artwork_width_cm: width * 2.54, artwork_height_cm: height * 2.54,
        weight_kg: parcel.weight_kg, length_cm: parcel.length_cm, breadth_cm: parcel.breadth_cm, height_cm: parcel.height_cm,
        presentation_options: { ...presentation, ...parcel, pickup_origin: 'art_o_adda_studio' },
        delivery_format: format, image_url: url, gallery_images: [url], high_res_storage_path: master, master_storage_paths: [master],
      },
    });
    if (result.error) throw result.error;
    return NextResponse.json({ artistId: result.data });
  } catch (error) {
    await Promise.allSettled(uploaded.map(([bucket,key]) => supabase.storage.from(bucket).remove([key])));
    return NextResponse.json({ error: error.message || 'Upload failed.' }, { status: 400 });
  }
}
