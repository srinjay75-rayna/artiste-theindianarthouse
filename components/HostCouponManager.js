'use client';
import { useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';
import { Trash2 } from 'lucide-react';
const blank = { id:'', code:'', discount_percent:'10', category:'all', artwork_ids:[], enabled:false, starts_at:'', ends_at:'' };
const localDate = (value) => { if (!value) return ''; const d = new Date(value); if (!Number.isFinite(d.getTime())) return ''; const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d); const g=(k)=>parts.find(p=>p.type===k)?.value||''; return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`; };
const iso = (value) => value ? new Date(`${value}:00+05:30`).toISOString() : null;
export default function HostCouponManager({ paintings = [], onSaved = () => {} }) {
  const [rows,setRows]=useState([]); const [draft,setDraft]=useState(blank); const [busy,setBusy]=useState(false); const [error,setError]=useState('');
  async function load(){ const r=await hostFetch('/api/owner/coupons',{cache:'no-store'}); const d=await r.json().catch(()=>({})); if(!r.ok) throw new Error(d.error||'Could not load coupons.'); setRows(d.coupons||[]); }
  useEffect(()=>{load().catch(e=>setError(e.message));},[]);
  function edit(row){setDraft({...row, artwork_ids:row.artwork_ids||[], starts_at:localDate(row.starts_at), ends_at:localDate(row.ends_at)});setError('');setNotice('');}
  async function save(){
    if (busy) return;
    setBusy(true); setError('');
    try {
      const r = await hostFetch('/api/owner/coupons', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...draft, starts_at:iso(draft.starts_at), ends_at:iso(draft.ends_at)}) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok || !d.coupon) throw new Error(d.error || 'The coupon was not saved. Please review the details and try again.');

      // A successful POST confirms the database write. Reflect it immediately
      // so the saved row is visible even if the follow-up GET is delayed.
      setRows((current) => {
        const exists = current.some((row) => String(row.id) === String(d.coupon.id));
        return exists
          ? current.map((row) => String(row.id) === String(d.coupon.id) ? d.coupon : row)
          : [d.coupon, ...current];
      });
      setDraft(blank);
      onSaved(`Coupon ${d.coupon.code} saved and locked${d.coupon.enabled ? ' and activated' : ' (OFF)'}. Existing automatic discounts and bundle offers remain unchanged.`);

      // A refresh failure must not make a confirmed database write look like
      // a failed save. Keep the returned row visible and report refresh issues.
      try { await load(); }
      catch (refreshError) { setError(`Coupon saved successfully, but the coupon list could not refresh: ${refreshError.message || 'Please reopen the section to refresh.'}`); }
    } catch (e) { setError(e.message || 'Could not save coupon.'); }
    finally { setBusy(false); }
  }
  async function remove(id){if(!window.confirm('Delete this coupon code?'))return;setBusy(true);try{const r=await hostFetch('/api/owner/coupons',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'delete',id})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Could not delete coupon.');await load();}catch(e){setError(e.message);}finally{setBusy(false);}}
  const eligible = paintings.filter(p=>draft.category==='all'||p.category===draft.category);
  return <section className="mt-5 rounded-2xl border border-[#D5C5AA] bg-[#FAF5EB] p-4">
    <div><p className="eyebrow">Additional checkout privilege · independent of automatic offers</p><h3 className="font-display text-2xl">Host Coupon Codes</h3><p className="mt-1 text-xs leading-5 text-muted">Create a code customers can enter at checkout. It applies only to the works selected below, or to all works when no individual works are selected.</p></div>
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      <label className="label">Coupon code<input className="field mt-1" maxLength={24} value={draft.code} onChange={e=>setDraft(v=>({...v,code:e.target.value.toUpperCase()}))} placeholder="e.g. COLLECTOR10" /></label>
      <label className="label">Discount (%)<input className="field mt-1" type="number" min="0.01" max="100" step="0.5" value={draft.discount_percent} onChange={e=>setDraft(v=>({...v,discount_percent:e.target.value}))}/></label>
      <label className="label">Applies to<select className="field mt-1" value={draft.category} onChange={e=>setDraft(v=>({...v,category:e.target.value,artwork_ids:[]}))}><option value="all">All works</option><option value="Photography">Fine-Art Photography</option><option value="Painting">Original Paintings</option></select></label>
      <label className="flex items-center gap-2 self-end rounded-xl border border-[#D5C5AA] p-3 text-xs font-semibold"><input type="checkbox" checked={draft.enabled===true} onChange={e=>setDraft(v=>({...v,enabled:e.target.checked}))}/> Coupon ON</label>
    </div>
    <div className="mt-3 rounded-xl border border-[#D5C5AA] bg-white/70 p-3"><p className="text-[9px] font-bold uppercase tracking-wider text-muted">Optional work selection · leave empty to apply to all works in the selected category</p><div className="mt-2 max-h-48 overflow-y-auto">{eligible.map(p=><label key={p.id} className="flex items-center gap-2 border-b border-[#EEE5D9] py-2 text-xs"><input type="checkbox" checked={draft.artwork_ids.includes(p.id)} onChange={e=>setDraft(v=>({...v,artwork_ids:e.target.checked?[...new Set([...v.artwork_ids,p.id])]:v.artwork_ids.filter(id=>id!==p.id)}))}/><span className="min-w-0 flex-1">{p.title||'Untitled work'}</span><small className="text-muted">{p.category}</small></label>)}</div><p className="mt-2 text-[10px] text-muted">{draft.artwork_ids.length ? `${draft.artwork_ids.length} selected works` : 'All eligible works'}</p></div>
    <div className="mt-3 grid gap-3 md:grid-cols-2"><label className="label">Start date &amp; time (IST, optional)<input className="field mt-1" type="datetime-local" value={draft.starts_at||''} onChange={e=>setDraft(v=>({...v,starts_at:e.target.value}))}/></label><label className="label">End date &amp; time (IST, optional)<input className="field mt-1" type="datetime-local" value={draft.ends_at||''} onChange={e=>setDraft(v=>({...v,ends_at:e.target.value}))}/></label></div>
    {error&&<p className="mt-3 text-xs text-red-700" role="alert">{error}</p>}
    <div className="mt-3 flex flex-wrap justify-end gap-2"><button type="button" className="btn-secondary" disabled={busy} onClick={()=>{setDraft(blank);setError('');}}>RESET</button><button type="button" className="btn-primary" disabled={busy} onClick={save} aria-busy={busy}>{busy?'Saving…':draft.id?'SAVE & LOCK COUPON':'CREATE & LOCK COUPON'}</button></div>
    <div className="mt-4 grid gap-2">{rows.map(row=><article key={row.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#D5C5AA] bg-white/75 p-3"><div className="min-w-0 flex-1"><b className="text-sm tracking-wider">{row.code} · {row.discount_percent}%</b><p className="mt-1 text-[10px] text-muted">{row.category==='all'?'All works':row.category} · {row.artwork_ids?.length?`${row.artwork_ids.length} selected works`:'All eligible works'} · {row.enabled?'ON':'OFF'}</p></div><button type="button" className="btn-secondary" onClick={()=>edit(row)}>Edit</button><button type="button" className="rounded-full p-2 text-[#8B4C39] hover:bg-red-50" aria-label={`Delete coupon ${row.code}`} onClick={()=>remove(row.id)}><Trash2 size={14}/></button></article>)}{!rows.length&&<p className="text-xs text-muted">No coupon codes created yet.</p>}</div>
  </section>;
}
