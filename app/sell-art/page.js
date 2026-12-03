"use client";
import { useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, CheckCircle2 } from 'lucide-react';

export default function SellArtPage() {
  const [discipline, setDiscipline] = useState('painter');
  const photographer = discipline === 'photographer';
  const photographerBullets = [
    'Museum-Grade Archival Production & Framing Handled',
    'Strictly Numbered Limited Editions (30 / 20 / 10 / 5) With Signed Provenance',
    'Four considered presentation grades, from archival cotton sheet to a bespoke teak shadow box',
  ];
  const painterBullets = [
    'A considered platform for original paintings and independent studio practices',
    'Collector-ready presentation, secure checkout and insured delivery coordination',
    'A clear application and approval process before artwork listings go live',
  ];
  return <main className="paper-grain min-h-screen px-5 py-14 md:px-10">
    <div className="mx-auto max-w-6xl">
      <Link href="/" className="text-xs font-bold uppercase tracking-widest text-clay">← Back to Gallery</Link>
      <section className="mt-9 rounded-[32px] border border-[#D5C5AA] bg-[#F9F4EA] p-7 shadow-soft md:p-12">
        <p className="eyebrow">Sell with Artiste™ · Creator applications</p>
        <h1 className="mt-3 max-w-4xl font-display text-5xl leading-tight md:text-6xl">A thoughtful home for independent creative work.</h1>
        <div className="mt-8 inline-flex flex-wrap rounded-full border border-[#D5C5AA] bg-white/70 p-1" role="group" aria-label="Choose your creative discipline">
          <button type="button" onClick={() => setDiscipline('painter')} aria-pressed={!photographer} className={`rounded-full px-5 py-3 text-xs font-bold transition ${!photographer ? 'bg-[#18221D] text-white' : 'text-[#65594d]'}`}>For Painters</button>
          <button type="button" onClick={() => setDiscipline('photographer')} aria-pressed={photographer} className={`rounded-full px-5 py-3 text-xs font-bold transition ${photographer ? 'bg-[#18221D] text-white' : 'text-[#65594d]'}`}>For Fine-Art Photographers</button>
        </div>
        {photographer ? <div className="mt-8">
          <p className="eyebrow">Fine-Art Photography · Collector Editions</p>
          <h2 className="mt-2 max-w-4xl font-display text-4xl leading-tight md:text-5xl">You Frame the Moment. We Honor Every Edition—And Only Earn When You Do.</h2>
          <ul className="mt-6 grid gap-4 md:grid-cols-2">{photographerBullets.map((item) => <li key={item} className="flex items-start gap-3 rounded-2xl border border-[#D5C5AA] bg-white/65 p-4 text-sm leading-6"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-[#C69249]"/>{item}</li>)}</ul>
          <p className="mt-5 max-w-3xl text-sm leading-7 text-muted">Your photographs are presented as numbered collector editions with a gold-sealed provenance dossier. Artiste™ coordinates archival production, bespoke framing and insured transit.</p>
          <Link href="/photography" className="mt-7 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-clay underline underline-offset-4">Explore Fine-Art Photography <ArrowUpRight size={14}/></Link>
        </div> : <div className="mt-8">
          <p className="eyebrow">Original Painting · Independent Studios</p>
          <h2 className="mt-2 max-w-4xl font-display text-4xl leading-tight md:text-5xl">Bring your original practice to a thoughtful community of collectors.</h2>
          <ul className="mt-6 grid gap-4 md:grid-cols-2">{painterBullets.map((item) => <li key={item} className="flex items-start gap-3 rounded-2xl border border-[#D5C5AA] bg-white/65 p-4 text-sm leading-6"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-[#C69249]"/>{item}</li>)}</ul>
          <p className="mt-5 max-w-3xl text-sm leading-7 text-muted">Artiste™ brings independent studios and thoughtful collectors together, with an approval process that protects the integrity of every original work.</p>
        </div>}
        <div className="mt-9 flex flex-wrap gap-3 border-t border-[#D5C5AA] pt-7"><Link href={`/artist?discipline=${photographer ? 'photographer' : 'painter'}`} className="btn-primary inline-flex items-center gap-2">Apply to join Artiste™ <ArrowUpRight size={15}/></Link><Link href="/artists" className="btn-secondary">Meet our creators</Link></div>
      </section>
    </div>
  </main>;
}
