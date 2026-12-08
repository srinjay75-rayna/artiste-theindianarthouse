import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function findCurrentArtist(supabase, user) {
  const role = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
  let { data: artist, error } = await supabase.from('artists')
    .select('id,user_id,creator_role,is_approved,is_suspended,is_founding_artist,signature_storage_path')
    .eq('user_id', user.id).eq('creator_role', role).maybeSingle();
  if (!artist && role === 'Painter' && !error) {
    const legacy = await supabase.from('artists').select('id,user_id,creator_role,is_approved,is_suspended,is_founding_artist,signature_storage_path')
      .eq('user_id', user.id).is('creator_role', null).maybeSingle();
    artist = legacy.data || null;
    error = legacy.error;
  }
  if (error) throw error;
  return artist;
}

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await findCurrentArtist(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Artist profile not found.' }, { status: 404 });
    if (artist.creator_role !== 'Photographer') return NextResponse.json({ error: 'Certificates of Authenticity are issued only for Fine-Art Photography.' }, { status: 403 });
    if (artist.is_suspended || !(await isArtistFoundingApproved(supabase, artist))) {
      return NextResponse.json({ error: 'Signature upload is available after Artist Studio approval.' }, { status: 403 });
    }

    const form = await request.formData();
    const signature = form.get('signature');
    if (!signature || typeof signature.arrayBuffer !== 'function' || signature.type !== 'image/png' || signature.size < 100 || signature.size > 5 * 1024 * 1024) {
      return NextResponse.json({ error: 'Upload the transparent PNG signature image (maximum 5 MB).' }, { status: 400 });
    }
    const bytes = Buffer.from(await signature.arrayBuffer());
    if (bytes.length < 8 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      return NextResponse.json({ error: 'The signature file is not a valid PNG image.' }, { status: 400 });
    }

    const storagePath = `signatures/artist_${artist.id}_sign.png`;
    const { error: uploadError } = await supabase.storage.from('coa-assets').upload(storagePath, bytes, {
      contentType: 'image/png',
      cacheControl: '31536000',
      upsert: true,
    });
    if (uploadError) throw uploadError;

    const { error: updateError } = await supabase.from('artists')
      .update({ signature_storage_path: storagePath, updated_at: new Date().toISOString() })
      .eq('id', artist.id).eq('user_id', user.id);
    if (updateError) throw updateError;
    const { data: signedPreview } = await supabase.storage.from('coa-assets').createSignedUrl(storagePath, 60 * 60);
    return NextResponse.json({ ok: true, signature_storage_path: storagePath, signature_preview_url: signedPreview?.signedUrl || '', message: 'Your transparent signature has been saved for Certificates of Authenticity.' });
  } catch (error) {
    console.error('Artist COA signature upload failed:', error?.message || error);
    return NextResponse.json({ error: error.message || 'Could not save the Artist signature.' }, { status: 400 });
  }
}

export async function DELETE(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await findCurrentArtist(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Artist profile not found.' }, { status: 404 });
    if (artist.creator_role !== 'Photographer') return NextResponse.json({ error: 'Certificates of Authenticity are issued only for Fine-Art Photography.' }, { status: 403 });
    if (artist.signature_storage_path) {
      const { error: removeError } = await supabase.storage.from('coa-assets').remove([artist.signature_storage_path]);
      if (removeError) throw removeError;
    }
    const { error: updateError } = await supabase.from('artists').update({ signature_storage_path: '', updated_at: new Date().toISOString() }).eq('id', artist.id).eq('user_id', user.id);
    if (updateError) throw updateError;
    return NextResponse.json({ ok: true, signature_storage_path: '', signature_preview_url: '', message: 'Your saved signature has been deleted.' });
  } catch (error) {
    console.error('Artist COA signature delete failed:', error?.message || error);
    return NextResponse.json({ error: error.message || 'Could not delete the Artist signature.' }, { status: 400 });
  }
}
