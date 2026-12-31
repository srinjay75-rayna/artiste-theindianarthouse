import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { inclusiveCheckoutConfig } from '@/lib/inclusive-checkout-config';
import { offerProgress } from '@/lib/offer-progress.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const money = (value, label) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || Math.abs(Math.round(parsed * 100) - parsed * 100) > 0.000001) throw new Error(`${label} must be a non-negative rupee amount to two decimal places.`);
  return parsed;
};
const ids = (value, label) => {
  if (!Array.isArray(value) || value.length > 100 || value.some((id) => !uuid.test(String(id)))) throw new Error(`${label} must contain valid artwork identifiers.`);
  return [...new Set(value.map(String))];
};
const date = (value) => {
  if (!value) return null;
  const raw = String(value);
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw) ? `${raw}:00+05:30` : raw);
  if (!Number.isFinite(parsed.getTime())) throw new Error('Choose a valid offer date.');
  return parsed.toISOString();
};
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request) {
  if (!(await isAdminRequest(request))) return reply({ error: 'Host authentication required.' }, 401);
  const { data, error } = await requireServiceRole().from('host_collaborative_offers').select('*').order('created_at', { ascending: false });
  const reserve = await requireServiceRole().from('host_logistics_reserve_balance').select('balance_rupees').single();
  if (reserve.error) return reply({ error: reserve.error.message }, 500);
  const checkout = inclusiveCheckoutConfig();
  return error ? reply({ error: error.message }, 500) : reply({ offers: data || [], reserveBalance: reserve.data.balance_rupees, checkoutActive: checkout.active, checkoutMissing: checkout.active ? [] : [...checkout.missing, ...(!checkout.requested ? ['inclusive checkout activation'] : [])] });
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return reply({ error: 'Host authentication required.' }, 401);
  try {
    const body = await request.json();
    const supabase = requireServiceRole();
    const id = body.id ? String(body.id) : null;
    if (id && !uuid.test(id)) throw new Error('Choose a valid saved offer.');
    const { data: old, error: readError } = id ? await supabase.from('host_collaborative_offers').select('*').eq('id', id).maybeSingle() : { data: null, error: null };
    if (readError) throw readError;
    if (id && !old) throw new Error('The saved offer was not found.');
    if (old && old.version !== body.version) throw new Error('This offer has changed. Reload the latest version.');
    if (body.action === 'activate') {
      if (!old || old.version !== body.version || !inclusiveCheckoutConfig().active) throw new Error('Verified checkout and current offer terms are required.');
      const selectedIds = [...new Set([...old.qualifying_artwork_ids, ...old.reward_artwork_ids])];
      const works = await supabase.from('paintings').select('id,artist_id,category,is_approved,is_sold,stock_quantity').in('id', selectedIds);
      const accepts = await supabase.from('host_offer_artist_opt_ins').select('artist_id').eq('offer_id', id).eq('offer_version', old.version);
      if (works.error || accepts.error) throw new Error(works.error?.message || accepts.error?.message);
      if (works.data.length !== selectedIds.length || works.data.some(work => !work.is_approved || work.is_sold || Number(work.stock_quantity) < 1)) throw new Error('Every selected work must be published and available before activation.');
      if (works.data.some(work => !work.artist_id || !accepts.data.some(row => row.artist_id === work.artist_id))) throw new Error('Every participating artist must accept the current terms.');
      if (old.offer_type === 'buy_x_get_y') {
        const groups = new Map();
        for (const work of works.data) {
          const key = old.same_artist_and_pickup_only ? work.artist_id : 'all';
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push({ id: work.id, quantity: work.category === 'Photography' ? 1 : Number(work.stock_quantity) });
        }
        if (old.buy_quantity + old.reward_quantity > 20 || ![...groups.values()].some(items => offerProgress(old, items).cycles))
          throw new Error('Select enough available works for separate purchases and rewards within the 20-item cart limit.');
      }
      const result = await supabase.from('host_collaborative_offers').update({ enabled: true }).eq('id', id).eq('version', old.version).select('id').single();
      if (result.error) throw result.error;
      return reply({ offer: result.data });
    }
    if (body.action === 'stop') {
      if (!id) throw new Error('Choose an offer to stop.');
      const { data, error } = await supabase.from('host_collaborative_offers').update({ enabled: false, version: old.version + 1, modified_at: new Date().toISOString() }).eq('id', id).eq('version', old.version).select('*').single();
      if (error) throw error;
      return reply({ offer: data });
    }
    if (body.action !== 'save') throw new Error('Choose a valid offer action.');
    if (body.enabled === true) throw new Error('Offer activation waits for the complete checkout wiring, verified costs, and current artist opt-ins. Save this as an OFF draft.');
    const type = String(body.offer_type || '');
    if (!['discount', 'buy_x_get_y'].includes(type)) throw new Error('Choose a percentage, fixed-rupee, or Buy X Get Y offer.');
    const qualifying = ids(body.qualifying_artwork_ids, 'Qualifying works');
    const reward = type === 'discount' ? [] : ids(body.reward_artwork_ids || [], 'Reward works');
    if (!qualifying.length || (type === 'buy_x_get_y' && !reward.length)) throw new Error('Choose exact qualifying and reward-eligible works.');
    const allIds = [...new Set([...qualifying, ...reward])];
    const { data: paintings, error: paintingsError } = await supabase.from('paintings').select('id').in('id', allIds);
    if (paintingsError) throw paintingsError;
    if ((paintings || []).length !== allIds.length) throw new Error('One or more chosen artworks no longer exist.');
    const buyQuantity = type === 'discount' ? 1 : Number(body.buy_quantity);
    const rewardQuantity = type === 'discount' ? 0 : Number(body.reward_quantity);
    if (buyQuantity + rewardQuantity > 20) throw new Error('Buy and reward quantities together must fit in a 20-item cart.');
    if (!Number.isInteger(buyQuantity) || buyQuantity < 1 || buyQuantity > 20 || !Number.isInteger(rewardQuantity) || rewardQuantity < 0 || rewardQuantity > 20 || (type === 'buy_x_get_y' && !rewardQuantity)) throw new Error('Choose valid Buy X Get Y quantities.');
    const percent = money(body.discount_percent || 0, 'Discount percent');
    const fixed = money(body.discount_rupees || 0, 'Fixed discount');
    if (percent > 100 || (type === 'discount' && Number(percent > 0) + Number(fixed > 0) !== 1) || (type !== 'discount' && (percent || fixed))) throw new Error('Choose exactly one discount amount for a normal discount.');
    const startsAt = date(body.starts_at);
    const endsAt = date(body.ends_at);
    if (startsAt && endsAt && endsAt < startsAt) throw new Error('The end date must follow the start date.');
    const limit = body.maximum_redemptions == null || body.maximum_redemptions === '' ? null : Number(body.maximum_redemptions);
    if (limit != null && (!Number.isInteger(limit) || limit < 1)) throw new Error('The redemption limit must be a positive whole number.');
    const row = {
      name: String(body.name || '').trim().slice(0, 100), offer_type: type, buy_quantity: buyQuantity, reward_quantity: rewardQuantity,
      discount_percent: percent, discount_rupees: fixed, qualifying_artwork_ids: qualifying, reward_artwork_ids: reward,
      same_artist_and_pickup_only: body.same_artist_and_pickup_only !== false, allow_stacking: type === 'buy_x_get_y' || body.allow_stacking === true,
      minimum_artist_pool_rupees: money(body.minimum_artist_pool_rupees || 0, 'Artist minimum'),
      minimum_host_pool_rupees: money(body.minimum_host_pool_rupees || 0, 'Host minimum'),
      maximum_redemptions: limit, starts_at: startsAt, ends_at: endsAt, enabled: false,
      version: old ? old.version + 1 : 1, modified_at: new Date().toISOString(),
    };
    if (!row.name) throw new Error('Enter an offer name.');
    const result = old ? await supabase.from('host_collaborative_offers').update(row).eq('id', id).eq('version', old.version).select('*').single() : await supabase.from('host_collaborative_offers').insert(row).select('*').single();
    if (result.error) throw result.error;
    return reply({ offer: result.data });
  } catch (error) {
    return reply({ error: error.message || 'Could not save the offer.' }, 400);
  }
}
