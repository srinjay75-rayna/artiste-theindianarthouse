import { NextResponse } from 'next/server';
import siteConfig from '@/lib/siteConfig';
import { getPublicServerSupabaseClient } from '@/lib/supabase';
import { formatIndianPhone, normaliseIndianPhone } from '@/lib/india-address';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const fallback = normaliseIndianPhone(siteConfig.phoneNumber);
  try {
    const supabase = getPublicServerSupabaseClient();
    const { data, error } = await supabase.from('photography_global_settings')
      .select('support_phone,secondary_support_phone')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    const candidates = [data?.support_phone || fallback, data?.secondary_support_phone || ''];
    const supportPhones = [...new Set(candidates.map((value) => normaliseIndianPhone(value)).filter((value) => /^[6-9]\d{9}$/.test(value)))];
    return NextResponse.json({ support_phones: (supportPhones.length ? supportPhones : [fallback]).map(formatIndianPhone) }, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    console.warn('Public Host Support contacts are temporarily unavailable:', error?.message || error);
    return NextResponse.json({ support_phones: [formatIndianPhone(fallback)] }, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  }
}
