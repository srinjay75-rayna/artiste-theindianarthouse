import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function createEmailTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !user || !pass) {
    throw new Error('SMTP email delivery is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS.');
  }
  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    tls: { minVersion: 'TLSv1.2' },
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

function artistPortalUrl() {
  return 'https://artiste-theindianarthouse.vercel.app/artist';
}

async function sendFoundingArtistWelcomeEmail({ email, fullName, studioName, approvalTier, creatorRole }) {
  const transport = createEmailTransport();
  const recipientName = String(fullName || studioName || 'Artist').trim();
  const portalUrl = artistPortalUrl();
  const isPhotographer = creatorRole === 'Photographer';
  const artistShare = approvalTier === '80/20' ? 80 : 75;
  const platformShare = 100 - artistShare;
  const tierName = isPhotographer ? 'Founding Photographer' : (approvalTier === '80/20' ? 'Founding Artist' : 'Artiste™ Artist');
  const subject = isPhotographer ? 'Welcome to Artiste™ · Photographer Studio' : `Welcome to Artiste™ · ${artistShare}% Artist share`;
  const payoutText = isPhotographer
    ? 'Your guaranteed Grade I–V photography payouts are shown in your Photographer Studio and are based on your approved Grade I Artist Fee.'
    : `Your assigned tier is ${approvalTier}: ${artistShare}% Artist share and ${platformShare}% Platform commission.`;
  const payoutHtml = isPhotographer
    ? '<p>Your guaranteed <strong>Grade I–V photography payouts</strong> are shown in your Photographer Studio and are based on your approved Grade I Artist Fee.</p>'
    : `<p>Your assigned tier is <strong>${approvalTier}</strong>: you receive <strong>${artistShare}% Artist share</strong>, with ${platformShare}% Platform commission.</p>`;
  const text = `Dear ${recipientName},

Your Artist application has been approved. Welcome to the Artiste™ journey.

${payoutText} Payout is released 72 hours after courier delivery is marked Delivered, subject to verified payout details.

Please log in to your Artist Portal at ${portalUrl} to complete your Name, Studio Pickup Address and Bank / UPI details. Pack each confirmed sale and have it ready for collection within 72 hours of order confirmation.

Warm regards,
Team Artiste™`;
  const html = `<!doctype html><html><body style="margin:0;padding:32px;background:#ECE2D0;font-family:Arial,sans-serif;color:#18221D"><div style="max-width:600px;margin:0 auto;background:#F9F4EA;border:1px solid #D5C5AA;border-radius:18px;padding:32px"><p style="margin:0 0 16px;color:#9b644b;font-size:11px;letter-spacing:3px;text-transform:uppercase">Artiste™ · ${escapeHtml(tierName)}</p><p style="margin:0 0 18px;font-size:9px;letter-spacing:2px;text-transform:uppercase;color:#8B7354">The Indian Art House</p><h1 style="margin:0 0 20px;font-family:Georgia,serif;font-size:30px;font-weight:500">Welcome to the Artiste™ journey.</h1><p>Dear ${escapeHtml(recipientName)},</p><p>Your Artist application has been <strong>approved</strong>. Welcome to the Artiste™ family.</p>${payoutHtml}<p>Payout is released 72 hours after courier delivery is marked Delivered, subject to verified payout details.</p><p>Please log in to your Artist Portal to complete your <strong>Name</strong>, <strong>Studio Pickup Address</strong> and <strong>Bank / UPI details</strong>. Please have each confirmed sale ready for collection within <strong>72 hours of order confirmation</strong>.</p><p style="margin:28px 0"><a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:14px 22px;border-radius:999px;background:#A6722E;color:#fff;text-decoration:none;font-weight:bold">Open Artist Portal</a></p><p style="margin-bottom:0">Warm regards,<br/><strong>Team Artiste™</strong></p></div></body></html>`;
  await transport.sendMail({ from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`, replyTo: process.env.SMTP_USER, to: email, subject, text, html });
}

export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const supabase = requireServiceRole();
    const data = [];
    for (let start = 0; ; start += 1000) {
      const { data: page, error } = await supabase
        .from('artist_applications')
        .select('*')
        .order('created_at', { ascending: true })
        .range(start, start + 999);
      if (error) throw error;
      data.push(...(page || []));
      if (!page || page.length < 1000) break;
    }
    const artistIds = [...new Set(data.map((application) => application.artist_id).filter(Boolean))];
    let creatorRoles = new Map();
    if (artistIds.length) {
      try {
        const { data: linkedArtists, error: linkedArtistError } = await supabase.from('artists').select('id,creator_role').in('id', artistIds);
        if (linkedArtistError) throw linkedArtistError;
        creatorRoles = new Map((linkedArtists || []).map((artist) => [artist.id, artist.creator_role || 'Painter']));
      } catch (roleError) {
        console.error('Could not resolve application creator roles:', roleError?.message || roleError);
      }
    }
    const applications = data.map((application) => ({
      ...application,
      creator_role: creatorRoles.get(application.artist_id) || application.creator_role || 'Painter',
      status: String(application.application_status || '').toLowerCase(),
    }));
    return NextResponse.json({
      applications: applications.filter((application) => ['pending', 'submitted'].includes(application.status)),
      approvedApplications: applications.filter((application) => application.status === 'approved'),
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load applications.' }, { status: 500 });
  }
}

export async function PATCH(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const { id, decision } = await request.json();
    if (!id || !['approve', 'decline'].includes(decision)) {
      return NextResponse.json({ error: 'A valid application and decision are required.' }, { status: 400 });
    }

    const supabase = requireServiceRole();
    const { data: application, error: findError } = await supabase
      .from('artist_applications')
      .select('id,artist_id,user_id,email,full_name,studio_name,application_status')
      .eq('id', id)
      .maybeSingle();
    if (findError) throw findError;
    if (!application) return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
    const currentStatus = String(application.application_status || '').toLowerCase();
    if (!['pending', 'submitted'].includes(currentStatus)) {
      return NextResponse.json({ error: 'This application has already been reviewed.' }, { status: 409 });
    }

    if (decision === 'decline') {
      const { error: declineError } = await supabase
        .from('artist_applications')
        .update({ application_status: 'declined', updated_at: new Date().toISOString() })
        .eq('id', id);
      if (declineError) throw declineError;
      return NextResponse.json({ success: true, status: 'declined', emailSent: false, message: 'Application declined.' });
    }

    const { data: approvalResult, error: approvalError } = await supabase.rpc('artiste_approve_founding_application', {
      p_application_id: id,
    });
    if (approvalError) throw new Error(`${approvalError.message}. Run the V17 section of database/schema.sql.`);

    const { data: updatedArtist, error: artistError } = await supabase
      .from('artists')
      .select('id,email,creator_role')
      .eq('id', application.artist_id)
      .single();
    if (artistError) throw artistError;

    let recipient = String(application.email || updatedArtist.email || '').trim().toLowerCase();
    if (!recipient && application.user_id) {
      try {
        const { data: authUser } = await supabase.auth.admin.getUserById(application.user_id);
        recipient = String(authUser?.user?.email || '').trim().toLowerCase();
      } catch {}
    }

    const approvalTier = approvalResult?.approval_tier === '80/20' ? '80/20' : '75/25';
    const isPhotographer = updatedArtist.creator_role === 'Photographer';
    const artistShare = approvalTier === '80/20' ? 80 : 75;
    let emailSent = false;
    let emailWarning = '';
    if (recipient) {
      try {
        await sendFoundingArtistWelcomeEmail({
          email: recipient,
          fullName: application.full_name,
          studioName: application.studio_name,
          approvalTier,
          creatorRole: updatedArtist.creator_role || 'Painter',
        });
        emailSent = true;
      } catch (emailError) {
        console.error('Artist approval email failed:', emailError?.message || emailError);
        emailWarning = 'The Artist is approved, but the welcome email could not be delivered. Check SMTP configuration and send the welcome email manually.';
      }
    } else {
      emailWarning = 'The Artist is approved, but no verified applicant email was found for this application.';
    }

    return NextResponse.json({
      success: true,
      status: 'approved',
      ...(isPhotographer ? {} : { approvalTier }),
      emailSent,
      message: isPhotographer
        ? (emailSent ? 'Approved as a Fine-Art Photographer. The Grade I–V fixed payout schedule is active, and a welcome email has been sent.' : `Approved as a Fine-Art Photographer. The Grade I–V fixed payout schedule is active. ${emailWarning}`)
        : (emailSent
          ? `Approved with ${approvalTier} tier (${artistShare}% Artist share). A welcome email has been sent.`
          : `Approved with ${approvalTier} tier (${artistShare}% Artist share). ${emailWarning}`),
      ...(emailWarning ? { emailWarning } : {}),
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not review application.' }, { status: 400 });
  }
}
