"use client";

import { useEffect, useState } from 'react';
import { lookupIndianPincode, normaliseIndianPhone } from '@/lib/india-address';
import { ArrowUpRight, CheckCircle2, ClipboardList } from 'lucide-react';
import { portalFetch } from '@/lib/client-auth';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import { compressImageForUpload, isPayloadTooLarge, PORTFOLIO_TOO_LARGE_MESSAGE } from '@/lib/browser-image-compression';

const painterAgreementItems = [
  ['original_work', 'I confirm that every submitted artwork is 100% original work created by me and that I hold the rights to sell it.'],
  ['commission_and_payout', 'I agree to the applicable commission tier and understand payout is released 72 hours after courier delivery is marked Delivered.'],
  ['secure_packing', 'I agree to securely pack each sold artwork and make it ready for courier pickup within 72 hours of order confirmation.'],
  ['promotion_permission', 'I permit Artiste™ to use approved artwork photos and promotional / behind-the-scenes clips to market my work.'],
];
const photographerAgreementItems = [
  ['original_work', 'I confirm that every submitted photograph is my original work and that I hold the rights to sell it.'],
  ['commission_and_payout', 'I agree to Artiste™’s published grade-based artist fee and understand payout is released 72 hours after courier delivery is marked Delivered.'],
  ['secure_packing', 'I agree that Artiste™’s print-lab team will coordinate archival production, bespoke framing and insured dispatch, with Shiprocket pickup scheduled within 72 hours of order finalisation.'],
  ['promotion_permission', 'I permit Artiste™ to use approved photograph previews and promotional material to market my editions.'],
];

const initial = { full_name: '', studio_name: '', whatsapp_number: '', instagram_handle: '', city: '', state: '', pincode: '', art_style_bio: '' };

export default function FoundingArtistApplication({ application = null, discipline = 'Painter', organizationName = '' }) {
  const [values, setValues] = useState(initial);
  const [photos, setPhotos] = useState([]);
  const [agreements, setAgreements] = useState({});
  const [busy, setBusy] = useState(false);
  const [uploadStage, setUploadStage] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const photographer = discipline === 'Photographer';
  const status = String(application?.status || application?.application_status || '').trim().toLowerCase().replaceAll(' ', '_');
  const locked = submitted || ['pending', 'submitted', 'under_review', 'approved'].includes(status);
  const agreementItems = photographer ? photographerAgreementItems : painterAgreementItems;
  const statusLabel = status === 'approved' ? 'Founding Artist Approved' : 'Application Submitted — Under Review';
  const allAgreementsAccepted = agreementItems.every(([key]) => agreements[key] === true);
  function update(key, value) { setValues((current) => ({ ...current, [key]: value })); }

  useEffect(() => {
    const pin = String(values.pincode || '');
    if (!/^\d{6}$/.test(pin)) return undefined;
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const location = await lookupIndianPincode(pin, { signal: controller.signal });
        if (active) setValues((current) => current.pincode === pin ? {
          ...current,
          city: location.city || current.city,
          state: location.state || current.state,
        } : current);
      } catch { /* The application remains editable when the India Post service is unavailable. */ }
    }, 350);
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [values.pincode]);
  async function cleanupUploads(paths) {
    if (!Array.isArray(paths) || paths.length === 0) return;
    try {
      await portalFetch('/api/artist/applications/upload-url', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths }),
      });
    } catch { /* Best-effort cleanup; server-side application validation also removes abandoned uploads. */ }
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    setUploadStage('Preparing your portfolio photos…');
    const uploadedPaths = [];
    let finalApplicationRequestStarted = false;
    try {
      if (photos.length < 3 || photos.length > 5) throw new Error('Please choose 3–5 clear portfolio photographs.');
      if (photos.some((photo) => photo.size > 10 * 1024 * 1024) || photos.reduce((sum, photo) => sum + photo.size, 0) > 50 * 1024 * 1024) {
        throw new Error('Choose photos up to 10 MB each and 50 MB total. They will be compressed before direct upload.');
      }
      if (agreementItems.some(([key]) => !agreements[key])) throw new Error('Please accept all four mandatory agreements.');

      const compressedPhotos = [];
      for (let index = 0; index < photos.length; index += 1) {
        setUploadStage(`Compressing portfolio photo ${index + 1} of ${photos.length}…`);
        compressedPhotos.push(await compressImageForUpload(photos[index]));
      }
      const totalBytes = compressedPhotos.reduce((sum, photo) => sum + photo.size, 0);
      if (totalBytes > 50 * 1024 * 1024) throw new Error(PORTFOLIO_TOO_LARGE_MESSAGE);

      setUploadStage('Securing direct portfolio uploads…');
      const prepareResponse = await portalFetch('/api/artist/applications/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: compressedPhotos.map((photo) => ({ name: photo.name, type: photo.type, size: photo.size })) }),
      });
      const prepareData = await prepareResponse.json().catch(() => ({}));
      if (!prepareResponse.ok) {
        if (isPayloadTooLarge(prepareResponse, prepareData)) throw new Error(PORTFOLIO_TOO_LARGE_MESSAGE);
        throw new Error(prepareData.error || 'Could not prepare your portfolio uploads.');
      }
      const uploads = Array.isArray(prepareData.uploads) ? prepareData.uploads : [];
      if (uploads.length !== compressedPhotos.length) throw new Error('Could not prepare all portfolio photo uploads. Please try again.');

      const storage = getBrowserSupabase().storage.from('artist-portfolios');
      const portfolioUrls = [];
      for (let index = 0; index < compressedPhotos.length; index += 1) {
        const photo = compressedPhotos[index];
        const upload = uploads[index];
        setUploadStage(`Uploading portfolio photo ${index + 1} of ${compressedPhotos.length}…`);
        uploadedPaths.push(upload.path);
        const { error: uploadError } = await storage.uploadToSignedUrl(upload.path, upload.token, photo, {
          contentType: 'image/jpeg',
          cacheControl: '31536000',
        });
        if (uploadError) {
          const message = String(uploadError.message || '');
          if (/too large|payload|file.?size|size limit|413/i.test(message)) throw new Error(PORTFOLIO_TOO_LARGE_MESSAGE);
          throw new Error(message || `Could not upload portfolio photo ${index + 1}.`);
        }
        portfolioUrls.push(upload.publicUrl);
      }

      const requestedOrganization = organizationName || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('org') === 'art-o-adda' ? 'Art O Adda' : '');
      const body = {
        ...values,
        ...(requestedOrganization === 'Art O Adda' ? { organization_name: 'Art O Adda' } : {}),
        agreements: Object.fromEntries(agreementItems.map(([key]) => [key, Boolean(agreements[key])])),
        portfolio_urls: portfolioUrls,
      };
      setUploadStage('Submitting your application…');
      finalApplicationRequestStarted = true;
      const response = await portalFetch('/api/artist/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (data.applicationCreated !== true) await cleanupUploads(uploadedPaths);
        if (isPayloadTooLarge(response, data)) throw new Error(PORTFOLIO_TOO_LARGE_MESSAGE);
        throw new Error(data.error || 'Could not submit the application.');
      }
      setNotice(data.message || 'Application submitted.');
      setSubmitted(true);
    } catch (err) {
      if (uploadedPaths.length && !finalApplicationRequestStarted) await cleanupUploads(uploadedPaths);
      const message = String(err?.message || 'Could not submit the application.');
      setError(/413|payload too large|request entity too large|file.?size|file too large|too large|too big|size limit|maximum.*size/i.test(message) ? PORTFOLIO_TOO_LARGE_MESSAGE : message);
    } finally {
      setBusy(false);
      setUploadStage('');
    }
  }

  return <section className="mt-8 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft md:p-8">
    <p className="eyebrow flex items-center gap-2"><ClipboardList size={14}/> Founding Artist application</p>
    <h2 className="mt-2 font-display text-3xl">{organizationName === 'Art O Adda' ? 'Join the Art O Adda Collective.' : photographer ? 'Apply to become a Founding Photographer.' : 'Apply to become a Founding Artist.'}</h2>
    <p className="mt-2 max-w-2xl text-xs leading-6 text-muted">{organizationName === 'Art O Adda' ? 'Submit your profile and portfolio for the Art O Adda collective. Approved collective artists receive the 70% Artist / 15% Art O Adda / 15% Artiste™ allocation.' : photographer ? 'Submit your photographer profile, a short practice statement and 3–5 portfolio photographs. Your four collector edition sizes and grade-based artist fees are managed through the Artiste™ print programme.' : 'Submit your profile, a short bio and 3–5 portfolio photos. Bank details can be added later.'}</p>
    {locked ? <div className="mt-6 flex items-center gap-3 rounded-2xl border border-[#c8a879] bg-[#f2e8d8] p-4"><CheckCircle2 size={20} className="shrink-0 text-[#98703f]"/><div><p className="text-xs font-bold text-[#5c472e]">{status === 'approved' ? statusLabel : statusLabel}</p><p className="mt-1 text-[10px] leading-5 text-[#7b6956]">Your Founding Artist application is locked. Duplicate submissions are disabled.</p></div></div> : <form onSubmit={submit} className="mt-6 grid gap-5">
      <fieldset className="grid gap-3 md:grid-cols-2"><legend className="mb-2 text-sm font-semibold">1. Full Name &amp; Artist / Studio Name</legend>
        <label className="label">Full name<input className="field mt-1" required value={values.full_name} onChange={(e) => update('full_name', e.target.value)}/></label>
        <label className="label">Artist / Studio name<input className="field mt-1" required value={values.studio_name} onChange={(e) => update('studio_name', e.target.value)}/></label>
      </fieldset>
      <fieldset className="grid gap-3 md:grid-cols-2"><legend className="mb-2 text-sm font-semibold">2. WhatsApp Number &amp; Instagram Handle</legend>
        <label className="label">WhatsApp number<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" required inputMode="numeric" autoComplete="tel-national" maxLength={18} value={normaliseIndianPhone(values.whatsapp_number)} onChange={(e) => update('whatsapp_number', normaliseIndianPhone(e.target.value))}/></div></label>
        <label className="label">Instagram handle (optional)<input className="field mt-1" placeholder="@yourstudio" value={values.instagram_handle} onChange={(e) => update('instagram_handle', e.target.value)}/></label>
      </fieldset>
      <fieldset className="grid gap-3 md:grid-cols-2"><legend className="mb-2 text-sm font-semibold">3. City / District, State &amp; PIN Code</legend>
        <label className="label">City / District<input className="field mt-1" required maxLength={100} value={values.city} onChange={(e) => update('city', e.target.value)}/></label>
        <label className="label">6-digit PIN code<input className="field mt-1" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={values.pincode} onChange={(e) => update('pincode', e.target.value.replace(/\D/g,'').slice(0,6))}/></label>
        <label className="label">State / Union Territory<input className="field mt-1" required maxLength={100} value={values.state} onChange={(e) => update('state', e.target.value)}/></label>
      </fieldset>
      <fieldset><legend className="mb-2 text-sm font-semibold">4. Short Bio</legend><textarea className="field min-h-28" required maxLength={1200} value={values.art_style_bio} onChange={(e) => update('art_style_bio', e.target.value)} placeholder="Describe your practice, inspirations and creative approach."/></fieldset>
      <fieldset><legend className="mb-2 text-sm font-semibold">5. Upload 3–5 clear portfolio photos</legend><input className="block w-full text-xs" type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple required onChange={(e) => setPhotos(Array.from(e.target.files || []).slice(0,5))}/><p className="mt-1 text-[10px] text-muted">JPG, PNG, WEBP or AVIF; automatically compressed in your browser before secure direct upload. {photos.length} photo(s) selected.</p></fieldset>
      <fieldset><legend className="mb-3 text-sm font-semibold">6. Four mandatory agreements</legend><div className="grid gap-3">{agreementItems.map(([key,label]) => <label key={key} className="flex items-start gap-3 text-xs leading-5"><input className="mt-1" type="checkbox" checked={Boolean(agreements[key])} onChange={(e) => setAgreements((current) => ({...current,[key]:e.target.checked}))}/><span>{label}</span></label>)}</div></fieldset>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="flex items-start gap-2 rounded-xl bg-green-50 p-3 text-sm text-green-800"><CheckCircle2 size={16} className="mt-0.5 shrink-0"/>{notice}</p>}
      <button type="submit" disabled={busy || !allAgreementsAccepted} aria-disabled={busy || !allAgreementsAccepted} aria-busy={busy} className="btn-primary inline-flex items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-45">{busy ? <><span className="inline-spinner"/> {uploadStage || 'Submitting application…'}</> : <>Submit Founding Artist Application <ArrowUpRight size={15}/></>}</button>
    </form>}
  </section>;
}
