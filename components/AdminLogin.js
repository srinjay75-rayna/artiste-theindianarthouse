"use client";
import { AtelierScene } from '@/components/ArtHouse3DStage';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, LockKeyhole, ShieldCheck } from 'lucide-react';
import PasswordInput from '@/components/PasswordInput';
import { ArtisteLogoMark } from '@/components/ArtisteLogo';

export default function AdminLogin() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function login(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not sign in.');
      setPassword('');
      window.dispatchEvent(new Event('artiste:admin-session'));
      window.dispatchEvent(new CustomEvent('artiste:host-login', { detail: data.full_name }));
      router.refresh();
    } catch (err) {
      setError(err.message || 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="paper-grain min-h-screen px-5 py-16">
    <div className="mx-auto max-w-md rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-8 shadow-soft">
      <a href="/" className="mb-8 flex items-center gap-3"><ArtisteLogoMark size={42}/><span className="font-display text-2xl">Artiste<sup className="ml-0.5 align-super text-[9px]">™</sup><small className="mt-1 block font-sans text-[8px] font-semibold uppercase tracking-[.18em] text-muted">The Indian Art House</small></span></a>
      <p className="eyebrow flex items-center gap-2"><ShieldCheck size={14}/> Private studio vault</p><h1 className="mt-2 font-display text-4xl">Super-admin login</h1>
      <form onSubmit={login} className="mt-7 grid gap-4">
          <AtelierScene />
          <label className="label">Owner password<div className="mt-1 flex items-center gap-2"><LockKeyhole size={16} className="text-clay"/><PasswordInput className="field" placeholder="Admin password" value={password} onChange={(event) => setPassword(event.target.value)} required autoComplete="current-password" /></div></label><button disabled={busy} aria-busy={busy} className="btn-primary">{busy ? <><span className="inline-spinner"/> Signing in…</> : <>Enter dashboard <ArrowUpRight size={15}/></>}</button></form>
      {error && <p className="mt-4 text-sm text-red-700">{error}</p>}
    </div>
  </main>;
}
