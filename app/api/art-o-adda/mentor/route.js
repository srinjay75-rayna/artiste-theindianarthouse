import { payoutEligibleAt } from '@/lib/payout-hold';
import { NextResponse, after } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { warmApprovedPaintingById } from '@/lib/inclusive-slab-pricing';
import { encryptPayoutValue } from '@/lib/encryption';
import {
  PRANAB_ROY_COOKIE,
  createPranabRoySession,
  isPranabRoyAuthenticated,
  verifyPranabRoyPasscode,
} from '@/lib/pranab-roy-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ORGANIZATION = 'Art O Adda';
const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function jsonError(message, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function loadOrganizationArtists(supabase) {
  const { data, error } = await supabase.from('artists')
    .select('id,artist_name,organization_name,creator_role')
    .eq('organization_name', ORGANIZATION);
  if (error) throw error;
  return data || [];
}

function storagePathFromPublicUrl(value, bucket) {
  try {
    const url = new URL(String(value || ''));
    const marker = `/storage/v1/object/public/${bucket}/`;
    const index = url.pathname.indexOf(marker);
    if (index < 0) return '';
    const path = decodeURIComponent(url.pathname.slice(index + marker.length));
    return path && !path.split('/').some((part) => part === '..') ? path : '';
  } catch {
    return '';
  }
}

function normalizeIndianMobile(value, label) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) throw new Error(`${label} must be a valid 10-digit Indian mobile number.`);
  return digits;
}

async function lookupIfsc(ifsc) {
  const response = await fetch(`https://ifsc.razorpay.com/${encodeURIComponent(ifsc)}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 404) throw new Error('The IFSC code was not found in the Razorpay IFSC directory.');
  if (!response.ok) throw new Error('The IFSC verification service is temporarily unavailable.');
  const data = await response.json();
  if (String(data.IFSC || '').toUpperCase() !== ifsc || !data.BANK || !data.BRANCH) {
    throw new Error('The IFSC details could not be verified.');
  }
  return data;
}

function safeMentorContact(contact = {}) {
  const { bank_account_number_encrypted: _encrypted, ...safe } = contact;
  return {
    email: String(safe.email || ''),
    phone: String(safe.phone || ''),
    whatsapp: String(safe.whatsapp || ''),
    account_holder_name: String(safe.account_holder_name || ''),
    bank_account_number_masked: String(safe.bank_account_number_masked || ''),
    ifsc_code: String(safe.ifsc_code || ''),
    bank_name: String(safe.bank_name || ''),
    branch_name: String(safe.branch_name || ''),
    upi_id: String(safe.upi_id || ''),
    verified_at: String(safe.verified_at || ''),
    payout_note: String(safe.payout_note || ''),
  };
}

async function getDashboardData(supabase) {
  const [{ data: settingsRow, error: settingsError }, artists] = await Promise.all([
    supabase.from('photography_global_settings').select('art_o_adda_mentor_contact').eq('id', 1).maybeSingle(),
    loadOrganizationArtists(supabase),
  ]);
  if (settingsError) throw settingsError;
  const mentorContact = settingsRow?.art_o_adda_mentor_contact && typeof settingsRow.art_o_adda_mentor_contact === 'object'
    ? settingsRow.art_o_adda_mentor_contact : {};
  const artistIds = artists.map((artist) => artist.id);
  const artistById = new Map(artists.map((artist) => [String(artist.id), artist]));
  let paintings = [];
  let payouts = [];

  if (artistIds.length) {
    const { data: paintingRows, error: paintingsError } = await supabase.from('paintings')
      .select('id,title,medium,image_url,dimensions,artwork_width_in,artwork_height_in,price,presentation_options,collective_pricing_pending,is_approved,is_sold,stock_quantity,category,artist_id,created_at')
      .in('artist_id', artistIds)
      .order('created_at', { ascending: false });
    if (paintingsError) throw paintingsError;
    paintings = (paintingRows || [])
      .filter((painting) => String(painting.category || 'Painting').toLowerCase() !== 'photography')
      .map((painting) => {
        const artist = artistById.get(String(painting.artist_id));
        const remainingStock = painting.is_sold === true ? 0 : Math.max(0, Number(painting.stock_quantity ?? 1));
        const isSold = painting.is_sold === true || remainingStock <= 0;
        return {
          ...painting,
          stock_quantity: remainingStock,
          image_url: String(painting.image_url || ''),
          medium: String(painting.medium || ''),
          artist_name: artist?.artist_name || 'Art O Adda Artist',
          status: isSold ? 'Sold' : painting.is_approved === true ? 'Listed / Available' : painting.collective_pricing_pending ? 'Awaiting pricing' : 'Delisted',
          dimensions_display: painting.dimensions || (
            Number(painting.artwork_width_in) > 0 && Number(painting.artwork_height_in) > 0
              ? `${painting.artwork_width_in} × ${painting.artwork_height_in} in`
              : 'Dimensions not recorded'
          ),
        };
      });

    const { data: payoutRows, error: payoutsError } = await supabase.from('artist_payouts')
      .select('id,delivered_at,payout_available_at,order_id,order_ref,artist_id,artist_name,gross_amount,organization_fee,organization_payout_status,organization_paid_amount,organization_paid_at,organization_utr,created_at')
      .eq('organization_name', ORGANIZATION)
      .order('created_at', { ascending: false });
    if (payoutsError) throw payoutsError;
    // The Host Vault leaves test orders out of live totals; do the same here so
    // both portals always show the same mentor figures.
    const { data: testOrders, error: testOrdersError } = await supabase.from('orders').select('id').eq('is_test_order', true);
    if (testOrdersError) console.warn('Test-order lookup for the mentor portal failed:', testOrdersError.message);
    const testOrderIds = new Set((testOrders || []).map((order) => String(order.id)));
    payouts = (payoutRows || []).filter((row) => !testOrderIds.has(String(row.order_id))).map((row) => ({
      ...row,
      artist_name: row.artist_name || artistById.get(String(row.artist_id))?.artist_name || 'Art O Adda Artist',
      organization_fee: money(row.organization_fee),
      organization_paid_amount: money(row.organization_paid_amount),
      organization_payout_status: String(row.organization_payout_status || 'Pending'),
      organization_utr: String(row.organization_utr || ''),
    }));
  }

  const receivable = money(payouts.reduce((sum, row) => sum + Number(row.organization_fee || 0), 0));
  const received = money(payouts.reduce((sum, row) => sum + Math.min(Number(row.organization_fee || 0), Number(row.organization_paid_amount || 0)), 0));
  return {
    organization: ORGANIZATION,
    mentor: 'Sri Pranab Roy',
    artist_names: artists.filter(a => a.creator_role !== 'Photographer').map(a => a.artist_name),
    mentor_contact: safeMentorContact(mentorContact),
    paintings,
    payouts,
    totals: { receivable, received, pending: money(Math.max(0, receivable - received)) },
  };
}

export async function GET(request) {
  if (!isPranabRoyAuthenticated(request)) return jsonError('Mentor login required.', 401);
  try {
    const dashboard = await getDashboardData(requireServiceRole());
    return NextResponse.json(dashboard, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Art O Adda mentor dashboard load failed:', error?.message || error);
    return jsonError(error?.message || 'Could not load the mentor dashboard.', 500);
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const action = String(body?.action || '').trim();

    if (action === 'login') {
      if (!verifyPranabRoyPasscode(body?.passcode)) return jsonError('The mentor passcode is incorrect.', 401);
      const session = createPranabRoySession();
      const response = NextResponse.json({ ok: true, message: 'Mentor portal unlocked.' }, { headers: { 'Cache-Control': 'no-store' } });
      response.cookies.set(PRANAB_ROY_COOKIE, session.token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
        maxAge: session.maxAge,
      });
      return response;
    }

    if (action === 'logout') {
      const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
      response.cookies.set(PRANAB_ROY_COOKIE, '', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
        maxAge: 0,
        expires: new Date(0),
      });
      return response;
    }

    if (!isPranabRoyAuthenticated(request)) return jsonError('Mentor login required.', 401);
    const supabase = requireServiceRole();

    if (action === 'save_mentor_contact') {
      const email = String(body?.email || '').trim().toLowerCase();
      if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) return jsonError('Enter a valid mentor order and COA notification email address.');
      let phone; let whatsapp;
      try {
        phone = normalizeIndianMobile(body?.phone, 'Primary phone');
        whatsapp = normalizeIndianMobile(body?.whatsapp, 'WhatsApp number');
      } catch (validationError) {
        return jsonError(validationError.message);
      }
      const accountHolder = String(body?.account_holder_name || '').trim();
      const accountNumber = String(body?.bank_account_number || '').replace(/\s/g, '');
      const confirmNumber = String(body?.confirm_bank_account_number || '').replace(/\s/g, '');
      const ifsc = String(body?.ifsc_code || '').trim().toUpperCase();
      const upi = String(body?.upi_id || '').trim();
      const payout_note = String(body?.payout_note || '').trim();
      if (accountHolder.length < 2 || accountHolder.length > 120) return jsonError('Enter the mentor bank account holder name.');
      if (!/^\d{8,20}$/.test(accountNumber)) return jsonError('Enter a bank account number containing 8–20 digits.');
      if (accountNumber !== confirmNumber) return jsonError('Bank account number and confirmation do not match.');
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) return jsonError('Enter a valid 11-character IFSC code.');
      if (upi && !/^[\w.-]{2,256}@[\w.-]{2,64}$/.test(upi)) return jsonError('Enter a valid UPI ID, or leave it blank.');
      if (payout_note.length > 300) return jsonError('The optional payout note must be 300 characters or fewer.');
      const bank = await lookupIfsc(ifsc);
      const mentor_contact = {
        email,
        phone,
        whatsapp,
        account_holder_name: accountHolder,
        bank_account_number_encrypted: encryptPayoutValue(accountNumber),
        bank_account_number_masked: `XXXX${accountNumber.slice(-4)}`,
        ifsc_code: ifsc,
        bank_name: String(bank.BANK),
        branch_name: String(bank.BRANCH),
        bank_address: String(bank.ADDRESS || ''),
        bank_city: String(bank.CITY || ''),
        bank_state: String(bank.STATE || ''),
        upi_id: upi || '',
        verified_at: new Date().toISOString(),
        payout_note,
      };
      const { error: saveError } = await supabase.from('photography_global_settings')
        .upsert({ id: 1, art_o_adda_mentor_contact: mentor_contact }, { onConflict: 'id' });
      if (saveError) throw saveError;
      return NextResponse.json({ ok: true, mentor_contact: safeMentorContact(mentor_contact), message: 'Mentor contact and IFSC-verified payout details saved securely.' }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
    }

    const artists = await loadOrganizationArtists(supabase);
    const artistIds = artists.map((artist) => artist.id);
    const artistIdSet = new Set(artistIds.map(String));

    if (action === 'set_painting_status') {
      const paintingId = String(body?.paintingId || '');
      if (!UUID_PATTERN.test(paintingId) || typeof body?.is_approved !== 'boolean') return jsonError('A valid painting and Live / Delisted status are required.');
      const { data: painting, error: readError } = await supabase.from('paintings')
        .select('id,artist_id,is_sold,stock_quantity,collective_pricing_pending')
        .eq('id', paintingId).maybeSingle();
      if (readError) throw readError;
      if (!painting || !artistIdSet.has(String(painting.artist_id))) return jsonError('This painting does not belong to the Art O Adda collective.', 404);
      if (painting.is_sold === true || Number(painting.stock_quantity ?? 1) <= 0) return jsonError('A sold painting cannot be relisted.');
      if (body.artworkPrice !== undefined && body.is_approved === true) {
        const { error } = await supabase.rpc('approve_collective_painting', {
          p_id: paintingId, p_price: body.artworkPrice, p_packing: body.packing,
        });
        if (error) return NextResponse.json({ error: error.message }, { status: 409 });
        after(async () => { try { await warmApprovedPaintingById(supabase, paintingId); } catch (warmError) { console.error('Inclusive mentor approval price warm-up failed:', warmError); } });
        return NextResponse.json({ ok: true, message: 'Painting approved and published.' });
      }
      if (body.is_approved && painting.collective_pricing_pending) return jsonError('Enter the artwork price and packing charge before publishing this painting.', 409);
      const { error: updateError } = await supabase.from('paintings')
        .update({ is_approved: body.is_approved })
        .eq('id', paintingId);
      if (updateError) throw updateError;
      if (body.is_approved) after(async () => { try { await warmApprovedPaintingById(supabase, paintingId); } catch (warmError) { console.error('Inclusive mentor approval price warm-up failed:', warmError); } });
      return NextResponse.json({ ok: true, message: body.is_approved ? 'Painting relisted.' : 'Painting delisted.' });
    }

    if (action === 'delete_painting') {
      const paintingId = String(body?.paintingId || '');
      if (!UUID_PATTERN.test(paintingId)) return jsonError('A valid painting is required.');
      const { data: painting, error: readError } = await supabase.from('paintings')
        .select('id,artist_id,title,is_sold,stock_quantity,image_url,gallery_images,master_storage_paths,high_res_storage_path,framed_storage_path')
        .eq('id', paintingId).maybeSingle();
      if (readError) throw readError;
      if (!painting || !artistIdSet.has(String(painting.artist_id))) return jsonError('This painting does not belong to the Art O Adda collective.', 404);
      if (painting.is_sold === true || Number(painting.stock_quantity ?? 1) <= 0) return jsonError('Sold paintings cannot be deleted from the mentor portal.');
      const { error: deleteError } = await supabase.from('paintings').delete().eq('id', paintingId);
      if (deleteError) throw deleteError;
      const previewPaths = [painting.image_url, ...(Array.isArray(painting.gallery_images) ? painting.gallery_images : [])]
        .map((url) => storagePathFromPublicUrl(url, 'artworks')).filter(Boolean);
      const masterPaths = [
        ...(Array.isArray(painting.master_storage_paths) ? painting.master_storage_paths : []),
        painting.high_res_storage_path,
        painting.framed_storage_path,
      ].map((value) => String(value || '').replace(/^\/+/, '')).filter((path) => path.startsWith('artist-masters/') && !path.split('/').includes('..'));
      if (previewPaths.length) {
        const { error } = await supabase.storage.from('artworks').remove([...new Set(previewPaths)]);
        if (error) console.warn('Mentor painting preview cleanup failed:', error.message);
      }
      if (masterPaths.length) {
        const { error } = await supabase.storage.from('artist-masters').remove([...new Set(masterPaths.flatMap((path) => path.startsWith('artist-masters/mentor/') ? [path] : [path.replace(/^artist-masters\//, '')]))]);
        if (error) console.warn('Mentor painting master cleanup failed:', error.message);
      }
      return NextResponse.json({ ok: true, message: 'Unsold painting deleted.' });
    }

    if (action === 'mark_payout_received') {
      const payoutId = String(body?.payoutId || '');
      const utr = String(body?.utr || '').trim();
      if (!UUID_PATTERN.test(payoutId)) return jsonError('A valid mentor payout record is required.');
      if (utr.length > 200) return jsonError('The UTR / note must be 200 characters or fewer.');
      const { data: payout, error: payoutReadError } = await supabase.from('artist_payouts')
        .select('id,delivered_at,payout_available_at,artist_id,organization_name,organization_fee,organization_paid_amount,organization_payout_status')
        .eq('id', payoutId).maybeSingle();
      if (payoutReadError) throw payoutReadError;
      if (!payout || payout.organization_name !== ORGANIZATION || !artistIdSet.has(String(payout.artist_id))) return jsonError('This mentor share record was not found.', 404);
      if (String(payout.organization_payout_status || '').toLowerCase() === 'paid') {
        return NextResponse.json({ ok: true, message: 'This mentor share is already marked as received.' });
      }
      if (Date.now() < payoutEligibleAt(payout)) return jsonError('The mentor share unlocks 72 hours after confirmed delivery.', 409);
      const amount = money(payout.organization_fee);
      const { error: updateError } = await supabase.from('artist_payouts').update({
        organization_payout_status: 'Paid',
        organization_paid_amount: amount,
        organization_paid_at: new Date().toISOString(),
        organization_utr: utr,
      }).eq('id', payoutId);
      if (updateError) throw updateError;
      return NextResponse.json({ ok: true, amount, message: 'Mentor payout marked as received in the Artiste™ Host Vault.' });
    }

    return jsonError('Unknown mentor portal action.');
  } catch (error) {
    console.error('Art O Adda mentor action failed:', error?.message || error);
    return jsonError(error?.message || 'The mentor action could not be completed.', 500);
  }
}
