import { NextResponse } from 'next/server';
import { getPublicServerSupabaseClient } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    const supabase = getPublicServerSupabaseClient();
    const { data, error } = await supabase.from('photography_global_settings')
      .select('art_o_adda_painting_frame_catalogue,art_o_adda_framing_rates').eq('id', 1).maybeSingle();
    if (error) throw error;
    const frames = Array.isArray(data?.art_o_adda_painting_frame_catalogue)
      ? data.art_o_adda_painting_frame_catalogue.filter((frame) => frame && frame.active === true && frame.image_url)
      : [];
    return NextResponse.json({ frames, rates: data?.art_o_adda_framing_rates && typeof data.art_o_adda_framing_rates === 'object' ? data.art_o_adda_framing_rates : {} }, { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load Art O Adda frame choices.' }, { status: 500 });
  }
}
