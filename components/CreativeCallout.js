"use client";
import { useEffect, useMemo, useState } from 'react';
import { normaliseIndianPhone } from '@/lib/india-address';
import { ArrowUpRight, X, Upload, Film, Image as ImageIcon } from 'lucide-react';
import { compressImageForUpload, isPayloadTooLarge, PORTFOLIO_TOO_LARGE_MESSAGE } from '@/lib/browser-image-compression';

const blank = { full_name: '', email: '', phone: '', city: '', discipline: '', portfolio_url: '', showcase_vision: '' };
export default function CreativeCallout() {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const previews = useMemo(() => files.map((file) => ({ file, url: URL.createObjectURL(file), video: file.type.startsWith('video/') })), [files]);
  useEffect(() => () => previews.forEach((item) => URL.revokeObjectURL(item.url)), [previews]);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  function addFiles(incoming) {
    setError('');
    const next = [...files];
    for (const file of incoming) {
      if (next.length >= 4) break;
      if (!(file.type.startsWith('image/') || file.type.startsWith('video/'))) { setError('Only photo and video files are accepted.'); continue; }
      if (file.size > 20 * 1024 * 1024) { setError(`${file.name} exceeds the 20 MB per-file limit.`); continue; }
      next.push(file);
    }
    setFiles(next);
  }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      const body = new FormData();
      Object.entries(form).forEach(([key, value]) => body.set(key, value));
      const preparedFiles = [];
      for (const file of files) {
        preparedFiles.push(file.type.startsWith('image/') ? await compressImageForUpload(file) : file);
      }
      const compressedImageBytes = preparedFiles
        .filter((file) => file.type.startsWith('image/'))
        .reduce((sum, file) => sum + file.size, 0);
      if (compressedImageBytes > 4 * 1024 * 1024) throw new Error(PORTFOLIO_TOO_LARGE_MESSAGE);
      preparedFiles.forEach((file) => body.append('media', file));
      const response = await fetch('/api/creative-entries', { method: 'POST', body });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (isPayloadTooLarge(response, data)) throw new Error(PORTFOLIO_TOO_LARGE_MESSAGE);
        throw new Error(data.error || 'Could not send your entry.');
      }
      setMessage(data.message || 'Your entry has been received. Thank you.'); setForm(blank); setFiles([]);
    } catch (err) {
      const message = String(err?.message || 'Could not send your entry.');
      setError(/413|payload too large|request entity too large|file.?size|file too large|too large|too big|size limit|maximum.*size/i.test(message) ? PORTFOLIO_TOO_LARGE_MESSAGE : message);
    }
    finally { setBusy(false); }
  }

  return <>
    <section className="mx-auto max-w-7xl px-5 py-9 md:px-10"><div className="relative overflow-hidden rounded-[28px] border border-[#D5C5AA] bg-[#EDE1D1] px-6 py-7 md:px-10 md:py-9"><div className="absolute -right-12 -top-16 h-56 w-56 rounded-full border border-[#C4A77E]/50"/><div className="relative grid gap-5 md:grid-cols-[1fr_auto] md:items-center"><div><p className="text-[9px] font-bold uppercase tracking-[.22em] text-[#916B45]">AN OPEN CREATIVE CALL · ARTISTE™</p><h2 className="mt-3 max-w-3xl font-display text-3xl leading-tight text-[#18221D] md:text-4xl">Not a painter or photographer? We will still consider your entries.</h2></div><button type="button" onClick={() => { setOpen(true); setError(''); setMessage(''); }} className="btn-primary inline-flex items-center justify-center gap-2 whitespace-nowrap">Send your entry <ArrowUpRight size={15}/></button></div></div></section>
    {open && <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/55 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}><section role="dialog" aria-modal="true" aria-labelledby="creative-entry-title" className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-[#F9F4EA] p-6 shadow-2xl md:p-8"><div className="flex items-start justify-between gap-3"><div><p className="eyebrow">Open Creative Call</p><h3 id="creative-entry-title" className="mt-2 font-display text-3xl">Send your entry</h3><p className="mt-2 text-xs text-muted">Tell us about your creative practice and how you hope to be showcased.</p></div><button type="button" onClick={() => setOpen(false)} aria-label="Close entry form" className="rounded-full p-2 hover:bg-[#eee3d4]"><X size={18}/></button></div>
      {message ? <p role="status" className="mt-5 rounded-xl bg-green-50 p-4 text-sm text-green-800">{message}</p> : <form onSubmit={submit} className="mt-5 grid gap-3 sm:grid-cols-2"><label className="label">Full Name<input className="field mt-1" required maxLength={120} value={form.full_name} onChange={(e) => update('full_name', e.target.value)}/></label><label className="label">Email<input className="field mt-1" type="email" required maxLength={180} value={form.email} onChange={(e) => update('email', e.target.value)}/></label><label className="label">Phone / WhatsApp<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" type="tel" inputMode="numeric" autoComplete="tel-national" required maxLength={18} value={normaliseIndianPhone(form.phone)} onChange={(e) => update('phone', normaliseIndianPhone(e.target.value))}/></div></label><label className="label">City<input className="field mt-1" required maxLength={100} value={form.city} onChange={(e) => update('city', e.target.value)}/></label><label className="label sm:col-span-2">Creative Discipline / Medium<input className="field mt-1" required maxLength={140} value={form.discipline} onChange={(e) => update('discipline', e.target.value)} placeholder="e.g. sculpture, music, craft, writing, performance"/></label><label className="label sm:col-span-2">Portfolio / Social Link (optional)<input className="field mt-1" type="url" maxLength={500} value={form.portfolio_url} onChange={(e) => update('portfolio_url', e.target.value)} placeholder="https://"/></label><label className="label sm:col-span-2">How would you like to showcase yourself on Artiste™?<textarea className="field mt-1 min-h-28" required minLength={10} maxLength={2500} value={form.showcase_vision} onChange={(e) => update('showcase_vision', e.target.value)} placeholder="Share your vision, work, ideas and the kind of collaboration you have in mind."/></label>
        <div className="sm:col-span-2 rounded-2xl border border-[#D5C5AA] bg-white/60 p-4"><div className="flex items-center justify-between gap-3"><div><p className="text-xs font-semibold">Photos / Videos</p><p className="mt-1 text-[10px] text-muted">Attach up to 4 files · Images are automatically compressed before submission · Videos up to 20 MB each</p></div><span className="text-[10px] font-bold text-[#8b6847]">{files.length}/4</span></div><label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#bfa27d] p-4 text-xs font-semibold text-[#765b3d] hover:bg-[#f7efe5]"><Upload size={15}/> Add photo or video<input className="sr-only" type="file" accept="image/*,video/*" multiple onChange={(event) => { addFiles(Array.from(event.target.files || [])); event.target.value = ''; }} disabled={files.length >= 4}/></label>
          {previews.length > 0 && <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">{previews.map((item, index) => <div key={`${item.file.name}-${index}`} className="relative overflow-hidden rounded-xl border border-[#e1d4c4] bg-[#f2eadf]">{item.video ? <video src={item.url} muted playsInline preload="metadata" className="h-24 w-full object-cover"/> : <img src={item.url} alt={item.file.name} className="h-24 w-full object-cover"/>}<button type="button" onClick={() => setFiles((current) => current.filter((_, i) => i !== index))} aria-label={`Remove ${item.file.name}`} className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white"><X size={12}/></button><p className="truncate px-2 py-1 text-[9px] text-muted">{item.file.name}</p></div>)}</div>}
        </div>
        {error && <p role="alert" className="sm:col-span-2 text-xs text-red-700">{error}</p>}<button disabled={busy} aria-busy={busy} className="btn-primary sm:col-span-2">{busy ? <><span className="inline-spinner"/> Submitting…</> : 'Submit Creative Entry'}</button></form>}
    </section></div>}
  </>;
}
