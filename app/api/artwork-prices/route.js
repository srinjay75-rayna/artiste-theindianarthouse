import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { calculatePaintingDiscountedPrice, effectivePaintingDiscountSettings } from '@/lib/painting-commerce';
import { validatePaintingPresentationOptions } from '@/lib/artist-presentation';
import { cleanPublicArtworkCopy } from '@/lib/public-copy';
import { inclusiveCheckoutConfig } from '@/lib/inclusive-checkout-config';
import { calculatePainterShipmentParcel } from '@/lib/shipping-parcel-resolution';
import { priceInclusiveUnit } from '@/lib/inclusive-domestic-quote';
import { loadInclusiveSlabs } from '@/lib/inclusive-slab-pricing';
import { aggregatePackage } from '@/lib/shiprocket';

export const dynamic = 'force-dynamic';

function cleanPublicValue(value) {
  if (typeof value === 'string') return cleanPublicArtworkCopy(value);
  if (Array.isArray(value)) return value.map(cleanPublicValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cleanPublicValue(entry)]));
  return value;
}

/** Public price-only lookup for original paintings; private margins never leave the server. */
export async function GET(request) {
  try {
    const query = new URL(request.url).searchParams;
    const batch = query.has('ids');
    const ids = [...new Set(String(query.get(batch ? 'ids' : 'paintingId') || '').split(',').map(id => id.trim()))];
    if (ids.length > 10 || ids.some(id => !/^[0-9a-f-]{20,40}$/i.test(id))) {
      return NextResponse.json({ error: 'Choose up to ten valid paintings.' }, { status: 400 });
    }
    const supabase = requireServiceRole();
    const [works, settings, overrides, slabs] = await Promise.all([
      supabase.from('paintings').select('id,artist_id,category,is_approved,price,host_profit_markup_pct,presentation_options,framed_status,delivery_format,delivery_format_other,packing_mode,dimensions,artwork_width_in,artwork_height_in,artwork_width_cm,artwork_height_cm,weight_kg,length_cm,breadth_cm,height_cm').in('id', ids).eq('is_approved', true),
      supabase.from('photography_global_settings').select('painting_discount_enabled,painting_discount_percent,painting_discount_starts_at,painting_discount_ends_at').eq('id', 1).maybeSingle(),
      supabase.from('painting_discount_settings').select('painting_id,discount_enabled,discount_percent,discount_starts_at,discount_ends_at').in('painting_id', ids),
      inclusiveCheckoutConfig().active ? loadInclusiveSlabs(supabase, 'domestic', 'IN') : null,
    ]);
    for (const result of [works, settings, overrides]) if (result.error) throw result.error;
    const paintings = works.data.filter(row => row.category !== 'Photography');
    if (!paintings.length) return NextResponse.json({ error: 'Painting unavailable.' }, { status: 404 });
    const artists = await supabase.from('artists').select('id,commission_rate,is_founding_artist,creator_role,pickup_pincode,organization_name')
      .in('id', [...new Set(paintings.map(p => p.artist_id))]);
    if (artists.error) throw artists.error;
    const resolve = painting => pricePainting({ request, query, supabase, painting, slabs,
      global: settings.data, artist: artists.data.find(a => a.id === painting.artist_id),
      artwork: overrides.data.find(row => row.painting_id === painting.id) });
    if (!batch) return await resolve(paintings[0]);
    const prices = {};
    await Promise.all(paintings.map(async painting => {
      try {
        const result = await resolve(painting);
        if (result.ok) prices[painting.id] = await result.json();
      } catch (error) { console.error('Painting quote failed:', painting.id, error.message); }
    }));
    return NextResponse.json({ prices }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Painting retail price calculation failed:', error?.message || error);
    return NextResponse.json({ error: 'Painting price is temporarily unavailable.' }, { status: 500 });
  }
}

async function pricePainting({ request, query, supabase, painting, artist, global, artwork, slabs }) {
    const paintingId = painting.id;
    const requestedPresentationKey = String(query.get('presentationKey') || '').trim().toLowerCase();
    if (!artist || artist.creator_role === 'Photographer') {
      return NextResponse.json({ error: 'This artwork does not use painting retail pricing.' }, { status: 404 });
    }
    if (inclusiveCheckoutConfig().active && artist.organization_name === 'Art O Adda') {
      const key = query.get('collectivePresentation') || 'unframed';
      const { POST: cartPrice } = await import('@/app/api/cart-bundle-pricing/route');
      const response = await cartPrice(new Request(request.url, { method: 'POST', body: JSON.stringify({ items: [{ paintingId, art_o_adda_presentation_key: key }] }) }));
      const result = await response.json();
      const item = result.items?.[paintingId];
      return NextResponse.json({ collector_price: item?.price ?? null, artwork_collector_price: item?.artwork_price ?? null,
        shipping_included: Boolean(item), delivered_price_on_request: !item, art_o_adda_presentation_key: key }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const commissionRate = Number(artist.commission_rate ?? (artist.is_founding_artist ? 0.20 : 0.25));
    let basePrice = Number(painting.price);
    let presentation = null;
    if (painting.presentation_options && Array.isArray(painting.presentation_options.options) && painting.presentation_options.options.length) {
      const options = validatePaintingPresentationOptions(painting.presentation_options, { framed_status: painting.framed_status, delivery_format: painting.delivery_format, delivery_format_other: painting.delivery_format_other, price: painting.price });
      presentation = options.options.find((option) => option.key === (requestedPresentationKey || options.default_key));
      if (!presentation) return NextResponse.json({ error: 'The selected presentation is no longer available.' }, { status: 409 });
      basePrice = presentation.price;
    }
    const pricing = calculatePaintingDiscountedPrice(
      basePrice,
      commissionRate,
      effectivePaintingDiscountSettings(global || {}, artwork || {}),
      new Date(), painting.host_profit_markup_pct,
    );
    const selfPackingCost = Math.max(0, Number(painting.presentation_options?.self_packing_cost || 0));
    const totalOriginalPrice = Math.round((pricing.original_price + selfPackingCost) * 100) / 100;
    const totalCollectorPrice = Math.round((pricing.collector_price + selfPackingCost) * 100) / 100;
    let inclusivePublicPrice = null;
    let inclusiveOriginalPrice = null;
    let deliveredPriceOnRequest = false;
    const inclusiveConfig = inclusiveCheckoutConfig();
    if (inclusiveConfig.active) {
      const selectedWork = { ...painting, framed_status: presentation?.framed_status || painting.framed_status, delivery_format: presentation?.delivery_format || painting.delivery_format, delivery_format_other: presentation?.delivery_format_other || painting.delivery_format_other, presentation_key: presentation?.key || 'unframed', pickup_pincode: artist.pickup_pincode };
      try {
        const item = { ...selectedWork, ...calculatePainterShipmentParcel(selectedWork), price: totalCollectorPrice,
          artwork_price_excluding_packing: pricing.collector_price, self_packing_cost: selfPackingCost };
        const parcel = aggregatePackage([item]);
        const quote = await priceInclusiveUnit(supabase, item, parcel, inclusiveConfig.feeRate, { slabs });
        if (quote) {
          inclusivePublicPrice = quote.price.customer_total;
          inclusiveOriginalPrice = pricing.discount_active
            ? (await priceInclusiveUnit(supabase, { ...item, artwork_price_excluding_packing: pricing.original_price },
              parcel, inclusiveConfig.feeRate, { slabs }))?.price.customer_total
            : inclusivePublicPrice;
        }
        else deliveredPriceOnRequest = true;
      } catch (error) { throw error; }
    }
    return NextResponse.json({
      original_price: inclusiveConfig.active ? inclusiveOriginalPrice : totalOriginalPrice,
      collector_price: inclusiveConfig.active ? inclusivePublicPrice : totalCollectorPrice,
      shipping_included: inclusiveConfig.active && !deliveredPriceOnRequest,
      delivered_price_on_request: inclusiveConfig.active && deliveredPriceOnRequest,
      artwork_original_price: pricing.original_price,
      artwork_collector_price: pricing.collector_price,
      self_packing_cost: selfPackingCost,
      discount_amount: pricing.discount_amount,
      discount_percent: pricing.discount_percent,
      discount_active: pricing.discount_active,
      presentation_key: presentation?.key || '',
      presentation_label: cleanPublicArtworkCopy(presentation?.label || ''),
      framed_status: cleanPublicArtworkCopy(presentation?.framed_status || painting.framed_status || 'Unframed'),
      delivery_format: cleanPublicArtworkCopy(presentation?.delivery_format || painting.delivery_format || ''),
      delivery_format_other: cleanPublicArtworkCopy(presentation?.delivery_format_other || ''),
      presentation_options: painting.presentation_options ? {
        default_key: String(painting.presentation_options.default_key || ''),
        options: (Array.isArray(painting.presentation_options.options) ? painting.presentation_options.options : []).map((option) => ({
          key: String(option.key || ''), label: cleanPublicArtworkCopy(option.label || ''),
          framed_status: cleanPublicArtworkCopy(option.framed_status || ''),
          delivery_format: cleanPublicArtworkCopy(option.delivery_format || ''),
          delivery_format_other: cleanPublicArtworkCopy(option.delivery_format_other || ''),
          price: Number(option.price || 0),
        })),
        self_packing_cost: selfPackingCost,
      } : null,
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
}
