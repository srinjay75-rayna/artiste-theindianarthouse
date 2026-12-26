import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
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

async function getDashboardData(supabase) {
  const artists = await loadOrganizationArtists(supabase);
  const artistIds = artists.map((artist) => artist.id);
  const artistById = new Map(artists.map((artist) => [String(artist.id), artist]));
  let paintings = [];
  let payouts = [];

  if (artistIds.length) {
    const { data: paintingRows, error: paintingsError } = await supabase.from('paintings')
      .select('id,title,dimensions,artwork_width_in,artwork_height_in,price,is_approved,is_sold,stock_quantity,category,artist_id,created_at')
      .in('artist_id', artistIds)
      .order('created_at', { ascending: false });
    if (paintingsError) throw paintingsError;
    paintings = (paintingRows || [])
      .filter((painting) => String(painting.category || 'Painting').toLowerCase() !== 'photography')
      .map((painting) => {
        const artist = artistById.get(String(painting.artist_id));
        const isSold = painting.is_sold === true || Number(painting.stock_quantity ?? 1) <= 0;
        return {
          ...painting,
          artist_name: artist?.artist_name || 'Art O Adda Artist',
          status: isSold ? 'Sold' : painting.is_approved === true ? 'Live' : 'Delisted',
          dimensions_display: painting.dimensions || (
            Number(painting.artwork_width_in) > 0 && Number(painting.artwork_height_in) > 0
              ? `${painting.artwork_width_in} × ${painting.artwork_height_in} in`
              : 'Dimensions not recorded'
          ),
        };
      });

    const { data: payoutRows, error: payoutsError } = await supabase.from('artist_payouts')
      .select('id,order_id,order_ref,artist_id,artist_name,gross_amount,organization_fee,organization_payout_status,organization_paid_amount,organization_paid_at,organization_utr,created_at')
      .eq('organization_name', ORGANIZATION)
      .order('created_at', { ascending: false });
    if (payoutsError) throw payoutsError;
    payouts = (payoutRows || []).map((row) => ({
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
    const artists = await loadOrganizationArtists(supabase);
    const artistIds = artists.map((artist) => artist.id);
    const artistIdSet = new Set(artistIds.map(String));

    if (action === 'set_painting_status') {
      const paintingId = String(body?.paintingId || '');
      if (!UUID_PATTERN.test(paintingId) || typeof body?.is_approved !== 'boolean') return jsonError('A valid painting and Live / Delisted status are required.');
      const { data: painting, error: readError } = await supabase.from('paintings')
        .select('id,artist_id,is_sold,stock_quantity')
        .eq('id', paintingId).maybeSingle();
      if (readError) throw readError;
      if (!painting || !artistIdSet.has(String(painting.artist_id))) return jsonError('This painting does not belong to the Art O Adda collective.', 404);
      if (painting.is_sold === true || Number(painting.stock_quantity ?? 1) <= 0) return jsonError('A sold painting cannot be relisted.');
      const { error: updateError } = await supabase.from('paintings')
        .update({ is_approved: body.is_approved })
        .eq('id', paintingId);
      if (updateError) throw updateError;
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
        const { error } = await supabase.storage.from('artist-masters').remove([...new Set(masterPaths.map((path) => path.replace(/^artist-masters\//, '')))]);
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
        .select('id,artist_id,organization_name,organization_fee,organization_paid_amount,organization_payout_status')
        .eq('id', payoutId).maybeSingle();
      if (payoutReadError) throw payoutReadError;
      if (!payout || payout.organization_name !== ORGANIZATION || !artistIdSet.has(String(payout.artist_id))) return jsonError('This mentor share record was not found.', 404);
      if (String(payout.organization_payout_status || '').toLowerCase() === 'paid') {
        return NextResponse.json({ ok: true, message: 'This mentor share is already marked as received.' });
      }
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
