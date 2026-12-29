import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/lib/auth-server';
import { requireServiceRole } from '@/lib/supabase';

const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function artistOffers(request) {
  const user = await getUserFromRequest(request, { accountType: 'artist' });
  const db = requireServiceRole();
  const role = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
  const profiles = await db.from('artists').select('id,creator_role').eq('user_id', user.id);
  if (profiles.error) throw profiles.error;
  const artist = profiles.data.find(row => (row.creator_role || 'Painter') === role);
  if (!artist) throw new Error('Artist profile required.');
  const works = await db.from('paintings').select('id,title').eq('artist_id', artist.id);
  if (works.error) throw works.error;
  const result = await db.from('host_collaborative_offers').select('*');
  if (result.error) throw result.error;
  const offers = result.data.flatMap(offer => {
    const ids = [...offer.qualifying_artwork_ids, ...offer.reward_artwork_ids];
    const titles = works.data.filter(work => ids.includes(work.id)).map(work => work.title);
    return titles.length ? [{ id: offer.id, version: offer.version, name: offer.name, titles,
      minimum: Number(offer.minimum_artist_pool_rupees), terms: offer.offer_type === 'discount'
        ? (offer.discount_rupees > 0 ? 'INR ' + offer.discount_rupees : offer.discount_percent + '%') + ' off'
        : 'Buy ' + offer.buy_quantity + ', get ' + offer.reward_quantity, stacking: offer.allow_stacking }] : [];
  });
  return { db, artist, offers };
}

export async function GET(request) {
  try { return reply({ offers: (await artistOffers(request)).offers }); }
  catch (error) { return reply({ error: error.message }, 400); }
}

export async function POST(request) {
  try {
    const { db, artist, offers } = await artistOffers(request);
    const body = await request.json();
    const offer = offers.find(row => row.id === body.id && row.version === body.version);
    if (!offer || body.accept !== true || body.minimum !== offer.minimum) throw new Error('Review the current offer and minimum payout.');
    const result = await db.from('host_offer_artist_opt_ins').upsert({ offer_id: offer.id, artist_id: artist.id,
      offer_version: offer.version, lowest_payout_rupees: offer.minimum, accepted_at: new Date().toISOString() });
    if (result.error) throw result.error;
    return reply({ accepted: true });
  } catch (error) { return reply({ error: error.message }, 400); }
}
