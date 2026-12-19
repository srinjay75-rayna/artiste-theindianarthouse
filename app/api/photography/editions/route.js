import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
export async function GET(request) {
  try {
    const paintingId = String(new URL(request.url).searchParams.get('paintingId') || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) return NextResponse.json({ error: 'A valid artwork ID is required.' }, { status: 400 });
    const supabase = requireServiceRole();
    const [{ data, error }, { data: gradeFive, error: gradeFiveError }] = await Promise.all([
      supabase.from('photography_editions')
        .select('grade,edition_limit,sold_count')
        .eq('painting_id', paintingId)
        .gte('grade', 1)
        .lte('grade', 4)
        .order('grade'),
      supabase.from('photography_grade5_v23_editions')
        .select('edition_limit,sold_count')
        .eq('painting_id', paintingId)
        .maybeSingle(),
    ]);
    if (error) throw error;
    if (gradeFiveError) throw gradeFiveError;
    const editions = (data || []).map((row) => ({
      ...row,
      remaining_copies: Math.max(0, Number(row.edition_limit || 0) - Number(row.sold_count || 0)),
    }));
    if (gradeFive) editions.push({
      grade: 5,
      edition_limit: gradeFive.edition_limit,
      sold_count: gradeFive.sold_count,
      remaining_copies: Math.max(0, Number(gradeFive.edition_limit || 0) - Number(gradeFive.sold_count || 0)),
    });
    return NextResponse.json({
      editions,
      total_remaining: editions.reduce((sum, row) => sum + row.remaining_copies, 0),
      grade_breakdown: [1, 2, 3, 4].map((grade) => editions.find((row) => Number(row.grade) === grade)?.remaining_copies || 0),
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load edition availability.' }, { status: 500 });
  }
}
