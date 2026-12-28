import { PAINTING_DISPLAY_VERSION } from '@/lib/painting-window';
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
      let manual;
      if (body.bounds) {
        const {xmin,ymin,xmax,ymax} = body.bounds;
        if (!imageUrl || ![xmin,ymin,xmax,ymax].every(n=>Number.isInteger(n) && n>=0 && n<=1000)
          || xmax-xmin<50 || ymax-ymin<50) throw new Error('Invalid crop bounds.');
        manual = {xmin,ymin,xmax,ymax,version:2,displayVersion:PAINTING_DISPLAY_VERSION,manual:true};
      }
      const cleanCropBox = await detectAndSaveCleanCropBox(supabase, paintingId, imageUrl, {manual, retry:body.retry === true});
      return NextResponse.json({ ok: true, paintingId, clean_crop_box: cleanCropBox });
    }
    if (!imageUrl || !isTrustedImageUrl(imageUrl)) {
      return NextResponse.json({ error: 'Supply a paintingId, or a trusted Supabase imageUrl.' }, { status: 400 });
    }
    const cleanCropBox = await detectArtworkBoundingBox(imageUrl);
    return NextResponse.json({ ok: true, clean_crop_box: cleanCropBox });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Local artwork isolation failed.' }, { status: 400 });
  }
}
