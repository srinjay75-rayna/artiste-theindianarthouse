import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { isAdminRequest } from '@/lib/admin-auth';
import { cleanText, enforceRateLimit } from '@/lib/request-guard';
import { normaliseIndianPhone } from '@/lib/india-address';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const BUCKET = 'creative-entries';
const MAX_FILES = 4;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
function transport() {
  const host = process.env.SMTP_HOST, port = Number(process.env.SMTP_PORT || 587), user = process.env.SMTP_USER, pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isInteger(port)) throw new Error('SMTP is not configured for Host notifications.');
  return nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
}

export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const status = String(new URL(request.url).searchParams.get('status') || '').trim();
    const supabase = requireServiceRole();
    let query = supabase.from('creative_entries').select('*').order('created_at', { ascending: false });
    if (status && status !== 'all') query = query.eq('status', status);
    const { data, error } = await query;
    if (error) throw error;
    const entries = await Promise.all((data || []).map(async (entry) => {
      const descriptors = Array.isArray(entry.media_urls) ? entry.media_urls : [];
      const media = await Promise.all(descriptors.map(async (descriptor) => {
        const path = typeof descriptor === 'string' ? descriptor : String(descriptor?.path || '');
        if (!path) return null;
        const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 60);
        const extension = path.split('.').pop()?.toLowerCase() || '';
        const explicitVideo = typeof descriptor === 'object' && String(descriptor.type || '').startsWith('video/');
        const video = explicitVideo || ['mp4','mov','webm','m4v','mpeg','mpg','ogv','ogg','3gp','mkv'].includes(extension);
        return { path, url: signed?.signedUrl || '', type: video ? 'video' : 'image', name: typeof descriptor === 'object' ? String(descriptor.name || '') : '' };
      }));
      return { ...entry, media };
    }));
    return NextResponse.json({ entries });
  } catch (error) { return NextResponse.json({ error: error.message || 'Could not load creative entries.' }, { status: 500 }); }
}

export async function POST(request) {
  const rate = await enforceRateLimit(request, { scope: 'creative-entry-submit', limit: 5, windowSeconds: 3600 });
  if (!rate.allowed) return NextResponse.json({ error: 'Too many entry submissions. Please try again later.' }, { status: rate.unavailable ? 503 : 429, headers: { 'Retry-After': String(rate.retryAfterSeconds || 3600) } });
  const uploadedPaths = [];
  try {
    const form = await request.formData();
    const full_name = cleanText(form.get('full_name'), 120), email = cleanText(form.get('email'), 180).toLowerCase();
    const phoneDigits = normaliseIndianPhone(cleanText(form.get('phone'), 30));
    const phone = /^[6-9]\d{9}$/.test(phoneDigits) ? `+91${phoneDigits}` : '';
    const city = cleanText(form.get('city'), 100);
    const discipline = cleanText(form.get('discipline'), 140), portfolio_url = cleanText(form.get('portfolio_url'), 500);
    const showcase_vision = cleanText(form.get('showcase_vision'), 2500);
    const files = form.getAll('media').filter((file) => file && typeof file.arrayBuffer === 'function' && file.size > 0);
    if (full_name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !phone || !city || !discipline || showcase_vision.length < 10) return NextResponse.json({ error: 'Please complete all required details and provide a valid email and phone number.' }, { status: 400 });
    if (portfolio_url && !/^https:\/\//i.test(portfolio_url)) return NextResponse.json({ error: 'Portfolio / social links must begin with https://.' }, { status: 400 });
    if (files.length > MAX_FILES) return NextResponse.json({ error: 'Attach no more than four photos or videos.' }, { status: 400 });
    for (const file of files) {
      if (!(file.type.startsWith('image/') || file.type.startsWith('video/')) || file.size > MAX_FILE_BYTES) return NextResponse.json({ error: 'Each attachment must be a photo or video no larger than 20 MB.' }, { status: 400 });
    }
    const supabase = requireServiceRole();
    const uploadedMedia = [];
    for (const file of files) {
      const ext = String(file.name || '').split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || (file.type.startsWith('video/') ? 'mp4' : 'jpg');
      const path = `creative-entries/${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, cacheControl: '3600', upsert: false });
      if (uploadError) throw uploadError;
      uploadedPaths.push(path);
      uploadedMedia.push({ path, type: file.type, name: cleanText(file.name, 180) });
    }
    const { data, error } = await supabase.from('creative_entries').insert({ full_name, email, phone, city, discipline, portfolio_url, showcase_vision, media_urls: uploadedMedia }).select('*').single();
    if (error) throw error;
    let hostNotified = false;
    try {
      await transport().sendMail({
        from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`, replyTo: process.env.SMTP_USER, to: 'artiste.galleryindia@gmail.com',
        subject: `New open creative call entry · ${full_name}`,
        text: `A new creative entry has been submitted.\n\nName: ${full_name}\nEmail: ${email}\nPhone / WhatsApp: ${phone}\nCity: ${city}\nDiscipline: ${discipline}\nPortfolio: ${portfolio_url || 'Not supplied'}\nMedia attachments: ${uploadedPaths.length}\n\nHow they would like to showcase themselves on Artiste™:\n${showcase_vision}\n\nReview it in /studio-vault-owner → Open Creative Entries.\nEntry ID: ${data.id}`,
      });
      hostNotified = true;
      await supabase.from('creative_entries').update({ host_notified_at: new Date().toISOString() }).eq('id', data.id);
    } catch (mailError) { console.error('Creative entry saved, but Host alert email failed:', mailError.message); }
    return NextResponse.json({ ok: true, hostNotified, message: hostNotified ? 'Your entry has been received. Thank you for sharing your creative practice.' : 'Your entry has been safely received. The Host email alert needs attention.' }, { status: 201 });
  } catch (error) {
    if (uploadedPaths.length) { try { await requireServiceRole().storage.from(BUCKET).remove(uploadedPaths); } catch {} }
    return NextResponse.json({ error: error.message || 'Could not submit your entry.' }, { status: 400 });
  }
}

export async function PATCH(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const body = await request.json();
    const id = String(body.id || ''), status = String(body.status || '');
    if (!/^[0-9a-f-]{20,40}$/i.test(id) || !['new','reviewing','contacted','converted','declined'].includes(status)) return NextResponse.json({ error: 'Invalid creative entry update.' }, { status: 400 });
    const supabase = requireServiceRole();
    const { data, error } = await supabase.from('creative_entries').update({ status, updated_at: new Date().toISOString() }).eq('id', id).select('*').single();
    if (error) throw error;
    return NextResponse.json({ entry: data });
  } catch (error) { return NextResponse.json({ error: error.message || 'Could not update creative entry.' }, { status: 400 }); }
}
