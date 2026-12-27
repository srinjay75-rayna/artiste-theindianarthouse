import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { buildCoaPdf } from '@/lib/coaGenerator';
import { paintingSurface } from '@/lib/painting-coa';
import { sendArtOAddaMentorOrderEmail } from '@/lib/art-o-adda-mentor-notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ORGANIZATION = 'Art O Adda';
const safeString = (value) => String(value ?? '').trim();
const roundMoney = (value) => Math.round(Number(value || 0) * 100) / 100;

function jsonError(message, status = 400) {
  return NextResponse.json({ ok: false, error: message }, {
    status,
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}

function paintingDimensions(painting) {
  const saved = safeString(painting.dimensions);
  if (saved) return saved;
  const width = Number(painting.artwork_width_in || 0);
  const height = Number(painting.artwork_height_in || 0);
  return width > 0 && height > 0 ? `${width} × ${height} in` : 'Dimensions not recorded';
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return jsonError('Host authentication required.', 401);

  try {
    const body = await request.json().catch(() => ({}));
    const selectedPaintingId = safeString(body.paintingId);
    const supabase = requireServiceRole();

    const { data: settings, error: settingsError } = await supabase.from('photography_global_settings')
      .select('art_o_adda_mentor_contact')
      .eq('id', 1)
      .maybeSingle();
    if (settingsError) throw settingsError;

    const contact = settings?.art_o_adda_mentor_contact && typeof settings.art_o_adda_mentor_contact === 'object'
      ? settings.art_o_adda_mentor_contact : {};
    const recipient = safeString(contact.email).toLowerCase();
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      return jsonError('Sri Pranab Roy must save a valid order and Painting COA notification email in the Mentor Portal first.', 409);
    }

    const { data: artistRows, error: artistsError } = await supabase.from('artists')
      .select('id,artist_name,organization_name,signature_storage_path')
      .eq('organization_name', ORGANIZATION);
    if (artistsError) throw artistsError;
    const artists = artistRows || [];
    const artistIds = artists.map((artist) => artist.id).filter(Boolean);
    if (!artistIds.length) return jsonError('No Art O Adda artist profiles were found for the test COA.', 404);

    const { data: paintingRows, error: paintingsError } = await supabase.from('paintings')
      .select('id,title,medium,delivery_format,delivery_format_other,dimensions,artwork_width_in,artwork_height_in,price,artist_id,category,stock_quantity,created_at')
      .in('artist_id', artistIds)
      .order('created_at', { ascending: false })
      .limit(100);
    if (paintingsError) throw paintingsError;

    const paintings = (paintingRows || []).filter((painting) =>
      String(painting.category || 'Painting').toLowerCase() !== 'photography'
    );
    const painting = selectedPaintingId
      ? paintings.find((item) => String(item.id) === selectedPaintingId)
      : paintings[0];
    if (!painting) {
      return jsonError(selectedPaintingId
        ? 'The selected painting is not an Art O Adda original painting.'
        : 'No Art O Adda original paintings are available for a test COA.', 404);
    }

    const artist = artists.find((item) => String(item.id) === String(painting.artist_id));
    if (!artist) return jsonError('The selected painting’s contributing Art O Adda artist could not be resolved.', 409);

    const artistName = safeString(artist.artist_name) || 'Art O Adda Artist';
    const title = safeString(painting.title) || 'Untitled Original Painting';
    const dimensions = paintingDimensions(painting);
    const medium = safeString(painting.medium) || 'Original fine art';
    const surface = paintingSurface(painting);
    const amount = roundMoney(painting.price);
    const issuedAt = new Date().toISOString();
    const reference = `TEST-ONLY-ART-O-ADDA-${Date.now().toString(36).toUpperCase()}`;
    const serial = `TEST-ONLY-${Date.now().toString(36).toUpperCase()}`;
    const item = {
      ...painting,
      title,
      artist_id: artist.id,
      artist_name: artistName,
      organization_name: ORGANIZATION,
      dimensions,
      medium,
      price: amount,
      self_packing_cost: 0,
      artist_payout: roundMoney(amount * 0.70),
      organization_fee: roundMoney(amount * 0.15),
      platform_fee: roundMoney(amount * 0.15),
      edition_number: 1,
      edition_total: 1,
    };
    const sampleOrder = {
      id: reference,
      order_ref: reference,
      merchant_order_ref: reference,
      customer_name: 'TEST-ONLY · Sri Pranab Roy',
      customer_email: recipient,
      customer_phone: 'TEST-ONLY · No buyer or courier contact',
      shipping_address: 'TEST ONLY — no shipment, pickup or delivery will be created.',
      paid_at: issuedAt,
      shipping_amount: 0,
      total_amount: amount,
    };

    // This directly builds an in-memory PDF. It does not upload a certificate,
    // insert an order, reserve inventory, or call any checkout/shipping service.
    const coaBytes = await buildCoaPdf(supabase, {
      painting_original: true,
      test_only: true,
      organization_name: ORGANIZATION,
      serial_no: serial,
      issued_at: issuedAt,
      collector_name: 'TEST-ONLY · Sri Pranab Roy',
      collector_email: recipient,
      artwork_title: title,
      artist_name: artistName,
      artist_id: artist.id,
      signature_storage_path: safeString(artist.signature_storage_path),
      require_artist_signature: Boolean(safeString(artist.signature_storage_path)),
      artist_signature_owner_id: artist.id,
      edition_number: 1,
      edition_total: 1,
      size: dimensions,
      medium,
      surface,
      substrate: `${medium} · ${surface}`,
      item,
      order: sampleOrder,
    });

    if (!Buffer.isBuffer(coaBytes) || coaBytes.length < 8 || coaBytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new Error('The generated TEST-ONLY Painting COA is not a valid PDF.');
    }

    const emailResult = await sendArtOAddaMentorOrderEmail(supabase, sampleOrder, [item], [
      { status: 'fulfilled', value: { bytes: coaBytes, certificate: { serial_no: serial } } },
    ]);
    if (!emailResult?.sent) return jsonError(emailResult?.reason || 'SMTP did not accept the mentor test email.', 502);

    return NextResponse.json({
      ok: true,
      recipient: emailResult.recipient || recipient,
      reference,
      attachmentCount: emailResult.attachmentCount || 1,
      attachment_filename: `Artiste-Painting-COA-${serial}.pdf`,
      painting: { id: painting.id, title, artist_name: artistName },
      mentor_share: emailResult.mentorShare || `₹${roundMoney(amount * 0.15).toFixed(2)}`,
      message: 'SMTP accepted the TEST-ONLY Art O Adda order and Painting COA email. No order or stock was changed.',
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Art O Adda mentor test email failed:', error?.message || error);
    return jsonError(error?.message || 'Could not send the TEST-ONLY Art O Adda mentor email.', 500);
  }
}
