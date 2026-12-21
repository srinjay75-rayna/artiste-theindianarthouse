"use client";
import { useState } from 'react';
import { Award, X } from 'lucide-react';

export default function AchievementShowcase({ achievements = [], compact = false }) {
  const [activeImage, setActiveImage] = useState('');
  if (!Array.isArray(achievements) || achievements.length === 0) return null;
  const entries = achievements;

  if (compact) {
    return <div className="mt-4 border-t border-[#E5DAC8] pt-3 text-left">
      <p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#A8793D]">Honours &amp; Exhibitions</p>
      <ul className="mt-2 space-y-1 text-xs text-[#4A4035]">
        {entries.slice(0, 3).map((award) => <li key={award.id || `${award.title}-${award.achievement_year || ''}`} className="flex min-w-0 items-center gap-2">
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#B88746]" />
          <span className="min-w-0 flex-1 truncate">{award.title}</span>
          <span className="shrink-0">{award.achievement_year ? ` (${award.achievement_year})` : ''}</span>
        </li>)}
      </ul>
      {entries.length > 3 && <p className="mt-2 text-[10px] text-[#8A7B65]">+ {entries.length - 3} more on profile</p>}
    </div>;
  }

  return <>
    <div className={compact
      ? 'mt-4 grid gap-2'
      : `mx-auto mt-7 grid gap-7 ${entries.length === 1 ? 'max-w-5xl grid-cols-1' : 'max-w-6xl grid-cols-1 md:grid-cols-2'}`}>
      {entries.map((entry) => {
        const photos = Array.isArray(entry.photo_urls) ? entry.photo_urls.filter(Boolean) : [];
        const year = String(entry.achievement_year || '').trim();
        return <article key={entry.id || `${entry.title}-${year}`} className={compact
          ? 'rounded-xl border border-[#B88746]/45 bg-[#F7F2E7] px-3 py-3 text-left'
          : 'overflow-hidden rounded-[26px] border border-[#B88746]/65 bg-[#F7F2E7] shadow-[0_14px_36px_rgba(68,54,34,0.08)]'}>
          <div className={compact ? 'flex items-start gap-2' : 'p-6 md:p-8'}>
            <Award size={compact ? 14 : 19} className={compact ? 'mt-0.5 shrink-0 text-[#B88746]' : 'mb-3 text-[#B88746]'}/>
            <div className="min-w-0">
              <p className={compact ? 'text-[8px] font-bold uppercase tracking-[.16em] text-[#A8793D]' : 'text-[10px] font-bold uppercase tracking-[.2em] text-[#A8793D]'}>
                {compact ? (year || 'Honour') : `Honour & Exhibition${year ? ` · ${year}` : ''}`}
              </p>
              <h3 className={compact ? 'mt-1 font-display text-base leading-tight text-[#2F4239]' : 'mt-1 font-display text-3xl leading-tight text-[#2F4239] md:text-4xl'}>{entry.title}</h3>
              {!compact && entry.description && <p className="mt-4 max-w-3xl whitespace-pre-line text-sm leading-7 text-[#625D52]">{entry.description}</p>}
            </div>
          </div>
          {!compact && photos.length > 0 && <div className="px-5 pb-6 md:px-8 md:pb-8">
            <button type="button" onClick={() => setActiveImage(photos[0])} className="group block w-full overflow-hidden rounded-2xl border-[5px] border-[#D1B27E] bg-[#2F4239] p-2 text-left shadow-inner focus:outline-none focus:ring-2 focus:ring-[#2F4239] focus:ring-offset-2">
              <span className="flex aspect-[16/9] max-h-[540px] w-full items-center justify-center overflow-hidden bg-[#2F4239]">
                <img src={photos[0]} alt={`${entry.title} exhibition or certificate photograph`} className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.015]" loading="lazy"/>
              </span>
              <span className="mt-2 block text-center text-[9px] font-bold uppercase tracking-[.16em] text-[#F2E5CF]">View exhibition / certificate image</span>
            </button>
            {photos.length > 1 && <div className="mt-3 flex flex-wrap gap-2">{photos.slice(1, 5).map((url, index) => <button key={`${entry.id || entry.title}-${index + 1}`} type="button" onClick={() => setActiveImage(url)} aria-label={`Expand ${entry.title} photograph ${index + 2}`} className="h-16 w-20 overflow-hidden rounded-lg border border-[#B88746]/65 bg-white p-1"><img src={url} alt={`${entry.title} supporting photograph ${index + 2}`} className="h-full w-full object-cover" loading="lazy"/></button>)}</div>}
          </div>}
          {compact && photos.length > 0 && <button type="button" onClick={() => setActiveImage(photos[0])} className="mt-3 block w-full overflow-hidden rounded-lg border border-[#B88746]/50 bg-white p-1"><img src={photos[0]} alt={`${entry.title} award`} className="h-16 w-full object-contain" loading="lazy"/></button>}
        </article>;
      })}
    </div>
    {activeImage && <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 p-4" role="dialog" aria-modal="true" aria-label="Expanded artist honour image" onMouseDown={(event) => { if (event.target === event.currentTarget) setActiveImage(''); }}>
      <button type="button" aria-label="Close award photo" onClick={() => setActiveImage('')} className="absolute right-5 top-5 rounded-full border border-white/30 bg-white p-2 text-[#2F4239]"><X size={18}/></button>
      <img src={activeImage} alt="Artist honour, exhibition or certificate" className="max-h-[90vh] max-w-[94vw] rounded-xl border-4 border-[#D1B27E] bg-[#F7F2E7] object-contain shadow-2xl"/>
    </div>}
  </>;
}
