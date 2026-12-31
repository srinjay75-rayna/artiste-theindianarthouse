import 'server-only';
import { createHash } from 'node:crypto';
import { calculateAllInclusivePrice } from './all-inclusive-pricing.mjs';
import { aggregatePackage, getRatesForGroup } from './shiprocket';
import { createPaintingFreightQuote, paintingRoute } from './painting-freight.mjs';

import { allowancePresentationKey } from './inclusive-allowance-store';
import { calculatePainterShipmentParcel } from './shipping-parcel-resolution';
import { inclusiveCheckoutConfig } from './inclusive-checkout-config';
import { calculatePaintingDiscountedPrice, effectivePaintingDiscountSettings } from './painting-commerce';

export const quotePaintingFreight = createPaintingFreightQuote(getRatesForGroup);
const money = value => Math.round(Number(value || 0) * 100) / 100;

export function inclusiveArtworkKind(item) {
  if (item.category === 'Photography' || item.creator_role === 'Photographer' || item.print_lab_managed === true) return 'photography';
  const framed = String(item.framed_status || '').toLowerCase() === 'framed' ||
    ['framed', 'frame_1', 'frame_2', 'margin_2_frame_1'].includes(String(item.art_o_adda_presentation_key || item.presentation_key || ''));
  return framed ? 'painting_framed' : 'painting_unframed';
}

export async function loadInclusiveSlabs(supabase, market, destinationGroup) {
  const group = market === 'domestic' ? 'IN' : destinationGroup;
  const { data, error } = await supabase.from('host_inclusive_pricing_slabs').select('*')
    .eq('market', market).eq('destination_group', group).eq('enabled', true);
  if (error) throw error;
  return data || [];
}

export function calculateInclusiveUnit(item, parcel, slabs, market = 'domestic', destinationGroup = 'IN', insuredCourierQuoteRupees) {
  const photography = inclusiveArtworkKind(item) === 'photography';
  const artworkBase = money(item.artwork_price_excluding_packing ?? item.price);
  const payout = money(item.photographyPricing?.artist_payout ?? item.paintingPricing?.artist_payout ?? item.artist_payout ?? 0);
  const production = photography ? money(item.photographyPricing?.production_cost ?? item.photographyPricing?.lab_cost ?? 0) : 0;
  return calculateAllInclusivePrice({ artworkKind: inclusiveArtworkKind(item), market, destinationGroup, slabs, parcel,
    artworkBaseRupees: artworkBase, artistPayoutRupees: payout,
    artistPackingPayableRupees: photography ? 0 : money(item.self_packing_cost),
    productionCostInBaseRupees: production, insuredCourierQuoteRupees });
}

export async function priceDomesticPainting(item, parcel, slabs) {
  const rate = await quotePaintingFreight(parcel).catch(() => null);
  if (rate == null) return null;
  const result = calculateInclusiveUnit(item, parcel, slabs.map(slab => ({
    ...slab, courier_buffer_rupees: rate,
  })));
  result.pricing_inputs.shiprocket_reference = { ...paintingRoute, rate };
  return result;
}

export async function persistInclusiveUnit(supabase, item, result, destinationGroup) {
  if (result.quote_required) return;
  const row = { painting_id: item.id, presentation_key: allowancePresentationKey(item),
    variant_key: String(item.photographyExactSizeLabel || item.edition_size || ''),
    market: result.market, destination_group: destinationGroup, currency: 'INR',
    slab_id: result.slab_id, slab_version: result.slab_version,
    artwork_base_rupees: result.artwork_base_rupees, artist_payout_rupees: result.artist_payout_rupees,
    artist_packing_payable_rupees: result.artist_packing_payable_rupees,
    production_cost_in_base_rupees: result.production_cost_in_base_rupees,
    packing_buffer_rupees: result.packing_buffer_rupees, courier_buffer_rupees: result.courier_buffer_rupees,
    export_handling_buffer_rupees: result.export_handling_buffer_rupees,
    gateway_buffer_rupees: result.gateway_buffer_rupees, rounding_buffer_rupees: result.rounding_buffer_rupees,
    final_mrp_rupees: result.final_mrp_rupees, pricing_inputs: result.pricing_inputs };
  row.price_key = createHash('sha256').update(JSON.stringify(row)).digest('hex');
  const { error } = await supabase.from('artwork_inclusive_price_records').insert(row);
  if (error && error.code !== '23505') throw error;
}

/** Prime the public default presentation after upload or Host/mentor approval. */
export async function warmInclusivePaintingPrice(supabase, painting, artist) {
  if (!inclusiveCheckoutConfig().active || !painting?.is_approved || painting.category === 'Photography' || Number(painting.price) <= 0) return;
  const [globalResult, artworkResult, slabs] = await Promise.all([
    supabase.from('photography_global_settings').select('painting_discount_enabled,painting_discount_percent,painting_discount_starts_at,painting_discount_ends_at').eq('id', 1).maybeSingle(),
    supabase.from('painting_discount_settings').select('*').eq('painting_id', painting.id).maybeSingle(),
    loadInclusiveSlabs(supabase, 'domestic', 'IN'),
  ]);
  if (globalResult.error) throw globalResult.error;
  if (artworkResult.error) throw artworkResult.error;
  const option = painting.presentation_options?.options?.find(row => row.key === painting.presentation_options?.default_key);
  const commission = artist?.organization_name === 'Art O Adda' ? 0.30 : Number(artist?.commission_rate ?? (artist?.is_founding_artist ? 0.20 : 0.25));
  const pricing = calculatePaintingDiscountedPrice(Number(option?.price ?? painting.price), commission,
    effectivePaintingDiscountSettings(globalResult.data || {}, artworkResult.data || {}), new Date(), painting.host_profit_markup_pct);
  const work = { ...painting, ...(option ? { framed_status: option.framed_status, delivery_format: option.delivery_format,
    delivery_format_other: option.delivery_format_other, presentation_key: option.key } : {}),
    pickup_pincode: artist?.pickup_pincode || painting.pickup_pincode,
    artwork_price_excluding_packing: pricing.collector_price, self_packing_cost: Number(painting.presentation_options?.self_packing_cost || 0),
    paintingPricing: pricing };
  const parcel = aggregatePackage([{ ...calculatePainterShipmentParcel(work),
    price: money(pricing.collector_price + work.self_packing_cost) }]);
  const result = await priceDomesticPainting(work, parcel, slabs);
  if (!result) return;
  await persistInclusiveUnit(supabase, work, result, 'IN');
}

export async function warmApprovedPaintingById(supabase, paintingId) {
  if (!inclusiveCheckoutConfig().active) return;
  const { data: painting, error } = await supabase.from('paintings').select('*').eq('id', paintingId).maybeSingle();
  if (error) throw error;
  if (!painting?.is_approved || !painting.artist_id) return;
  const { data: artist, error: artistError } = await supabase.from('artists')
    .select('id,commission_rate,is_founding_artist,organization_name,pickup_pincode').eq('id', painting.artist_id).maybeSingle();
  if (artistError) throw artistError;
  await warmInclusivePaintingPrice(supabase, painting, artist);
}
