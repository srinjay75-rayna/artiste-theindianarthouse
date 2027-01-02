'use client';

import { useId, useState } from 'react';
import { ArrowUpRight, Search } from 'lucide-react';

export function stockText(work) {
  const photo = work.category === 'Photography';
  const inventory = photo ? work.edition_inventory : null;
  const count = work.is_sold ? 0 : inventory?.total_remaining ?? work.stock_quantity ?? null;
  const status = work.is_approved === false ? 'Awaiting approval' : count == null ? 'Stock unavailable'
    : Number(count) > 0 ? count + ' in stock' : 'Sold out';
  return photo && inventory?.grade_breakdown ? status + ' · G1 / G2 / G3 / G4: ' + inventory.grade_breakdown.join(' / ') : status;
}

export default function ArtworkPicker({ works, label, value, onChange, multiple = false }) {
  const [query, setQuery] = useState('');
  const id = useId();
  const selected = multiple ? value : [value];
  const filtered = works.filter(work => query.trim().toLowerCase().split(/\s+/).every(term =>
    [work.title, work.artist_name, work.category, work.medium, work.id].join(' ').toLowerCase().includes(term)));
  const available = work => work.is_approved !== false && !work.is_sold && Number(work.stock_quantity ?? 0) > 0;
  const results = <div className="rounded-xl border border-[#D5C5AA] bg-white p-3 text-sm">
    <label className="flex items-center gap-2 rounded-lg bg-[#F9F4EA] px-3 py-2">
      <Search size={16} /><input type="search" className="min-w-0 flex-1 bg-transparent" aria-label={'Search ' + label} placeholder="Title, artist or medium" value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    <div className="my-2 flex flex-wrap items-center justify-between gap-2 text-xs">
      <span aria-live="polite">{filtered.length} results</span>
      {multiple && <button type="button" className="house-action" onClick={() => onChange([...new Set([...selected, ...filtered.filter(available).map(work => work.id)])])}>Select available <ArrowUpRight size={14}/></button>}
      {multiple && !!selected.length && <button type="button" className="house-action" onClick={() => onChange([])}>Clear <ArrowUpRight size={14}/></button>}
    </div>
    <div className="max-h-64 divide-y divide-[#EAE1D0] overflow-auto">
      {filtered.map(work => <label key={work.id} className="flex cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-[#FBF7F0] has-[:checked]:bg-[#EBF0EA]">
        <input name={multiple ? undefined : id} className="mt-1 accent-[#2F4239]" type={multiple ? 'checkbox' : 'radio'} checked={selected.includes(work.id)}
          disabled={multiple && !available(work) && !selected.includes(work.id)}
          onChange={event => {
            if (multiple) onChange(event.target.checked ? [...selected, work.id] : selected.filter(item => item !== work.id));
            else { onChange(work.id); setQuery(''); event.target.closest('details').open = false; }
          }}/>
        <span><b className="block">{work.title}</b><small>{work.artist_name} · {stockText(work)}</small></span>
      </label>)}
      {!filtered.length && <p className="py-3">No matching artwork. Try the artist’s name.</p>}
    </div>
  </div>;
  if (multiple) return <div className="min-w-0"><h4 className="mb-2 font-semibold">{label} · {selected.length} selected</h4>{results}</div>;
  const current = works.find(work => work.id === value);
  return <div className="min-w-0"><span className="label">{label}</span>
    <details className="relative mt-1">
      <summary className="field cursor-pointer truncate">{current?.title || 'Choose an artwork'} ▾</summary>
      <div className="absolute right-0 z-30 mt-1 w-full md:w-[min(28rem,80vw)]">{results}</div>
    </details>
    {current && <p className="mt-1 text-xs">{current.artist_name} · {stockText(current)}</p>}
  </div>;
}
