import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const kinds = new Set(['painting_unframed', 'painting_framed', 'photography']);
const fields = ['maximum_longest_side_cm', 'maximum_chargeable_kg', 'volumetric_safety_percent',
  'packing_buffer_rupees', 'courier_buffer_rupees', 'export_handling_buffer_rupees', 'gateway_fee_percent'];
const limits = { maximum_longest_side_cm: [0.01, 1000], maximum_chargeable_kg: [0.001, 1000],
  volumetric_safety_percent: [0, 100], packing_buffer_rupees: [0, 1000000],
  courier_buffer_rupees: [0.01, 1000000], export_handling_buffer_rupees: [0, 1000000],
  gateway_fee_percent: [0, 19.99] };

function amounts(body) {
  const row = {};
  for (const key of fields) {
    const value = Number(body[key]);
    const [minimum, maximum] = limits[key];
    if (body[key] == null || body[key] === '' || !Number.isFinite(value) || value < minimum || value > maximum ||
      Math.abs(value * (key === 'maximum_chargeable_kg' ? 1000 : 100) - Math.round(value * (key === 'maximum_chargeable_kg' ? 1000 : 100))) > 0.000001) {
      throw new Error(`Enter a valid ${key.replaceAll('_', ' ')}.`);
    }
    row[key] = value;
  }
  return row;
}

export async function GET(request) {
  if (!(await isAdminRequest(request))) return reply({ error: 'Host authentication required.' }, 401);
  const { data, error } = await requireServiceRole().from('host_inclusive_pricing_slabs').select('*')
    .order('market').order('artwork_kind').order('maximum_chargeable_kg');
  return error ? reply({ error: error.message }, 500) : reply({ slabs: data || [] });
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return reply({ error: 'Host authentication required.' }, 401);
  try {
    const body = await request.json();
    const db = requireServiceRole();
    const id = body.id ? String(body.id) : null;
    if (id && !uuid.test(id)) throw new Error('Choose a valid pricing tier.');
    const values = amounts(body);
    let row;
    if (id) {
      const version = Number(body.version);
      if (!Number.isSafeInteger(version) || version < 1) throw new Error('Refresh the pricing tier before saving.');
      const { data: existing, error } = await db.from('host_inclusive_pricing_slabs').select('*').eq('id', id).single();
      if (error) throw error;
      row = { ...values, enabled: body.enabled === true, version: version + 1, modified_at: new Date().toISOString() };
      if (existing.artwork_kind === 'photography' && row.packing_buffer_rupees !== 0) throw new Error('Photography packing is already in its production cost.');
      if (existing.market === 'domestic' && row.export_handling_buffer_rupees !== 0) throw new Error('Domestic pricing cannot include export handling.');
      const saved = await db.from('host_inclusive_pricing_slabs').update(row).eq('id', id).eq('version', version).select('*').maybeSingle();
      if (saved.error) throw saved.error;
      if (!saved.data) throw new Error('This pricing tier changed. Refresh and retry.');
      return reply({ slab: saved.data });
    }
    const market = String(body.market || '');
    const destination = String(body.destination_group || '').trim().toUpperCase();
    const kind = String(body.artwork_kind || '');
    const tier = String(body.tier_code || '').trim().toLowerCase();
    if (!['domestic', 'international'].includes(market) || !/^[A-Z_]{2,32}$/.test(destination) ||
      !kinds.has(kind) || !/^[a-z0-9_]{1,32}$/.test(tier) ||
      (market === 'domestic' && destination !== 'IN') || (market === 'international' && destination === 'IN')) {
      throw new Error('Choose a valid market, destination group, artwork kind and tier code.');
    }
    if (kind === 'photography' && values.packing_buffer_rupees !== 0) throw new Error('Photography packing is already in its production cost.');
    if (market === 'domestic' && values.export_handling_buffer_rupees !== 0) throw new Error('Domestic pricing cannot include export handling.');
    row = { market, destination_group: destination, artwork_kind: kind, tier_code: tier, ...values, enabled: false };
    const saved = await db.from('host_inclusive_pricing_slabs').insert(row).select('*').single();
    if (saved.error) throw saved.error;
    return reply({ slab: saved.data }, 201);
  } catch (error) {
    return reply({ error: error.message || 'Could not save the pricing tier.' }, 400);
  }
}
