import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const headers = { 'Cache-Control': 'no-store, no-cache, max-age=0, must-revalidate' };

/** Public announcement projection; never exposes private Host settings. */
export async function GET() {
  try {
    const supabase = requireServiceRole();
    const { data, error } = await supabase.from('photography_global_settings')
      .select('occasion_banner_enabled,occasion_banner_message,occasion_banner_starts_at,occasion_banner_ends_at,occasion_banner_scroll_duration_seconds')
      .eq('id', 1).maybeSingle();
    if (error) throw error;
    const settings = data || {};
    return NextResponse.json({
      enabled: Boolean(settings.occasion_banner_enabled),
      message: String(settings.occasion_banner_message || '').trim().slice(0, 220),
      start_at: settings.occasion_banner_starts_at || null,
      end_at: settings.occasion_banner_ends_at || null,
      scroll_duration_seconds: [24, 14, 11, 7].includes(Number(settings.occasion_banner_scroll_duration_seconds)) ? Number(settings.occasion_banner_scroll_duration_seconds) : 14,
    }, { headers });
  } catch (error) {
    console.error('Public announcement banner read failed:', error?.message || error);
    return NextResponse.json({ error: 'Announcement temporarily unavailable.' }, { status: 503, headers });
  }
}
