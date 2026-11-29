import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';
import {
  buildPhotographerPayoutPreview,
  maximumGradeOneArtistFee,
  validateGradeOneArtistFee,
} from '@/lib/pricingEngine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function loadPhotographer(supabase, user) {
  const { data, error } = await supabase.from('artists')
    .select('id,creator_role,experience_years_15_plus,grade_1_artist_fee')
    .eq('user_id', user.id)
    .eq('creator_role', 'Photographer')
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function GET(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await loadPhotographer(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Photographer studio not found.' }, { status: 404 });

    const experienceYears15Plus = Boolean(artist.experience_years_15_plus);
    const maximumFee = maximumGradeOneArtistFee(experienceYears15Plus);
    const requestedFee = new URL(request.url).searchParams.get('grade_1_artist_fee');
    let payouts = [];
    if (requestedFee !== null && requestedFee !== '') {
      const fee = validateGradeOneArtistFee(requestedFee, experienceYears15Plus);
      const amounts = buildPhotographerPayoutPreview(fee);
      payouts = amounts.map((entry, index) => ({
        grade: entry.grade,
        label: PHOTOGRAPHY_GRADES[index].label,
        name: PHOTOGRAPHY_GRADES[index].name,
        size: PHOTOGRAPHY_GRADES[index].size,
        edition: PHOTOGRAPHY_GRADES[index].edition,
        artist_payout: entry.artist_payout,
      }));
    }
    return NextResponse.json({
      experience_years_15_plus: experienceYears15Plus,
      minimum_grade_1_artist_fee: 1000,
      maximum_grade_1_artist_fee: maximumFee,
      payouts,
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load photographer payout preview.' }, { status: 400 });
  }
}

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const body = await request.json();
    if (typeof body.experience_years_15_plus !== 'boolean') {
      return NextResponse.json({ error: 'Choose Under 15 Years or 15 Years or More.' }, { status: 400 });
    }
    const supabase = requireServiceRole();
    const artist = await loadPhotographer(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Photographer studio not found.' }, { status: 404 });
    const gradeOneArtistFee = validateGradeOneArtistFee(
      body.grade_1_artist_fee ?? artist.grade_1_artist_fee ?? 1000,
      body.experience_years_15_plus,
    );
    const { data, error } = await supabase.from('artists')
      .update({
        experience_years_15_plus: body.experience_years_15_plus,
        grade_1_artist_fee: gradeOneArtistFee,
      })
      .eq('id', artist.id)
      .select('id,experience_years_15_plus,grade_1_artist_fee')
      .single();
    if (error) throw error;
    return NextResponse.json({
      experience_years_15_plus: Boolean(data.experience_years_15_plus),
      grade_1_artist_fee: Number(data.grade_1_artist_fee),
      maximum_grade_1_artist_fee: maximumGradeOneArtistFee(Boolean(data.experience_years_15_plus)),
      message: 'Your professional photography experience has been saved.',
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not save your photography experience.' }, { status: 400 });
  }
}
