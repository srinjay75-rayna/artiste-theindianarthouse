import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { ART_O_ADDA_COOKIE, artOAddaPasscodeMatches, createArtOAddaSession, isArtOAddaSessionRequest } from '@/lib/art-o-adda-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json();
    if (!artOAddaPasscodeMatches(body?.passcode)) return NextResponse.json({ error: 'Incorrect Art O Adda access passcode.' }, { status: 401 });
    const response = NextResponse.json({ ok: true });
    response.cookies.set(ART_O_ADDA_COOKIE, createArtOAddaSession(), {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 60 * 60 * 12,
    });
    return response;
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Unable to unlock the collective portal.' }, { status: 400 });
  }
}

export async function GET(request) {
  if (!isArtOAddaSessionRequest(request)) return NextResponse.json({ error: 'Unlock the Art O Adda portal first.' }, { status: 401 });
  try {
    const supabase = requireServiceRole();
    const { data, error } = await supabase.from('artists')
      .select('id,artist_name,profile_photo_url,avatar_url,city,state,bio,creator_role,is_approved,is_suspended,organization_name')
      .eq('organization_name', 'Art O Adda')
      .order('artist_name', { ascending: true });
    if (error) throw error;
    return NextResponse.json({ artists: data || [] });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load the collective roster.' }, { status: 500 });
  }
}
