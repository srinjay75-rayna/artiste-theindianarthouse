import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/lib/auth-server';
import { requireServiceRole } from '@/lib/supabase';
import { inclusiveCheckoutConfig } from '@/lib/inclusive-checkout-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(request) {
  if (!inclusiveCheckoutConfig().active) return reply({ error: 'International delivered quotes are not active yet.' }, 503);
  try {
    const customer = await getUserFromRequest(request, { accountType: 'customer' });
    const { data, error } = await requireServiceRole().from('international_delivered_quotes')
      .select('id,status,destination,selections,customer_total_rupees,expires_at,created_at,dap_accepted,incoterm:cost_allocation->>incoterm')
      .eq('customer_id', customer.id).order('created_at', { ascending: false });
    if (error) throw error;
    return reply({ quotes: data || [] });
  } catch (error) { return reply({ error: error.message || 'Could not load your delivered quotes.' }, 401); }
}

export async function POST(request) {
  if (!inclusiveCheckoutConfig().active) return reply({ error: 'International delivered quotes are not active yet.' }, 503);
  try {
    const customer = await getUserFromRequest(request, { accountType: 'customer' });
    const body = await request.json();
    const supabase = requireServiceRole();
    if (body.action === 'accept') {
      const id = String(body.id || '');
      if (!uuid.test(id) || body.dapAccepted !== true) throw new Error('Choose a valid quote and accept the quoted customs terms.');
      const { data: quote, error } = await supabase.from('international_delivered_quotes').select('*').eq('id', id).eq('customer_id', customer.id).maybeSingle();
      if (error) throw error;
      if (!quote || quote.status !== 'approved' || new Date(quote.expires_at) <= new Date()) throw new Error('This delivered quote is no longer available. Request a fresh quote.');
      const { data, error: updateError } = await supabase.from('international_delivered_quotes').update({ status: 'accepted', dap_accepted: true, accepted_at: new Date().toISOString() }).eq('id', id).eq('customer_id', customer.id).gt('expires_at', new Date().toISOString()).eq('status', 'approved').select('id,status,customer_total_rupees,expires_at').maybeSingle();
      if (updateError) throw updateError;
      if (!data) throw new Error('This quote changed. Refresh before accepting.');
      return reply({ quote: data });
    }
    if (body.action !== 'request') throw new Error('Choose a valid delivered-quote action.');
    const selections = Array.isArray(body.selections) ? body.selections : [];
    if (!selections.length || selections.length > 20 || selections.some((selection) => !uuid.test(String(selection.paintingId || '')))) throw new Error('Choose exact available artworks and presentations.');
    if (new Set(selections.map(row => row.paintingId)).size !== selections.length || selections.some(row => Number(row.quantity ?? 1) !== 1)) throw new Error('Select one unit per quoted work.');
    const country = String(body.destination?.country || '').trim().toUpperCase();
    const postalCode = String(body.destination?.postalCode || '').trim();
    const address = String(body.destination?.address || '').trim();
    if (String(body.destination?.phone || '').replace(/[^0-9]/g, '').length < 7 || !/^[A-Z]{2}$/.test(country) || country === 'IN' || !postalCode || !address || !body.destination?.city) throw new Error('Enter the exact overseas address and postal code.');
    const itemIds = [...new Set(selections.map((selection) => String(selection.paintingId)))];
    const { data: paintings, error: paintingError } = await supabase.from('paintings').select('id,is_approved,is_sold,stock_quantity').in('id', itemIds);
    if (paintingError) throw paintingError;
    if ((paintings || []).length !== itemIds.length || paintings.some((painting) => !painting.is_approved || painting.is_sold || Number(painting.stock_quantity) < 1)) throw new Error('One or more selected artworks are no longer available.');
    const { data, error } = await supabase.from('international_delivered_quotes').insert({ customer_id: customer.id, destination: { country, postalCode, address, fullName: String(body.destination.fullName || '').trim(), phone: String(body.destination.phone || '').trim(), locality: String(body.destination.locality || '').trim(), city: String(body.destination.city).trim(), state: String(body.destination.state || '').trim() }, selections, measured_parcels: [], carrier_evidence: {}, customs_classification: {}, cost_allocation: {}, customer_total_rupees: null, expires_at: new Date(Date.now() + 7 * 86400000).toISOString(), status: 'draft' }).select('id,status').single();
    if (error) throw error;
    return reply({ quote: data }, 201);
  } catch (error) { return reply({ error: error.message || 'Could not request a delivered quote.' }, 400); }
}
