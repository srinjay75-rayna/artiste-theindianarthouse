import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const supabase = requireServiceRole();
    const { data, error } = await supabase.from('photography_global_settings')
      .select('occasion_banner_message,occasion_banner_starts_at,occasion_banner_ends_at,occasion_banner_enabled')
      .eq('id', 1).maybeSingle();
    if (error) throw error;
    if (!data?.occasion_banner_enabled || !String(data.occasion_banner_message || '').trim()) {
      return NextResponse.json({ active: false }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
    }
    const now = Date.now();
    const start = data.occasion_banner_starts_at ? new Date(data.occasion_banner_starts_at).getTime() : null;
    const end = data.occasion_banner_ends_at ? new Date(data.occasion_banner_ends_at).getTime() : null;
    if ((start !== null && (!Number.isFinite(start) || now < start)) || (end !== null && (!Number.isFinite(end) || now > end))) {
      return NextResponse.json({ active: false }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
    }
    return NextResponse.json({ active: true, message: String(data.occasion_banner_message).slice(0, 220) }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Occasion banner settings unavailable:', error.message);
    return NextResponse.json({ active: false }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  }
}
