'use client';

import { useState } from 'react';
import { ArtistStudioWorkspace } from '@/app/artist/page';

export default function MentorPaintingUpload({ names = [], onSaved }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  async function sendCode() {
    setCode('');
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
  const verificationFields = <fieldset disabled={busy} className="grid gap-3">
    <label>Exact artist name<input className="field" name="artist_name" list="adda-painters" required maxLength={100} value={name} readOnly={busy} onChange={e => { setName(e.target.value); setCodeSent(false); setCode(''); setMessage(''); }} /></label>
    <datalist id="adda-painters">{[...new Set(names)].map(n => <option key={n} value={n} />)}</datalist>
    {name.trim() && (matches > 1 ? <p role="alert">Multiple collective profiles have this exact name. Resolve the duplicate before uploading.</p> : matches === 1 ? <p role="status">This painting will appear on the existing profile for <strong>{name.trim()}</strong>.</p> : <p>A new collective profile will be created for this artist.</p>)}
    <label>Artist email<input className="field" name="email" type="email" required maxLength={254} readOnly={busy} value={email} onChange={e => { setEmail(e.target.value); setCodeSent(false); setCode(''); setMessage(''); }} /></label>
    <button type="button" className="btn-secondary" disabled={busy || !email || !name.trim() || matches > 1} onClick={sendCode}>{codeSent ? 'Resend upload code' : 'Send upload code to artist'}</button>
    {codeSent && <label>Artist upload approval code<input name="otp" value={code} onChange={e => setCode(e.target.value)} className="field" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required /></label>}
    <p role="status">{message}</p>
  </fieldset>;
  return <section className="rounded-3xl border bg-[#F9F4EA] p-6">
    <h2 className="font-display text-3xl">Upload a painting</h2>
    <ArtistStudioWorkspace embeddedOrganization="Art O Adda" mentorUpload={{
      verificationFields, identity: { name: name.trim(), email: email.trim().toLowerCase() }, code,
      ready: !busy && codeSent && /^\d{6}$/.test(code) && matches <= 1,
      onSaved: async () => {
        setName(''); setEmail(''); setCode(''); setCodeSent(false); setMessage('');
        await onSaved?.();
      },
    }} />
  </section>;
}
