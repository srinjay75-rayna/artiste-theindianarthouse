import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { normaliseIndianPhone } from '@/lib/india-address';
import { isArtOAddaSessionRequest } from '@/lib/art-o-adda-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PORTFOLIO_BUCKET = 'artist-portfolios';
const AGREEMENT_TEXTS = {
  original_work: 'I confirm that every submitted artwork is 100% original work created by me and that I hold the rights to sell it.',
  commission_and_payout: 'I agree to the applicable commission tier: 80% Artist / 20% Platform for the first 10 approved Founding Artists, and 75% Artist / 25% Platform for every subsequent approved artist. I understand payout is released 72 hours after courier delivery is marked Delivered.',
  secure_packing: 'I agree to securely pack each sold artwork and make it ready for courier pickup within 72 hours of order confirmation.',
  promotion_permission: 'I permit Artiste™ to use approved artwork photos and promotional / behind-the-scenes clips to market my work.',
};
const AGREEMENT_KEYS = Object.keys(AGREEMENT_TEXTS);
const TOO_LARGE_MESSAGE = 'Your selected photos are too large—please upload slightly smaller images (under 10 MB per photo and 50 MB total)';

async function getArtist(supabase, user) {
  const role = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
  const { data, error } = await supabase.from('artists').select('*').eq('user_id', user.id).eq('creator_role', role).maybeSingle();
  if (error) throw error;
  return data;
}

function extractArtistPortfolioPaths(portfolioUrls, artistId) {
  if (!Array.isArray(portfolioUrls) || portfolioUrls.length < 3 || portfolioUrls.length > 5) {
    throw new Error('Upload 3–5 clear photographs of available original artworks.');
  }
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) throw new Error('Supabase Storage is not configured.');
  const expectedOrigin = new URL(supabaseUrl).origin;
  const expectedPrefix = `/storage/v1/object/public/${PORTFOLIO_BUCKET}/applications/${artistId}/`;
  const paths = [];
  const normalizedUrls = [];
  for (const rawValue of portfolioUrls) {
    const rawUrl = String(rawValue || '');
    let parsed;
    try { parsed = new URL(rawUrl); } catch { throw new Error('One of the portfolio photo links is invalid. Please upload your photos again.'); }
    if (parsed.origin !== expectedOrigin || !parsed.pathname.startsWith(expectedPrefix) || parsed.search || parsed.hash) {
      throw new Error('Portfolio photos must be uploaded through Artiste™’s secure portfolio uploader.');
    }
    const fileName = decodeURIComponent(parsed.pathname.slice(expectedPrefix.length));
    if (!/^[a-f0-9-]{20,40}\.jpg$/i.test(fileName)) throw new Error('One of the portfolio photo links is invalid. Please upload your photos again.');
    const path = `applications/${artistId}/${fileName}`;
    if (paths.includes(path)) throw new Error('Please upload three to five different portfolio photographs.');
    paths.push(path);
    normalizedUrls.push(rawUrl);
  }
  return { paths, urls: normalizedUrls };
}

export async function POST(request) {
  const uploadedPaths = [];
  let lockAcquired = false;
  let applicationCreated = false;
  let lockSupabase = null;
  let lockArtistId = null;
  try {
    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > 5 * 1024) return NextResponse.json({ error: TOO_LARGE_MESSAGE }, { status: 413 });

    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await getArtist(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Create your Creator profile before submitting the application.' }, { status: 404 });
    if (artist.is_founding_artist === true) return NextResponse.json({ error: 'Your Founding Artist application is already approved. Duplicate applications are locked.' }, { status: 409 });

    const { data: previousApplications, error: previousApplicationsError } = await supabase.from('artist_applications')
      .select('id,application_status').eq('artist_id', artist.id).order('created_at', { ascending: false }).limit(1);
    if (previousApplicationsError) throw previousApplicationsError;
    const previousStatus = String(previousApplications?.[0]?.application_status || '').trim().toLowerCase().replaceAll(' ', '_');
    if (previousApplications?.length && ['pending', 'submitted', 'under_review', 'approved'].includes(previousStatus)) {
      return NextResponse.json({ error: previousStatus === 'approved' ? 'Your Founding Artist application is already approved. Duplicate applications are locked.' : 'Your Founding Artist application has already been submitted and is under review.' }, { status: 409 });
    }

    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, 'utf8') > 5 * 1024) return NextResponse.json({ error: TOO_LARGE_MESSAGE }, { status: 413 });
    const body = JSON.parse(rawBody || '{}');
    const requestedOrganization = String(body.organization_name || '').trim();
    if (requestedOrganization && artist.creator_role === 'Photographer') {
      return NextResponse.json({ error: 'Use your painter profile to join Art O Adda.' }, { status: 400 });
    }
    const artOAddaApplication = requestedOrganization === 'Art O Adda' && isArtOAddaSessionRequest(request);
    if (requestedOrganization && requestedOrganization !== 'Art O Adda') return NextResponse.json({ error: 'This organization application is not supported.' }, { status: 400 });
    if (requestedOrganization === 'Art O Adda' && !artOAddaApplication) return NextResponse.json({ error: 'Unlock the Art O Adda collective portal before submitting a collective application.' }, { status: 401 });
    const fullName = String(body.full_name || '').trim();
    const studioName = String(body.studio_name || '').trim();
    const whatsapp = normaliseIndianPhone(body.whatsapp_number || '');
    const instagram = String(body.instagram_handle || '').trim().replace(/^@/, '').slice(0, 60);
    const city = String(body.city || '').trim();
    const state = String(body.state || '').trim();
    const pincode = String(body.pincode || '').trim();
    const bio = String(body.art_style_bio || '').trim();
    const agreementInput = body.agreements && typeof body.agreements === 'object' ? body.agreements : {};
    const agreementValues = Object.fromEntries(AGREEMENT_KEYS.map((key) => [key, agreementInput[key] === true]));
    const sentenceCount = bio.split(/[.!?]+/).map((part) => part.trim()).filter(Boolean).length;

    if (fullName.length < 2 || fullName.length > 100 || studioName.length < 2 || studioName.length > 100) return NextResponse.json({ error: 'Enter your full name and Artist / Studio name.' }, { status: 400 });
    if (!/^\d{10}$/.test(whatsapp)) return NextResponse.json({ error: 'Enter a valid 10-digit WhatsApp number.' }, { status: 400 });
    if (!city || !state || !/^\d{6}$/.test(pincode)) return NextResponse.json({ error: 'Enter your city / district, State / UT and valid 6-digit PIN code.' }, { status: 400 });
    if (sentenceCount < 1 || sentenceCount > 8 || bio.length > 1200) return NextResponse.json({ error: 'Write a short bio describing your art practice.' }, { status: 400 });
    if (AGREEMENT_KEYS.some((key) => !agreementValues[key])) return NextResponse.json({ error: 'All four application agreements are mandatory.' }, { status: 400 });

    const { paths: portfolioPaths, urls: artworkPhotos } = extractArtistPortfolioPaths(body.portfolio_urls, artist.id);
    uploadedPaths.push(...portfolioPaths);
    const folder = `applications/${artist.id}`;
    const { data: storedFiles, error: listError } = await supabase.storage.from(PORTFOLIO_BUCKET).list(folder, { limit: 1000 });
    if (listError) throw listError;
    const storedByName = new Map((storedFiles || []).map((item) => [item.name, item]));
    const selectedObjects = portfolioPaths.map((path) => storedByName.get(path.split('/').pop()));
    if (selectedObjects.some((item) => !item)) {
      return NextResponse.json({ error: 'One or more portfolio photos have not finished uploading. Please retry the upload.' }, { status: 400 });
    }
    const actualSizes = selectedObjects.map((item) => Number(item.metadata?.size ?? item.metadata?.contentLength ?? 0));
    if (actualSizes.some((size) => Number.isFinite(size) && size > 10 * 1024 * 1024) || actualSizes.reduce((sum, size) => sum + (Number.isFinite(size) ? size : 0), 0) > 50 * 1024 * 1024) {
      throw new Error(TOO_LARGE_MESSAGE);
    }

    // Acquire the existing per-artist submission lock only after the direct
    // Storage uploads and lightweight metadata have been verified.
    if (previousApplications?.length && ['declined', 'rejected', 'denied', 'withdrawn'].includes(previousStatus)) {
      const { error: staleLockError } = await supabase.from('artist_application_submission_locks').delete().eq('artist_id', artist.id);
      if (staleLockError) throw staleLockError;
    }
    const { error: acquireLockError } = await supabase.from('artist_application_submission_locks').insert({ artist_id: artist.id });
    if (acquireLockError) {
      if (acquireLockError.code === '23505') return NextResponse.json({ error: 'Your Founding Artist application is already being submitted or has already been submitted.' }, { status: 409 });
      throw acquireLockError;
    }
    lockAcquired = true;
    lockSupabase = supabase;
    lockArtistId = artist.id;

    const photographer = artist.creator_role === 'Photographer';
    const agreementTexts = { ...AGREEMENT_TEXTS, ...(photographer ? {
      original_work: 'I confirm that every submitted photograph is my original work and that I hold the rights to sell it.',
      commission_and_payout: 'I agree to Artiste™’s published grade-based artist fee, fulfilment and payout terms.',
      secure_packing: 'I agree that Artiste™’s print-lab team will coordinate archival production, bespoke framing and insured dispatch for collector editions.',
      promotion_permission: 'I permit Artiste™ to use approved photograph previews and promotional material to market my editions.',
    } : {}) };
    const application = {
      artist_id: artist.id,
      user_id: user.id,
      email: String(user.email || '').trim().toLowerCase(),
      full_name: fullName,
      studio_name: studioName,
      whatsapp_number: `+91${whatsapp}`,
      instagram_handle: instagram,
      city,
      state,
      pincode,
      art_style_bio: bio,
      artwork_photos: artworkPhotos,
      agreements: agreementValues,
      agreement_texts: Object.fromEntries(AGREEMENT_KEYS.map((key) => [key, agreementValues[key] ? agreementTexts[key] : ''])),
      updated_at: new Date().toISOString(),
    };
    const { data: savedApplication, error: applicationError } = await supabase.from('artist_applications').insert(application).select('*').single();
    if (applicationError) throw applicationError;
    applicationCreated = true;

    const { error: artistUpdateError } = await supabase.from('artists').update({
      artist_name: studioName,
      bio,
      city,
      state,
      instagram_handle: instagram ? `@${instagram}` : '',
      whatsapp_number: `+91${whatsapp}`,
      phone: `+91${whatsapp}`,
      latest_application_id: savedApplication.id,
      ...(artOAddaApplication ? { organization_name: 'Art O Adda', organization_owner_name: 'Sri Pranab Roy', commission_rate: 0.30, organization_commission_rate: 0.15 } : {}),
      updated_at: new Date().toISOString(),
    }).eq('id', artist.id);
    if (artistUpdateError) throw artistUpdateError;

    return NextResponse.json({ application: savedApplication, message: 'Your Founding Artist application has been submitted successfully.' }, { status: 201 });
  } catch (error) {
    if (uploadedPaths.length && !applicationCreated) {
      try { await requireServiceRole().storage.from(PORTFOLIO_BUCKET).remove(uploadedPaths); } catch {}
    }
    if (lockAcquired && !applicationCreated && lockSupabase && lockArtistId) {
      try { await lockSupabase.from('artist_application_submission_locks').delete().eq('artist_id', lockArtistId); } catch {}
    }
    const message = String(error?.message || 'Could not submit the Artist application.');
    const isLarge = /payload|too large|too big|file.?size|size limit|maximum.*size|413/i.test(message);
    return NextResponse.json({ error: isLarge ? TOO_LARGE_MESSAGE : message, applicationCreated }, { status: isLarge ? 413 : 400 });
  }
}
