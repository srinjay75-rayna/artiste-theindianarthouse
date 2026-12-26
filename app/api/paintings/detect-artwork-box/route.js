import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { detectAndSaveCleanCropBox, detectArtworkBoundingBox } from '@/lib/clean-crop-box';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isTrustedImageUrl(value) {
  try {
    const parsed = new URL(String(value || ''));
    const configured = new URL(String(process.env.NEXT_PUBLIC_SUPABASE_URL || ''));
    return parsed.protocol === 'https:' && parsed.hostname === configured.hostname;
  } catch {
    return false;
  }
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401 });
  try {
    const body = await request.json();
    const supabase = requireServiceRole();
    const paintingId = String(body?.paintingId || '').trim();
    const imageUrl = String(body?.imageUrl || '').trim();
    if (paintingId) {
      const cleanCropBox = await detectAndSaveCleanCropBox(supabase, paintingId, imageUrl);
      return NextResponse.json({ ok: true, paintingId, clean_crop_box: cleanCropBox });
    }
    if (!imageUrl || !isTrustedImageUrl(imageUrl)) {
      return NextResponse.json({ error: 'Supply a paintingId, or a trusted Supabase imageUrl.' }, { status: 400 });
    }
    const cleanCropBox = await detectArtworkBoundingBox(imageUrl);
    return NextResponse.json({ ok: true, clean_crop_box: cleanCropBox });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'AI artwork isolation failed.' }, { status: 400 });
  }
}
