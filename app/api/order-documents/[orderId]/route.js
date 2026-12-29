import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isAdminRequest } from '@/lib/admin-auth';
import siteConfig from '@/lib/siteConfig';
import { formatIndianPhone, normaliseIndianPhone } from '@/lib/india-address';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  try {
    const { orderId } = await params;
    if (!orderId || !/^[0-9a-f-]{20,40}$/i.test(String(orderId))) {
      return NextResponse.json({ error: 'Invalid order reference.' }, { status: 400 });
    }

    const documentMode = new URL(request.url).searchParams.get('mode') || 'invoice';
    const owner = await isAdminRequest(request);
    let user = null;
    if (!owner) user = await getUserFromRequest(request);
    if (!owner && !user) return NextResponse.json({ error: 'Sign in to view this order document.' }, { status: 401 });

    const supabase = requireServiceRole();
    const { data: order, error: orderError } = await supabase.from('orders').select('*').eq('id', orderId).maybeSingle();
    if (orderError) throw orderError;
    if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    if (String(order.status || '').toLowerCase() !== 'paid') {
      return NextResponse.json({ error: 'The official Bill of Supply is available after payment is confirmed as Paid.' }, { status: 409 });
    }

    let billNumber = order.bill_number || null;
    if (!/^ART-\d{4}-\d{5,}$/.test(String(billNumber || ''))) {
      const { data: generatedBill, error: billError } = await supabase.rpc(
        'ensure_artiste_bill_number',
        { p_order_id: orderId }
      );
      if (billError || !generatedBill) {
        console.error('Could not ensure sequential Bill of Supply:', billError?.message || 'No serial bill returned.');
        return NextResponse.json({
          error: 'This paid order does not yet have its sequential Bill of Supply number. Run database/schema.sql and try again.',
        }, { status: 503 });
      }
      billNumber = generatedBill;
    }

    let role = owner ? 'owner' : 'customer';
    let artistId = null;
    let artistNameForRequest = '';
    if (!owner) {
      const email = String(user.email || '').trim().toLowerCase();
      const userType = user.user_metadata?.account_type;
      if (userType === 'artist') {
        role = 'artist';
        const creatorRole = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
        let { data: artist, error: artistError } = await supabase.from('artists').select('id,artist_name').eq('user_id', user.id).eq('creator_role', creatorRole).maybeSingle();
        if (!artist && creatorRole === 'Painter' && !artistError) {
          const legacyArtist = await supabase.from('artists').select('id,artist_name').eq('user_id', user.id).is('creator_role', null).maybeSingle();
          artist = legacyArtist.data || null;
          artistError = legacyArtist.error;
        }
        if (artistError) throw artistError;
        artistId = artist?.id || null;
        const artistName = String(artist?.artist_name || '').trim().toLowerCase();
        artistNameForRequest = artistName;
        if (documentMode !== 'packing-slip') return NextResponse.json({ error: 'Official customer Bills of Supply are available to the purchasing Customer and Artiste™ owner.' }, { status: 403 });
        const [{ data: payoutRows, error: payoutError }, { data: shipmentRowsForArtist, error: shipmentError }] = await Promise.all([
          artistId ? supabase.from('artist_payouts').select('id').eq('order_id', orderId).eq('artist_id', artistId).limit(1) : Promise.resolve({ data: [], error: null }),
          artistId ? supabase.from('order_shipments').select('id').eq('order_id', orderId).eq('artist_id', artistId).limit(1) : Promise.resolve({ data: [], error: null }),
        ]);
        if (payoutError) throw payoutError;
        if (shipmentError) throw shipmentError;
        const lineItemAccess = (Array.isArray(order.items) ? order.items : []).some((item) => String(item.artist_id || '') === String(artistId || '') || (!item.artist_id && artistName && String(item.artist_name || '').trim().toLowerCase() === artistName));
        if (!artistId || (!lineItemAccess && !payoutRows?.length && !shipmentRowsForArtist?.length)) {
          return NextResponse.json({ error: 'This order is not associated with your Artist studio.' }, { status: 403 });
        }
      } else {
        const ownedById = String(order.user_id || '') === String(user.id);
        const emailMatch = email && email === String(order.customer_email || order.buyer_email || '').trim().toLowerCase();
        if (!ownedById && !emailMatch) return NextResponse.json({ error: 'This order does not belong to your Customer account.' }, { status: 403 });
      }
    }

    let shipmentQuery = supabase.from('order_shipments').select('id,artist_id,artist_name,pickup_contact_name,pickup_phone,pickup_address,pickup_landmark,pickup_locality,pickup_city,pickup_state,pickup_pincode,pickup_location,package_weight_kg,package_length_cm,package_breadth_cm,package_height_cm,courier_name,shipping_amount,shiprocket_order_id,shiprocket_shipment_id,awb_code,shipment_status,shipment_note,partner_packing_amount,pickup_scheduled_date,pickup_requested_at,items,group_index').eq('order_id', orderId).order('group_index', { ascending: true });
    if (role === 'artist') shipmentQuery = shipmentQuery.eq('artist_id', artistId);
    const { data: shipments, error: shipmentReadError } = await shipmentQuery;
    if (shipmentReadError) throw shipmentReadError;

    const storedItems = Array.isArray(order.items) ? order.items : [];
    const safeItems = storedItems.length ? storedItems.map((item) => ({
      id: item.id,
      title: item.title || item.painting_title || 'Original artwork',
      category: item.category || 'Painting',
      creator_role: item.creator_role || 'Painter',
      organization_name: item.organization_name || '',
      edition_details: item.edition_details || '',
      print_details: item.print_details || '',
      archival_print_requested: Boolean(item.archival_print_requested),
      framed_status: item.framed_status || 'Unframed',
      delivery_format: item.delivery_format || 'Stretched Canvas (Gallery-Wrapped, Unframed)',
      delivery_format_other: item.delivery_format_other || '',
      packing_mode: item.packing_mode || 'self',
      certificate_id: item.category === 'Photography' && item.print_lab_managed ? (item.certificate_id || '') : '',
      description: item.description || '',
      quantity: Number(item.quantity || 1),
      medium: item.medium || '',
      dimensions: item.dimensions || '',
      price: Number(item.price ?? item.unit_price ?? 0),
      artist_id: item.artist_id || null,
      artist_name: item.artist_name || 'Artiste™ Studio',
      image_url: item.image_url || '',
      edition_grade: Number(item.edition_grade || 0) || null,
      edition_grade_name: item.edition_grade_name || '',
      edition_size: item.edition_size || '',
      edition_number: Number(item.edition_number || 0) || null,
      edition_total: Number(item.edition_total || item.edition_limit || 0) || null,
      coa_serial: item.coa_serial || (item.category === 'Photography' && item.print_lab_managed ? (item.certificate_id || '') : ''),
      substrate_specs: item.substrate_specs || '',
      framing_specs: item.framing_specs || '',
      photography_substrate_key: item.photography_substrate_key || '',
      photography_substrate_label: item.photography_substrate_label || '',
      photography_material_label: item.photography_material_label || '',
      photography_presentation_format: item.photography_presentation_format || '',
      frame_finish_id: item.frame_finish_id || '',
      frame_finish_code: item.frame_finish_code || '',
      frame_finish_title: item.frame_finish_title || item.frame_finish_name || '',
      frame_finish_name: item.frame_finish_title || item.frame_finish_name || '',
      frame_catalogue_category: item.frame_catalogue_category || item.frame_finish_category || '',
      frame_finish_image_url: item.frame_finish_image_url || '',
      print_lab_managed: Boolean(item.print_lab_managed),
    })) : (order.painting_id || order.painting_title ? [{
      id: order.painting_id || order.id,
      title: order.painting_title || 'Original artwork',
      medium: '',
      dimensions: '',
      price: Number(order.artwork_price || 0),
      artist_id: null,
      artist_name: 'Artiste™ Studio',
      image_url: '',
    }] : []);

    // Add a short-lived private Storage link for each issued A5 PDF only after
    // the order's customer / artist / owner access check has passed above.
    try {
      const { data: certificateRows, error: certificateError } = await supabase.from('certificates')
        .select('order_item_id,serial_no,storage_path')
        .eq('order_id', orderId);
      if (certificateError) throw certificateError;
      const certificateByItem = new Map((certificateRows || []).map((row) => [String(row.order_item_id), row]));
      for (const item of safeItems) {
        const certificate = certificateByItem.get(String(item.id || ''));
        if (!certificate?.storage_path) continue;
        const { data: signed, error: signedError } = await supabase.storage.from('coa-assets')
          .createSignedUrl(certificate.storage_path, 60 * 60, { download: `COA-${certificate.serial_no}.pdf` });
        if (!signedError && signed?.signedUrl) {
          item.coa_pdf_url = signed.signedUrl;
          item.coa_pdf_filename = `COA-${certificate.serial_no}.pdf`;
          item.coa_pdf_serial = certificate.serial_no;
        }
      }
    } catch (certificateError) {
      // A missing / not-yet-migrated COA registry must not break legacy order documents.
      console.warn('Issued A5 COA link unavailable for this order document:', certificateError?.message || certificateError);
    }

    const shipmentsForDisplay = shipments || [];
    const computedArtworkAmount = Number(order.artwork_price || 0) || safeItems.reduce((sum, item) => sum + Number(item.price || 0), 0);
    const computedShippingAmount = order.shipping_included === true
      ? 0
      : Number(order.shipping_amount || order.shipping_price || 0) || shipmentsForDisplay.reduce((sum, row) => sum + Number(row.shipping_amount || 0), 0);
    const computedTotalAmount = Number(order.total_amount || 0) || Number(order.amount_paise || 0) / 100 || (computedArtworkAmount + computedShippingAmount + Number(order.insured_packing_amount || 0));

    let supportPhone = formatIndianPhone(siteConfig.phoneNumber || '+91 97481 72985');
    let secondarySupportPhone = '';
    try {
      const { data: globalSupportSettings, error: supportSettingsError } = await supabase
        .from('photography_global_settings')
        .select('support_phone,secondary_support_phone')
        .eq('id', 1)
        .maybeSingle();
      if (!supportSettingsError) {
        if (String(globalSupportSettings?.support_phone || '').trim()) supportPhone = formatIndianPhone(globalSupportSettings.support_phone);
        if (String(globalSupportSettings?.secondary_support_phone || '').trim()) secondarySupportPhone = formatIndianPhone(globalSupportSettings.secondary_support_phone);
      }
    } catch (supportSettingsReadError) {
      console.warn('Host support phone unavailable; using the configured Artiste™ fallback:', supportSettingsReadError?.message || supportSettingsReadError);
    }

    const safeOrder = {
      id: order.id,
      merchant_order_ref: order.merchant_order_ref,
      bill_number: billNumber,
      created_at: order.created_at,
      paid_at: order.paid_at,
      status: order.status,
      razorpay_payment_id: order.razorpay_payment_id,
      customer_name: order.customer_name || order.buyer_name || '',
      customer_email: order.customer_email || order.buyer_email || '',
      customer_phone: order.customer_phone || order.buyer_phone || '',
      shipping_address: order.shipping_address || order.buyer_address || '',
      landmark: order.landmark || '',
      locality: order.locality || '',
      city: order.city || order.buyer_city || '',
      state: order.state || order.buyer_state || '',
      pincode: order.pincode || order.buyer_pincode || '',
      artwork_price: computedArtworkAmount,
      shipping_amount: computedShippingAmount,
      insured_packing_amount: Number(order.insured_packing_amount || 0),
      shipping_included: order.shipping_included === true,
      total_amount: computedTotalAmount,
      courier_name: role === 'customer' && order.shipping_included ? 'Insured delivery' : order.courier_name || '',
      shipments: (shipments || []).map((row) => ({
        id: row.id,
        artist_id: row.artist_id,
        artist_name: row.artist_name,
        pickup_contact_name: row.pickup_contact_name,
        pickup_phone: row.pickup_phone,
        pickup_address: row.pickup_address,
        pickup_landmark: row.pickup_landmark,
        pickup_locality: row.pickup_locality,
        pickup_city: row.pickup_city,
        pickup_state: row.pickup_state,
        pickup_pincode: row.pickup_pincode,
        pickup_location: row.pickup_location,
        package_weight_kg: role === 'customer' && order.shipping_included === true ? null : Number(row.package_weight_kg || 0),
        package_length_cm: role === 'customer' && order.shipping_included === true ? null : Number(row.package_length_cm || 0),
        package_breadth_cm: role === 'customer' && order.shipping_included === true ? null : Number(row.package_breadth_cm || 0),
        package_height_cm: role === 'customer' && order.shipping_included === true ? null : Number(row.package_height_cm || 0),
        courier_name: role === 'customer' && order.shipping_included ? 'Insured delivery' : row.courier_name,
        shipping_amount: role === 'customer' && order.shipping_included === true ? 0 : Number(row.shipping_amount || 0),
        shiprocket_order_id: row.shiprocket_order_id,
        shiprocket_shipment_id: row.shiprocket_shipment_id,
        awb_code: row.awb_code,
        shipment_status: row.shipment_status,
        shipment_note: row.shipment_note,
        partner_packing_amount: role === 'customer' ? 0 : Number(row.partner_packing_amount || 0),
        pickup_scheduled_date: row.pickup_scheduled_date || null,
        items: role === 'customer' ? [] : (Array.isArray(row.items) ? row.items : []),
      })),
    };

    const displayItems = role === 'artist'
      ? safeItems.filter((item) => String(item.artist_id || '') === String(artistId || '') || (!item.artist_id && String(item.artist_name || '').trim().toLowerCase() === artistNameForRequest))
      : safeItems;
    const supportPhones = [...new Set([supportPhone, secondarySupportPhone].map((value) => normaliseIndianPhone(value)).filter((value) => /^[6-9]\d{9}$/.test(value)))].map(formatIndianPhone);
    return NextResponse.json({ order: safeOrder, items: displayItems, shipments: safeOrder.shipments, role, support_phone: supportPhones[0] || supportPhone, support_phone_secondary: supportPhones[1] || '', support_phones: supportPhones.length ? supportPhones : [supportPhone] }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load this order document.' }, { status: 401 });
  }
}
