import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { calculatePhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const paintingId = String(new URL(request.url).searchParams.get('paintingId') || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) {
      return NextResponse.json({ error: 'A valid photography artwork ID is required.' }, { status: 400 });
    }
    const supabase = requireServiceRole();
    const { data: painting, error } = await supabase.from('paintings')
      .select('id,artist_id,category,is_approved,artist_fee_grade_1,grade_1_artist_fee')
      .eq('id', paintingId)
      .eq('category', 'Photography')
      .eq('is_approved', true)
      .maybeSingle();
    if (error) throw error;
    if (!painting) return NextResponse.json({ error: 'This photography edition is not available.' }, { status: 404 });

    // Prefer the existing live fee column for legacy artwork records. New V22.1
    // listings save the same fee in both columns for backwards compatibility.
    let experienceYears15Plus = false;
    let artist = null;
    if (painting.artist_id) {
      const { data, error: artistError } = await supabase.from('artists')
        .select('experience_years_15_plus,grade_1_artist_fee')
        .eq('id', painting.artist_id)
        .maybeSingle();
      if (artistError) throw artistError;
      artist = data || null;
      experienceYears15Plus = Boolean(artist?.experience_years_15_plus);
    }
    const fee = validateGradeOneArtistFee(artist?.grade_1_artist_fee ?? painting.grade_1_artist_fee ?? painting.artist_fee_grade_1 ?? 1000, experienceYears15Plus);
    const prices = calculatePhotographyPricing(fee).map(({ grade, collector_price }) => ({
      grade,
      collector_price,
    }));
    return NextResponse.json({ prices }, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    console.error('Photography price calculation failed:', error.message);
    return NextResponse.json({ error: 'Photography edition prices are temporarily unavailable.' }, { status: 500 });
  }
}
