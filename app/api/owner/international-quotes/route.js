import { getExportFreightRate } from '@/lib/shiprocket';
import { internationalExportPrice } from '@/lib/art-o-adda';
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { prepareInternationalDeliveredQuote } from '@/lib/international-delivered-quote.mjs';

const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(request) {
  if (!(await isAdminRequest(request))) return reply({ error: 'Host authentication required.' }, 401);
  const { data, error } = await requireServiceRole().from('international_delivered_quotes')
    .select('*').in('status', ['draft','approved','accepted']).order('created_at', { ascending: false });
  return error ? reply({ error: error.message }, 500) : reply({ quotes: data });
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return reply({ error: 'Host authentication required.' }, 401);
  try {
    const body = await request.json();
    const db = requireServiceRole();
    const { data: draft, error } = await db.from('international_delivered_quotes').select('*').eq('id', body.id).eq('status', 'draft').single();
    if (error) throw error;
    const selections = draft.selections.map(selection => selection.paintingId).sort();
    const reviewed = body.works.map(work => work.id).sort();
    if (JSON.stringify(selections) !== JSON.stringify(reviewed)) throw new Error('Review every requested work.');
    if (!body.landedCosts) throw new Error('A confirmed duty-paid carrier or broker quote is required before approving this export.');
    const { POST: cartPrice } = await import('@/app/api/cart-bundle-pricing/route');
    const response = await cartPrice(new Request(request.url, { method: 'POST', headers: request.headers,
      body: JSON.stringify({ action: 'export_basis', items: draft.selections, destinationCountry: 'IN' }) }));
    const basket = await response.json();
    if (!response.ok) throw new Error(basket.error || 'Current Indian artwork prices are unavailable.');
    for (const work of body.works) {
      const line = basket.items[work.id];
      if (!(line?.artwork_price > 0)) throw new Error('The current artwork price is unavailable.');
      work.artworkPrice = Number(line.artwork_price);
      work.artistPackingPayout = Number(line.packing_charge);
    }
    const artworkTotal = body.works.reduce((sum, work) => sum + Number(work.artworkPrice), 0);
    const exportProfit = Math.max(0, internationalExportPrice(artworkTotal).inr - artworkTotal);
    const price = prepareInternationalDeliveredQuote({ ...body, exportProfit, destination: draft.destination, now: new Date() });
    for (const parcel of body.parcels) {
      const members = body.works.filter(work => parcel.workIds.includes(work.id)).map(work => ({
        ...work, exportValue: internationalExportPrice(work.artworkPrice).inr + work.artistPackingPayout,
      }));
      const rate = await getExportFreightRate(parcel, draft.destination, members);
      if (rate > Number(parcel.insuredCarrierCost)) throw new Error('Shiprocket now quotes INR ' + rate + ' for this parcel. Refresh the insured carrier and duty-paid quote.');
      parcel.verifiedFreightRate = rate;
    }
    const row = { measured_parcels: body.parcels, carrier_evidence: body.parcels.map(parcel => parcel.carrierQuoteId),
      customs_classification: body.works.map(work => ({ id: work.id, classification: work.customsClassification })),
      customer_total_rupees: price.customer_total, cost_allocation: { ...price, landedCosts: body.landedCosts, works: body.works, fee_rate: body.gatewayFeeRate },
      expires_at: price.expires_at, status: 'approved' };
    const result = await db.from('international_delivered_quotes').update(row).eq('id', draft.id).eq('status','draft').select('id,status').single();
    if (result.error) throw result.error;
    return reply({ quote: result.data });
  } catch (error) { return reply({ error: error.message }, 400); }
}
