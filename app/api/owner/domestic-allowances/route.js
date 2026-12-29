import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { validateDomesticAllowanceEvidence } from '@/lib/inclusive-allowance-evidence.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const response = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const positive = (value, label) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${label} must be positive.`);
  return number;
};

export async function GET(request) {
  if (!(await isAdminRequest(request))) return response({ error: 'Host authentication required.' }, 401);
  const { data, error } = await requireServiceRole().from('domestic_delivery_allowances').select('*').order('pickup_pincode').order('presentation_key');
  return error ? response({ error: error.message }, 500) : response({ allowances: data || [] });
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return response({ error: 'Host authentication required.' }, 401);
  try {
    const body = await request.json();
    const supabase = requireServiceRole();
    const id = body.id ? String(body.id) : null;
    if (id && !uuid.test(id)) throw new Error('Choose a valid allowance tier.');
    if (body.action === 'disable') {
      if (!id) throw new Error('Choose an allowance tier to disable.');
      const { data, error } = await supabase.from('domestic_delivery_allowances').update({ enabled: false, verified_at: null }).eq('id', id).select('*').single();
      if (error) throw error;
      return response({ allowance: data });
    }
    if (body.action !== 'save') throw new Error('Choose a valid allowance action.');
    const pickup = String(body.pickup_pincode || '');
    const presentation = String(body.presentation_key || '').trim();
    const tier = String(body.package_tier || '').trim();
    if (!/^\d{6}$/.test(pickup) || !/^(painting|photo):[a-z0-9:_-]{1,90}$/i.test(presentation) || !tier || tier.length > 100) throw new Error('Enter an exact pickup PIN, presentation key, and parcel tier.');
    const row = {
      pickup_pincode: pickup, presentation_key: presentation, package_tier: tier,
      maximum_chargeable_kg: positive(body.maximum_chargeable_kg, 'Chargeable weight'),
      maximum_length_cm: positive(body.maximum_length_cm, 'Length'),
      maximum_breadth_cm: positive(body.maximum_breadth_cm, 'Breadth'),
      maximum_height_cm: positive(body.maximum_height_cm, 'Height'),
      allowance_rupees: positive(body.allowance_rupees, 'Allowance'),
      evidence: body.evidence || {}, enabled: false, verified_at: null,
    };
    if (body.approve === true) {
      validateDomesticAllowanceEvidence(row.evidence, row.allowance_rupees);
      row.enabled = true;
      row.verified_at = new Date().toISOString();
    }
    const result = id ? await supabase.from('domestic_delivery_allowances').update(row).eq('id', id).select('*').single() : await supabase.from('domestic_delivery_allowances').insert(row).select('*').single();
    if (result.error) throw result.error;
    return response({ allowance: result.data });
  } catch (error) {
    return response({ error: error.message || 'Could not save the allowance.' }, 400);
  }
}
