'use client';

import { useState } from 'react';
import { PAINTING_UNFRAMED_FORMATS } from '@/lib/artist-presentation';

export default function MentorPaintingUpload({ names = [], onSaved }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  async function sendCode() {
    setBusy(true);
    setCodeSent(false);
    try {
      const response = await fetch('/api/auth/send-otp', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, name: name.trim(), accountType: 'artist', creatorRole: 'Painter', purpose: 'mentor_upload' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not send the code.');
      setCodeSent(true);
      setMessage('Upload approval code sent to the artist.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }
  const matches = names.filter(artistName => artistName === name.trim()).length;
  async function upload(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setMessage('');
    try {
      const data = new FormData(form);
      if (data.get('image').size > 4 * 1024 * 1024) throw new Error('Choose an image up to 4 MB.');
      const response = await fetch('/api/art-o-adda/mentor/paintings', { method: 'POST', body: data });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Painting upload failed.');
      setMessage(`Painting added to ${name.trim()}'s Art O Adda profile.`);
      form.reset();
      setName('');
      setEmail('');
      setCodeSent(false);
      await onSaved();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={upload} className="grid gap-4 rounded-3xl border bg-[#F9F4EA] p-6">
    <h2 className="font-display text-3xl">Upload a painting</h2>
    <label>Exact artist name<input className="field" name="artist_name" list="adda-painters" required maxLength={100} value={name} readOnly={busy} onChange={e => { setName(e.target.value); setCodeSent(false); }} /></label>
    <datalist id="adda-painters">{[...new Set(names)].map(n => <option key={n} value={n} />)}</datalist>
    {name.trim() && (matches > 1 ? <p role="alert">Multiple collective profiles have this exact name. Resolve the duplicate before uploading.</p> : matches === 1 ? <p role="status">This painting will appear on the existing profile for <strong>{name.trim()}</strong>.</p> : <p>A new collective profile will be created for this artist.</p>)}
    <label>Artist email<input className="field" name="email" type="email" required maxLength={254} readOnly={busy} value={email} onChange={e => { setEmail(e.target.value); setCodeSent(false); }} /></label>
    <button type="button" className="btn-secondary" disabled={busy || !email || !name.trim() || matches > 1} onClick={sendCode}>{codeSent ? 'Resend upload code' : 'Send upload code to artist'}</button>
    {codeSent && <label>Artist upload approval code<input name="otp" className="field" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required /></label>}
    <label>Painting title<input className="field" name="title" required maxLength={120} /></label>
    <label>Medium<input className="field" name="medium" required maxLength={120} /></label>
    {['width','height'].map(key => <label key={key} className="capitalize">{key} (inches)<input className="field" name={key} type="number" required min=".01" max="1000" step=".01" /></label>)}
    <label>Artwork price (INR)<input className="field" name="price" type="number" min=".01" max="100000000" step=".01" required /></label>
    <label>Protective packaging charge (INR)<input className="field" name="packing" type="number" min="0" step=".01" defaultValue="0" required /></label>
    <label>Unframed format<select name="format" className="field">{PAINTING_UNFRAMED_FORMATS.filter(f => !f.startsWith('Other')).map(f => <option key={f}>{f}</option>)}</select></label>
    <label>Original image (JPEG, PNG or WebP, up to 4 MB)<input className="field" type="file" name="image" required accept="image/jpeg,image/png,image/webp" /></label>
    <button className="btn-primary" disabled={busy || !codeSent || matches > 1}>{busy ? 'Uploading…' : 'Upload painting'}</button>
    <p role="status">{message}</p>
  </form>;
}
