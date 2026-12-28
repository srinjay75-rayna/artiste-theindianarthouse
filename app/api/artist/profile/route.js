import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { getLatestArtistApplication, isArtistFoundingApproved } from '@/lib/artist-approval';
import { normaliseIndianPhone } from '@/lib/india-address';
import { resolveArtistProfilePhotoUrl } from '@/lib/artist-photo';
import { isArtOAddaSessionRequest } from '@/lib/art-o-adda-session';
import { ART_O_ADDA_NAME, ART_O_ADDA_OWNER } from '@/lib/art-o-adda';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const types = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };

export async function GET(request) {
  let user;
  try {
    user = await getUserFromRequest(request, { accountType: 'artist' });
  } catch (authError) {
    return NextResponse.json({ error: authError?.message || 'Please verify your email and sign in.' }, { status: 401 });
  }
  try {
    const supabase = requireServiceRole();
    const creatorRole = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
    let { data: foundArtist, error } = await supabase.from('artists').select('*').eq('user_id', user.id).eq('creator_role', creatorRole).maybeSingle();
    if (!foundArtist && creatorRole === 'Painter' && !error) {
      const legacy = await supabase.from('artists').select('*').eq('user_id', user.id).is('creator_role', null).maybeSingle();
      foundArtist = legacy.data || null;
      error = legacy.error;
    }
    if (error) throw error;
    let artist = foundArtist || null;
    // Earnings polling also reads this endpoint. Never enroll a creator or
    // republish a delisted painting during a profile refresh.
    // V11 creates an Artist draft atomically during the successful OTP sign-up.
    // Do not auto-create one from user_metadata: that would let a Customer-only
    // Auth session cross into the Artist portal without Artist membership.
    if (!artist) {
      return NextResponse.json({
        error: 'No Artist profile is registered for this email. Sign up through the Artist Portal first.',
      }, { status: 403 });
    }
    let ledger = [];
    let payoutAccount = null;
    let application = null;
    let fulfilmentOrders = [];
    if (artist) {
      const payoutColumns = creatorRole === 'Photographer'
        ? 'id,order_id,order_ref,artist_name,creator_role,gross_amount,artist_payout,payout_status,payout_paid_amount,payout_utr,payout_proof_url,paid_at,payout_paid_at,delivered_at,payout_available_at,created_at'
        : 'id,order_id,order_ref,artist_name,creator_role,commission_rate,gross_amount,platform_fee,organization_fee,organization_name,artist_payout,payout_status,payout_paid_amount,payout_utr,payout_proof_url,paid_at,payout_paid_at,delivered_at,payout_available_at,created_at';
      const [{ data: payouts, error: payoutError }, { data: payout, error: payoutAccountError }] = await Promise.all([
        supabase.from('artist_payouts').select(payoutColumns).eq('artist_id', artist.id).order('created_at', { ascending: false }),
        supabase.from('artist_payout_accounts').select('artist_id,account_holder_name,bank_account_number_masked,ifsc_code,bank_name,branch_name,upi_id,verified_at,updated_at').eq('artist_id', artist.id).maybeSingle(),
      ]);
      if (payoutError) throw payoutError;
      if (payoutAccountError) throw payoutAccountError;
      const painterOrders = new Map();
      if (creatorRole === 'Painter') {
        const ids = [...new Set((payouts || []).map((row) => row.order_id).filter(Boolean))];
        for (let offset = 0; offset < ids.length; offset += 100) {
          const { data, error } = await supabase.from('orders').select('id,is_test_order,items')
            .in('id', ids.slice(offset, offset + 100));
          if (error) throw error;
          for (const order of data || []) painterOrders.set(order.id, order);
        }
      }
      // Art O Adda artists see one clean 70/30 split. Merge the separate 15%
      // mentor and 15% Artiste platform allocations before returning the ledger;
      // never expose the internal mentor allocation as a separate field.
      ledger = (payouts || []).filter((row) => !painterOrders.get(row.order_id)?.is_test_order).map((payout) => {
        const items = painterOrders.get(payout.order_id)?.items;
        const row = Array.isArray(items) ? { ...payout, painting_titles: items
          .filter((item) => item?.artist_id === artist.id)
          .map((item) => item.title || item.painting_title).filter(Boolean) } : payout;
        if (String(row.organization_name || '').trim() !== ART_O_ADDA_NAME) return row;
        const { organization_fee: _organizationFee, organization_name: _organizationName, ...publicRow } = row;
        return { ...publicRow, platform_fee: Number(row.platform_fee || 0) + Number(row.organization_fee || 0) };
      });
      for (const row of ledger) {
        if (row.payout_proof_url) {
          const { data: signed } = await supabase.storage.from('payout-proofs').createSignedUrl(row.payout_proof_url, 60 * 60);
          row.payout_proof_signed_url = signed?.signedUrl || '';
        }
      }
      payoutAccount = payout || null;
      if (creatorRole === 'Painter') {
        // Dispatch cards are supplemental to the Artist Portal. A missing
        // migration column, transient Supabase error, or malformed shipment
        // must never turn an otherwise valid Artist login into a 401/logout.
        try {
          const { data: artistShipments, error: artistShipmentsError } = await supabase.from('order_shipments')
            .select('id,order_id,artist_id,artist_name,courier_id,courier_name,items,shiprocket_order_id,shiprocket_shipment_id,awb_code,tracking_url,shipment_status,shipment_note,tracking_status,tracking_history,latest_scan_location,latest_scan_at,delivery_executive_name,delivery_executive_phone,dispatch_note,pickup_scheduled_date,edd,pickup_requested_at,packed_at,fulfillment_status,shipping_label_url,pickup_pincode,pickup_operation_status,last_fulfillment_error')
            .eq('artist_id', artist.id).order('created_at', { ascending: false });
          if (artistShipmentsError) throw artistShipmentsError;
          const orderIds = [...new Set((artistShipments || []).map((row) => row.order_id).filter(Boolean))];
          if (orderIds.length) {
            const { data: relatedOrders, error: relatedOrdersError } = await supabase.from('orders')
              .select('id,merchant_order_ref,status,paid_at,created_at,customer_name,buyer_name,painting_title')
              .in('id', orderIds);
            if (relatedOrdersError) throw relatedOrdersError;
            const orderById = new Map((relatedOrders || []).map((row) => [String(row.id), row]));
            const ownItems = shipment => Array.isArray(shipment.items) ? shipment.items.filter(item =>
              item && typeof item === 'object' && !Array.isArray(item)
              && (!item.artist_id || String(item.artist_id) === String(artist.id))
            ) : [];
            fulfilmentOrders = (artistShipments || []).filter((shipment) => {
              if (!shipment || typeof shipment !== 'object') return false;
              const related = orderById.get(String(shipment.order_id || ''));
              const courierId = shipment.courier_id === null || shipment.courier_id === undefined || shipment.courier_id === ''
                ? null : Number(shipment.courier_id);
              const isLocalCollection = courierId !== null && Number.isFinite(courierId) && courierId < 0;
              const items = ownItems(shipment);
              // Painter-owned shipment rows remain visible even if the historical
              // order item JSON is missing; the UI supplies safe display fallbacks.
              const containsPainting = Array.isArray(shipment.items) && shipment.items.length
                ? items.some((item) => item.category !== 'Photography' && item.print_lab_managed !== true && item.packing_mode !== 'partner')
                : creatorRole === 'Painter' && String(shipment.artist_id || '') === String(artist.id || '');
              return related && String(related.status || '').toLowerCase() === 'paid'
                && !isLocalCollection
                && containsPainting;
            }).map((shipment) => ({ ...shipment, items: ownItems(shipment), order: orderById.get(String(shipment.order_id || '')) }));
          }
        } catch (dispatchLoadError) {
          console.error('[Artist Portal] Optional dispatch-order load failed:', dispatchLoadError?.message || dispatchLoadError);
          fulfilmentOrders = [];
        }
      }
      application = await getLatestArtistApplication(supabase, artist.id);
      if (creatorRole === 'Photographer') {
        if (application && typeof application === 'object') {
          const { commission_rate: _applicationCommissionRate, approval_tier: _applicationApprovalTier, artist_share: _applicationArtistShare, platform_share: _applicationPlatformShare, ...photographerApplication } = application;
          application = photographerApplication;
        }
      }

      const profileComplete = Boolean(artist.artist_name && artist.bio && artist.whatsapp_number && artist.email && artist.city && artist.state && (creatorRole === 'Photographer' || (artist.pickup_address && artist.pickup_phone && artist.pickup_locality && /^\d{6}$/.test(String(artist.pickup_pincode || '')))));
      // Automatically activate complete, IFSC-verified studios. The explicit
      // owner-controlled is_suspended flag always takes precedence.
      if (profileComplete && !artist.is_suspended && !artist.is_approved && await isArtistFoundingApproved(supabase, artist)) {
        const { data: activated, error: activateError } = await supabase.from('artists').update({ approved: true, is_approved: true }).eq('id', artist.id).eq('is_suspended', false).select('*').single();
        if (activateError) throw activateError;
        artist = activated;
        const { error: paintingsError } = await supabase.from('paintings').update({ artist_name: artist.artist_name, avatar_url: artist.profile_photo_url || artist.avatar_url || '' }).eq('artist_id', artist.id).eq('is_sold', false);
        if (paintingsError) throw paintingsError;
      }
    }
    if (artist) {
      if (creatorRole === 'Photographer') {
        const { commission_rate: _commissionRate, approval_tier: _approvalTier, artist_share: _artistShare, platform_share: _platformShare, ...photographerArtist } = artist;
        artist = photographerArtist;
      }
      const resolvedProfilePhoto = await resolveArtistProfilePhotoUrl(supabase, artist);
      artist = { ...artist, avatar_url: resolvedProfilePhoto || artist.profile_photo_url || artist.avatar_url || '' };
      if ((creatorRole === 'Photographer' || artist.organization_name === 'Art O Adda') && artist.signature_storage_path) {
        const { data: signedSignature } = await supabase.storage.from('coa-assets').createSignedUrl(artist.signature_storage_path, 60 * 60);
        artist.signature_preview_url = signedSignature?.signedUrl || '';
      }
    }
    return NextResponse.json({ artist, ledger, payoutAccount, application, fulfilmentOrders, user: { id: user.id, email: user.email } }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('[Artist Portal] Profile data load failed:', error?.message || error);
    return NextResponse.json({ error: error.message || 'Artist profile data could not be loaded.' }, { status: 500 });
  }
}

export async function POST(request) {
  let uploaded = null;
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    let photoPath = '';
    let form;
    if ((request.headers.get('content-type') || '').includes('application/json')) {
      const payload = await request.json();
      photoPath = String(payload.photo_path || '');
      form = new FormData();
      for (const [key, value] of Object.entries(payload || {})) { if (key !== 'photo_path' && value !== null && value !== undefined) form.set(key, String(value)); }
    } else { form = await request.formData(); }
    const artistName = String(form.get('artist_name') || '').trim();
    const creatorRole = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
    const bio = String(form.get('bio') || '').trim();
    const city = String(form.get('city') || '').trim();
    const state = String(form.get('state') || '').trim();
    const pickupAddress = String(form.get('pickup_address') || '').trim();
    const pickupContactName = String(form.get('pickup_contact_name') || '').trim();
    const pickupPhoneDigits = normaliseIndianPhone(form.get('pickup_phone'));
    const pickupLandmark = String(form.get('pickup_landmark') || '').trim();
    const pickupLocality = String(form.get('pickup_locality') || '').trim();
    const pickupPincode = String(form.get('pickup_pincode') || '').trim();
    const pickupLocation = String(form.get('pickup_location') || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary').trim();
    const photographer = creatorRole === 'Photographer';
    const photo = form.get('photo');
    const whatsappDigits = normaliseIndianPhone(form.get('whatsapp_number'));
    const missingCoreProfile = !artistName || artistName.length > 100 || !bio || bio.length > 1200 || !/^\d{10}$/.test(whatsappDigits) || !user.email || !city || !state;
    const missingPainterPickup = !photographer && (!pickupAddress || !pickupContactName || !/^\d{10}$/.test(pickupPhoneDigits) || !pickupLocality || !/^\d{6}$/.test(pickupPincode) || !pickupLocation);
    if (missingCoreProfile || missingPainterPickup) {
      return NextResponse.json({ error: photographer ? 'Complete your Creator name, WhatsApp number, verified email, Artist Bio, city and State / UT.' : 'Complete your Creator / Studio name, WhatsApp number, verified email, Artist Bio, pickup contact name and mobile number, street address, locality, city, State / UT and valid 6-digit pickup PIN code. Landmark is optional.' }, { status: 400 });
    }
    const supabase = requireServiceRole();
    let { data: existing, error: existingError } = await supabase.from('artists').select('id,profile_photo_url,avatar_url,is_approved,is_suspended,is_founding_artist,creator_role,phone,whatsapp_number,instagram_handle,pickup_address,pickup_contact_name,pickup_phone,pickup_landmark,pickup_locality,pickup_pincode,pickup_location,city,state,organization_name,organization_owner_name,commission_rate,organization_commission_rate').eq('user_id', user.id).eq('creator_role', creatorRole).maybeSingle();
    if (!existing && creatorRole === 'Painter' && !existingError) {
      const legacy = await supabase.from('artists').select('id,profile_photo_url,avatar_url,is_approved,is_suspended,is_founding_artist,creator_role,phone,whatsapp_number,instagram_handle,pickup_address,pickup_contact_name,pickup_phone,pickup_landmark,pickup_locality,pickup_pincode,pickup_location,city,state,organization_name,organization_owner_name,commission_rate,organization_commission_rate').eq('user_id', user.id).is('creator_role', null).maybeSingle();
      existing = legacy.data || null;
      existingError = legacy.error;
    }
    if (existingError) throw existingError;
    if (!existing) {
      return NextResponse.json({ error: 'No Artist profile is registered for this email. Sign up through the Artist Portal first.' }, { status: 403 });
    }
    const joining = !photographer && form.get('organization_name') === ART_O_ADDA_NAME && existing.organization_name !== ART_O_ADDA_NAME;
    if (joining && !isArtOAddaSessionRequest(request)) {
      return NextResponse.json({ error: 'Unlock Art O Adda again to save this collective profile.' }, { status: 401 });
    }
    const isArtOAdda = !photographer && (joining || existing.organization_name === ART_O_ADDA_NAME);
    if (!isArtOAdda && !(await isArtistFoundingApproved(supabase, existing))) {
      return NextResponse.json({ error: 'Locked — This section will only open once Artiste™ approves your Founding Artist application.' }, { status: 403 });
    }
    let profilePhotoUrl = existing.profile_photo_url || existing.avatar_url || '';
    if (photoPath) {
      if (!new RegExp(`^${user.id}/[a-f0-9-]{36}\\.(jpg|png|webp|avif)$`, 'i').test(photoPath)) return NextResponse.json({ error: 'The profile photo upload path is invalid.' }, { status: 400 });
      const folder = photoPath.slice(0, photoPath.lastIndexOf('/'));
      const name = photoPath.split('/').pop();
      const { data: stored, error: listError } = await supabase.storage.from('artist-profiles').list(folder, { limit: 50 });
      if (listError) throw listError;
      if (!(stored || []).some((file) => file.name === name)) return NextResponse.json({ error: 'The profile photo has not finished uploading.' }, { status: 400 });
      uploaded = photoPath;
      profilePhotoUrl = supabase.storage.from('artist-profiles').getPublicUrl(photoPath).data.publicUrl;
    } else if (photo && typeof photo.arrayBuffer === 'function' && photo.size > 0) {
      if (!types.has(photo.type) || photo.size > 10 * 1024 * 1024) return NextResponse.json({ error: 'Use a JPG, PNG, WEBP, or AVIF profile photo up to 10 MB.' }, { status: 400 });
      uploaded = `${user.id}/${crypto.randomUUID()}.${ext[photo.type]}`;
      const { error: uploadError } = await supabase.storage.from('artist-profiles').upload(uploaded, Buffer.from(await photo.arrayBuffer()), { contentType: photo.type, cacheControl: '31536000', upsert: false });
      if (uploadError) throw uploadError;
      profilePhotoUrl = supabase.storage.from('artist-profiles').getPublicUrl(uploaded).data.publicUrl;
    }
    const row = {
      user_id: user.id,
      email: String(user.email || '').toLowerCase(),
      phone: photographer ? (existing?.phone || `+91${whatsappDigits}`) : `+91${pickupPhoneDigits}`,
      whatsapp_number: `+91${whatsappDigits}`,
      instagram_handle: form.has('instagram_handle') ? String(form.get('instagram_handle') || '').trim().replace(/^@/, '') : (existing?.instagram_handle || ''),
      artist_name: artistName,
      creator_role: creatorRole,
      bio,
      city,
      state,
      profile_photo_url: profilePhotoUrl,
      avatar_url: profilePhotoUrl,
      // Photographer fulfilment is handled by the central print lab. Preserve any
      // historical pickup data without requiring or overwriting it. Painters keep
      // the original studio-pickup workflow and validation unchanged.
      pickup_address: photographer ? (existing?.pickup_address || '') : pickupAddress,
      pickup_contact_name: photographer ? (existing?.pickup_contact_name || '') : pickupContactName,
      pickup_phone: photographer ? (existing?.pickup_phone || '') : `+91${pickupPhoneDigits}`,
      pickup_landmark: photographer ? (existing?.pickup_landmark || '') : (pickupLandmark || ''),
      pickup_locality: photographer ? (existing?.pickup_locality || '') : pickupLocality,
      pickup_pincode: photographer ? (existing?.pickup_pincode || '') : pickupPincode,
      pickup_location: photographer ? (existing?.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary') : pickupLocation,
      ...(isArtOAdda ? { is_founding_artist:false, organization_name: ART_O_ADDA_NAME, organization_owner_name: ART_O_ADDA_OWNER, commission_rate: 0.30, organization_commission_rate: 0.15 } : {}),
      is_suspended: Boolean(existing?.is_suspended),
      // Art O Adda collective members are activated immediately; solo creators retain existing approval logic.
      approved: !existing?.is_suspended,
      is_approved: !existing?.is_suspended,
    };
    const { data: saved, error } = await supabase.from('artists').upsert(row, { onConflict: 'user_id,creator_role' }).select('*').single();
    if (error) throw error;
    let data = saved;
    if (!saved.is_suspended && !saved.is_approved) {
      const { data: activated, error: activateError } = await supabase.from('artists').update({ approved: true, is_approved: true }).eq('id', saved.id).eq('is_suspended', false).select('*').single();
      if (activateError) throw activateError;
      data = activated;
    }
    try {
      const { error: metadataError } = await supabase.auth.admin.updateUserById(user.id, {
        user_metadata: { ...(user.user_metadata || {}), account_type: 'artist', artist_name: artistName, creator_role: creatorRole, brand: 'Artiste' },
      });
      if (metadataError) console.error('Could not sync Artist role to Auth metadata:', metadataError.message);
    } catch (metadataError) { console.error('Could not sync Artist role to Auth metadata:', metadataError?.message || metadataError); }
    const { error: attributionError } = await supabase.from('paintings').update({
      artist_name: artistName,
      avatar_url: profilePhotoUrl,
    }).eq('artist_id', data.id).eq('is_sold', false);
    if (attributionError) throw attributionError;
    const message = data.is_suspended
      ? 'Your Artist profile details were saved. Your studio is currently suspended by the Artiste™ owner.'
      : data.is_approved
        ? 'Your Artist studio is active. You can publish artwork immediately.'
        : 'Artist profile saved. Your studio is active; bank details can be added later from Studio Profile.';
    return NextResponse.json({ artist: { ...data, avatar_url: data.profile_photo_url || data.avatar_url || '' }, message }, { status: 201 });
  } catch (error) {
    if (uploaded) { try { await requireServiceRole().storage.from('artist-profiles').remove([uploaded]); } catch {} }
    return NextResponse.json({ error: error.message || 'Could not save Artist profile.' }, { status: 400 });
  }
}
