import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { isArtOAddaSessionRequest } from '@/lib/art-o-adda-session';
import { registerArtOAddaStudioPickup } from '@/lib/art-o-adda-pickup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!isArtOAddaSessionRequest(request)) return NextResponse.json({ error: 'Unlock the Art O Adda portal first.' }, { status: 401 });
  try {
    const supabase = requireServiceRole();
    const { data, error } = await supabase.from('photography_global_settings').select('art_o_adda_studio_pickup').eq('id', 1).maybeSingle();
    if (error) throw error;
    return NextResponse.json({ pickup: data?.art_o_adda_studio_pickup || {} }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load the Art O Adda studio address.' }, { status: 500 });
  }
}

export async function POST(request) {
  if (!isArtOAddaSessionRequest(request)) return NextResponse.json({ error: 'Unlock the Art O Adda portal first.' }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    const pickup = await registerArtOAddaStudioPickup(body.pickup || body);
    const supabase = requireServiceRole();
    const { error } = await supabase.from('photography_global_settings').upsert({ id: 1, art_o_adda_studio_pickup: pickup }, { onConflict: 'id' });
    if (error) throw error;
    return NextResponse.json({ ok: true, pickup, message: pickup.shiprocket_fallback_used ? 'Studio pickup details saved. Shiprocket registration will use its configured fallback until credentials or the pickup endpoint are available.' : 'Art O Adda studio pickup address saved and registered with Shiprocket.' });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not save the Art O Adda studio address.' }, { status: 400 });
  }
}
