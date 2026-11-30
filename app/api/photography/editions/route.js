import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
export async function GET(request) {
  try {
    const paintingId = String(new URL(request.url).searchParams.get('paintingId') || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) return NextResponse.json({ error: 'A valid artwork ID is required.' }, { status: 400 });
    const supabase = requireServiceRole();
    const [{ data, error }, { data: sovereign, error: sovereignError }] = await Promise.all([
      supabase.from('photography_editions').select('grade,edition_limit,sold_count').eq('painting_id', paintingId).order('grade'),
      supabase.from('photography_grade5_v23_editions').select('edition_limit,sold_count').eq('painting_id', paintingId).maybeSingle(),
    ]);
    if (error) throw error;
    if (sovereignError) throw sovereignError;
    const editions = [...(data || [])];
    if (sovereign) editions.push({ grade: 5, edition_limit: 1, sold_count: Math.min(1, Number(sovereign.sold_count || 0)) });
    return NextResponse.json({ editions }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load edition availability.' }, { status: 500 });
  }
}
