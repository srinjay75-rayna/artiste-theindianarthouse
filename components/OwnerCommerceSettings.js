"use client";
import { hostFetch } from '@/lib/host-fetch';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgePercent, CheckCircle2, Crown, LockKeyhole, Save, ShieldCheck, Sparkles } from 'lucide-react';

const grades = ['Grade I · The Cotton Sheet', 'Grade II · The Etching Frame', 'Grade III · The Daguerre Canvas', 'Grade IV · The Baryta Floating Edition', 'Grade V · The Sovereign Museum Edition (Single Edition 1 of 1)'];
const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const dateInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};
const dateIso = (value) => value ? new Date(value).toISOString() : null;

export default function OwnerCommerceSettings({ paintings = [] }) {
  const [snapshot, setSnapshot] = useState({ global: {}, global_grades: [], artworks: [], pricing_artists: [] });
  const [pricingArtistId, setPricingArtistId] = useState('');
  const [pricingSelectionMode, setPricingSelectionMode] = useState('all');
  const [pricingArtworkIds, setPricingArtworkIds] = useState([]);
  const [pricingSearch, setPricingSearch] = useState('');
  const [pricingDropdownOpen, setPricingDropdownOpen] = useState(false);
  const [pricingMode, setPricingMode] = useState('profit');
  const [releaseArtworkId, setReleaseArtworkId] = useState('');
  const [discountScope, setDiscountScope] = useState('global');
  const [discountCategory, setDiscountCategory] = useState('photography');
  const [discountArtworkId, setDiscountArtworkId] = useState('');
  const [profitValues, setProfitValues] = useState(['', '', '', '']);
  const [retailValues, setRetailValues] = useState(['', '', '', '']);
  const [discount, setDiscount] = useState({ enabled: false, percent: '0', starts: '', ends: '' });
  const [release, setRelease] = useState({ grades: [1, 2, 3, 4, 5], note: '' });
  const [grade5, setGrade5] = useState({ small: '', large: '', cost: '', note: '', finishesText: '[]' });
  const [occasion, setOccasion] = useState({ enabled: false, message: '', starts: '', ends: '' });
  const [honeycomb, setHoneycomb] = useState({ email: '', address: '', pincode: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [collapsedSections, setCollapsedSections] = useState({});

  const load = useCallback(async () => {
    const response = await hostFetch('/api/owner/commerce-settings', { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not load private pricing settings.');
    setSnapshot({ global: data.global || {}, global_grades: data.global_grades || [], artworks: data.artworks || [], pricing_artists: data.pricing_artists || [] });
    setPricingArtistId((current) => current || data.pricing_artists?.[0]?.id || '');
    setReleaseArtworkId((current) => current || data.artworks?.find((item) => item.category === 'Photography')?.id || '');
    setDiscountArtworkId((current) => current || data.artworks?.find((item) => item.category === 'Photography')?.id || '');
    setGrade5({ small: String(data.global?.grade_5_small_retail_price ?? ''), large: String(data.global?.grade_5_large_retail_price ?? ''), cost: String(data.global?.grade_5_vendor_cost ?? ''), note: data.global?.grade_5_material_note || '', finishesText: JSON.stringify(data.global?.grade_5_frame_finishes || [], null, 2) });
    setHoneycomb({
      email: data.global?.honeycomb_partner_email || '',
      address: data.global?.honeycomb_hub_warehouse_address || '',
      pincode: data.global?.honeycomb_hub_pincode || '',
    });
    setOccasion({
      enabled: Boolean(data.global?.occasion_banner_enabled),
      message: data.global?.occasion_banner_message || '',
      starts: dateInput(data.global?.occasion_banner_starts_at),
      ends: dateInput(data.global?.occasion_banner_ends_at),
    });
  }, []);

  useEffect(() => {
    let active = true;
    load().catch((loadError) => { if (active) setError(loadError.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [load]);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('artiste_host_saved_sections_v24') || '{}');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) setCollapsedSections(saved);
    } catch { /* A malformed local preference must not block Host settings. */ }
  }, []);

  function setSectionCollapsed(key, collapsed) {
    setCollapsedSections((current) => {
      const next = { ...current, [key]: Boolean(collapsed) };
      try { window.localStorage.setItem('artiste_host_saved_sections_v24', JSON.stringify(next)); } catch { /* Saving remains server-backed if browser storage is unavailable. */ }
      return next;
    });
  }

  const pricingArtistPhotos = useMemo(() => snapshot.artworks.filter((item) => item.category === 'Photography' && String(item.artist_id) === String(pricingArtistId)), [snapshot.artworks, pricingArtistId]);
  const pricingTargetIds = useMemo(() => pricingSelectionMode === 'all'
    ? pricingArtistPhotos.map((item) => item.id)
    : pricingArtworkIds.filter((id) => pricingArtistPhotos.some((item) => String(item.id) === String(id))), [pricingSelectionMode, pricingArtistPhotos, pricingArtworkIds]);
  const selectedArtwork = useMemo(() => pricingArtistPhotos.find((item) => pricingTargetIds.some((id) => String(id) === String(item.id))) || null, [pricingArtistPhotos, pricingTargetIds]);
  const releaseArtwork = useMemo(() => snapshot.artworks.find((item) => String(item.id) === String(releaseArtworkId) && item.category === 'Photography') || null, [snapshot.artworks, releaseArtworkId]);
  const displayedGrades = selectedArtwork?.grades || [];
  const pricingArtistName = snapshot.pricing_artists.find((artist) => String(artist.id) === String(pricingArtistId))?.artist_name || '';
  const filteredPricingPhotos = pricingArtistPhotos.filter((item) => String(item.title || '').toLowerCase().includes(pricingSearch.trim().toLowerCase()));
  const discountArtworks = useMemo(() => snapshot.artworks.filter((item) => item.category === (discountCategory === 'painting' ? 'Painting' : 'Photography')), [snapshot.artworks, discountCategory]);
  const selectedDiscountArtwork = discountArtworks.find((item) => String(item.id) === String(discountArtworkId)) || null;

  useEffect(() => {
    const source = selectedArtwork?.grades || [];
    setProfitValues([1, 2, 3, 4].map((gradeNo) => {
      const row = source.find((grade) => Number(grade.grade) === gradeNo);
      return String(row?.host_profit ?? '');
    }));
    setRetailValues([1, 2, 3, 4].map((gradeNo) => {
      const row = source.find((grade) => Number(grade.grade) === gradeNo);
      return String(row?.original_retail_price ?? row?.retail_price ?? '');
    }));
  }, [selectedArtwork]);

  useEffect(() => {
    const artSettings = releaseArtwork?.settings || {};
    const legacyGrades = artSettings.edition_release_mode_v23 === 'grade_3_only' ? [3]
      : artSettings.edition_release_mode_v23 === 'collector_sovereign' ? [4, 5]
      : artSettings.edition_release_mode_v23 === 'sovereign_single' ? [5] : [1, 2, 3, 4, 5];
    setRelease({ grades: Array.isArray(artSettings.released_grade_numbers_v24) ? artSettings.released_grade_numbers_v24 : legacyGrades, note: artSettings.edition_release_note_v24 || artSettings.edition_release_note_v23 || '' });
  }, [releaseArtwork]);

  useEffect(() => {
    const artSettings = selectedDiscountArtwork?.settings || {};
    const hasOverride = discountScope === 'artwork' && artSettings.discount_enabled !== null && artSettings.discount_enabled !== undefined;
    const source = discountCategory === 'painting'
      ? (hasOverride ? artSettings : { discount_enabled: snapshot.global.painting_discount_enabled, discount_percent: snapshot.global.painting_discount_percent, discount_starts_at: snapshot.global.painting_discount_starts_at, discount_ends_at: snapshot.global.painting_discount_ends_at })
      : (hasOverride ? artSettings : snapshot.global);
    setDiscount({ enabled: Boolean(source.discount_enabled), percent: String(source.discount_percent ?? 0), starts: dateInput(source.discount_starts_at), ends: dateInput(source.discount_ends_at) });
  }, [discountCategory, discountScope, selectedDiscountArtwork, snapshot.global]);

  async function save(payload, key, successMessage) {
    if (busy) return;
    setBusy(key); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/commerce-settings', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save these settings.');
      setNotice('✓ Saved Successfully');
      setSectionCollapsed(key, true);
      await load();
    } catch (saveError) { setError(saveError.message || 'Could not save these settings.'); }
    finally { setBusy(''); }
  }

  function saveProfit() {
    if (!pricingArtistId || !pricingTargetIds.length) {
      setError('Choose one Photographer and at least one photograph before saving pricing.');
      return;
    }
    const values = {};
    for (let index = 0; index < 4; index += 1) {
      const raw = pricingMode === 'profit' ? profitValues[index] : retailValues[index];
      values[String(index + 1)] = raw;
    }
    save({
      scope: 'artwork',
      pricing_update: true,
      artist_id: pricingArtistId,
      painting_ids: pricingTargetIds,
      pricing_mode: pricingMode,
      pricing_values: values,
    }, 'profit', 'Photography pricing saved for the selected Photographer’s photographs.');
  }

  function saveDiscount() {
    if (discountScope === 'artwork' && !selectedDiscountArtwork) return;
    save({
      scope: discountScope,
      category: discountCategory,
      ...(discountScope === 'artwork' ? { painting_id: selectedDiscountArtwork.id } : {}),
      discount_enabled: discount.enabled,
      discount_percent: Number(discount.percent || 0),
      discount_starts_at: dateIso(discount.starts),
      discount_ends_at: dateIso(discount.ends),
    }, 'discount', 'Collector Privilege Discount settings saved.');
  }

  function resetDiscount() {
    if (discountScope === 'artwork' && !selectedDiscountArtwork) return;
    const resetValues = discountScope === 'artwork'
      ? { scope: 'artwork', category: discountCategory, painting_id: selectedDiscountArtwork.id, remove_discount_override: true }
      : { scope: 'global', category: discountCategory, discount_enabled: false, discount_percent: 0, discount_starts_at: null, discount_ends_at: null };
    save(resetValues, 'discount', 'Collector Privilege Discount reset.');
  }

  function saveRelease() {
    if (!releaseArtwork) return;
    save({ scope: 'artwork', category: 'photography', painting_id: releaseArtwork.id, released_grade_numbers_v24: release.grades, edition_release_note_v24: release.note }, 'release', 'Edition release controls saved.');
  }

  function saveGrade5() {
    let finishes;
    try { finishes = JSON.parse(grade5.finishesText || '[]'); } catch { setError('Sovereign frame finishes must be valid JSON.'); return; }
    save({ scope: 'global', category: 'photography', grade_5_small_retail_price: grade5.small === '' ? null : Number(grade5.small), grade_5_large_retail_price: grade5.large === '' ? null : Number(grade5.large), grade_5_vendor_cost: grade5.cost === '' ? null : Number(grade5.cost), grade_5_material_note: grade5.note, grade_5_frame_finishes: finishes }, 'grade5', 'Sovereign grade configuration saved.');
  }

  function saveHoneycomb() {
    save({ scope: 'global', honeycomb_partner_email: honeycomb.email, honeycomb_hub_warehouse_address: honeycomb.address, honeycomb_hub_pincode: honeycomb.pincode }, 'honeycomb', 'Honeycomb dispatch settings saved.');
  }

  async function sendTestHoneycomb() {
    if (busy) return;
    setBusy('test-email'); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/honeycomb-dispatch-test', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not send the Honeycomb test email.');
      setNotice(data.message || 'Test Honeycomb dispatch email sent.');
    } catch (err) { setError(err.message); } finally { setBusy(''); }
  }

  function saveOccasion() {
    save({
      scope: 'global',
      occasion_banner_enabled: occasion.enabled,
      occasion_banner_message: occasion.message,
      occasion_banner_starts_at: dateIso(occasion.starts),
      occasion_banner_ends_at: dateIso(occasion.ends),
    }, 'occasion', 'Occasion Privilege Banner settings saved.');
  }

  const spin = (key) => busy === key ? <span className="inline-spinner" aria-hidden="true"/> : <Save size={14}/>;
  const savedSummary = (key, label, value) => <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D5BF98] bg-[#FAF7F0] p-4"><div className="min-w-0"><p className="inline-flex items-center gap-2 text-xs font-semibold text-[#8A672E]"><CheckCircle2 size={15}/> Saved Successfully</p><p className="mt-1 text-sm font-semibold text-[#231F1E]">{label}</p><p className="mt-1 truncate text-[10px] text-muted">{value}</p></div><button type="button" className="btn-secondary" onClick={() => setSectionCollapsed(key, false)}>Edit</button></div>;

  return <section className="grid gap-6">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="eyebrow">Private host controls</p><h2 className="mt-1 font-display text-3xl">Pricing &amp; Collector Privileges</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-muted">Choose one Photographer, then apply the same Grade I–IV pricing to all of that Photographer’s photographs or only the selected photographs. Size-specific production costs adjust the retail price automatically. Grade V keeps its two fixed Host-quoted sizes. Photographer payout rules remain locked. Painting prices are not managed here.</p></div><span className="pill"><LockKeyhole size={11} className="mr-1"/> Host authenticated</span></div>
    {loading && <p className="rounded-xl border border-[#D9C6A6] bg-white/70 p-4 text-xs text-muted">Loading private host settings…</p>}
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
{collapsedSections.profit ? savedSummary('profit', 'Pricing & Host Profit Engine', `${pricingArtistName || 'Selected Photographer'} · ${pricingTargetIds.length} photograph(s) · ${pricingMode === 'profit' ? 'Host profit' : 'final customer price'} updated`) : <>
      <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="eyebrow">Fixed production cost · locked Photographer payout · Host pricing</p><h3 className="mt-1 font-display text-2xl">Pricing &amp; Host Profit Engine</h3></div><span className="pill"><ShieldCheck size={11} className="mr-1"/> Photographer payout locked</span></div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="label">Select one Photographer<select className="field mt-1" value={pricingArtistId} onChange={(event) => { setPricingArtistId(event.target.value); setPricingSelectionMode('all'); setPricingArtworkIds([]); setPricingSearch(''); setPricingDropdownOpen(false); }}><option value="">Choose a Photographer</option>{snapshot.pricing_artists.map((artist) => <option key={artist.id} value={artist.id}>{artist.artist_name}</option>)}</select></label>
        <label className="label">Apply pricing to<select className="field mt-1" value={pricingSelectionMode} onChange={(event) => { setPricingSelectionMode(event.target.value); setPricingArtworkIds([]); setPricingDropdownOpen(event.target.value === 'selected'); }} disabled={!pricingArtistId}><option value="all">All photographs by this Photographer</option><option value="selected">Selected photographs only</option></select></label>
      </div>
      {pricingArtistId && pricingSelectionMode === 'selected' && <div className="relative mt-3">
        <button type="button" className="field flex w-full items-center justify-between text-left" onClick={() => setPricingDropdownOpen((open) => !open)} aria-expanded={pricingDropdownOpen}>
          <span>{pricingArtworkIds.length ? `${pricingArtworkIds.length} photograph(s) selected` : 'Choose photographs'}</span><span aria-hidden="true">⌄</span>
        </button>
        {pricingDropdownOpen && <div className="absolute z-30 mt-1 w-full rounded-xl border border-[#D9C6A6] bg-[#FFFCF7] p-3 shadow-xl">
          <input className="field" type="search" value={pricingSearch} onChange={(event) => setPricingSearch(event.target.value)} placeholder="Search photograph by title…" aria-label="Search photographs" />
          <div className="mt-2 flex items-center justify-between gap-2"><span className="text-[10px] text-muted">{pricingArtworkIds.length} selected of {pricingArtistPhotos.length}</span><div className="flex gap-2"><button type="button" className="text-[10px] font-semibold text-[#8B6847]" onClick={() => setPricingArtworkIds(filteredPricingPhotos.map((item) => item.id))}>Select visible</button><button type="button" className="text-[10px] font-semibold text-[#8B6847]" onClick={() => setPricingArtworkIds([])}>Clear</button></div></div>
          <div className="mt-2 max-h-56 overflow-y-auto overscroll-contain border-t border-[#EEE5D9]">
            {filteredPricingPhotos.map((item) => <label key={item.id} className="flex cursor-pointer items-center gap-3 border-b border-[#EEE5D9] px-2 py-2.5 text-xs hover:bg-[#F7F1E8]"><input type="checkbox" className="h-4 w-4 accent-[#B88746]" checked={pricingArtworkIds.some((id) => String(id) === String(item.id))} onChange={(event) => setPricingArtworkIds((current) => event.target.checked ? [...new Set([...current, item.id])] : current.filter((id) => String(id) !== String(item.id)))}/><span className="min-w-0 flex-1 truncate">{item.title}</span><span className="text-[9px] text-muted">{item.is_approved ? 'Published' : 'Unpublished'}</span></label>)}
            {!filteredPricingPhotos.length && <p className="p-3 text-xs text-muted">No photographs match this search.</p>}
          </div>
          <div className="mt-2 flex justify-end"><button type="button" className="btn-secondary" onClick={() => setPricingDropdownOpen(false)}>Done</button></div>
        </div>}
      </div>}
      {pricingArtistId && pricingSelectionMode === 'all' && <p className="mt-3 rounded-xl border border-dashed border-[#D9C6A6] bg-white/55 p-3 text-xs text-muted">All {pricingArtistPhotos.length} photograph(s) belonging to {pricingArtistName} are selected. No other Photographer’s pricing will be changed.</p>}
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Pricing method">
        <button type="button" className={pricingMode === 'profit' ? 'btn-primary' : 'btn-secondary'} onClick={() => setPricingMode('profit')}>Set Host Profit</button>
        <button type="button" className={pricingMode === 'retail' ? 'btn-primary' : 'btn-secondary'} onClick={() => setPricingMode('retail')}>Set Final Customer Price</button>
      </div>
      {pricingTargetIds.length > 0 && displayedGrades.length ? <>
        <div className="mt-4 overflow-x-auto rounded-xl border border-[#D9C6A6] bg-white/80"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-[#EEE5D9] text-[9px] uppercase tracking-[.15em] text-[#72583D]"><tr><th className="p-3">Edition</th><th className="p-3">Production cost · private</th><th className="p-3">Photographer payout · locked</th><th className="p-3">Host profit · private</th><th className="p-3">Customer retail</th><th className="p-3">{pricingMode === 'profit' ? 'Set Host Profit' : 'Set Final Customer Price'}</th></tr></thead><tbody>{displayedGrades.filter((grade) => Number(grade.grade) <= 4).map((grade) => { const index = Number(grade.grade) - 1; const editableValue = pricingMode === 'profit' ? profitValues[index] : retailValues[index]; return <tr key={grade.grade} className="border-t border-[#EEE5D9]"><td className="p-3 font-semibold">{grades[index]}</td><td className="p-3"><span className="font-semibold">{money(grade.fixed_lab_cost)}</span><small className="mt-1 block text-[9px] text-muted">{grade.lab_cost_is_estimate ? 'Bespoke estimate' : 'V26 supplied rate card · GST inclusive'}</small></td><td className="p-3"><span className="inline-flex items-center gap-1 text-[#365B48]"><LockKeyhole size={11}/>{money(grade.artist_payout_locked)}</span></td><td className="p-3 font-semibold">{money(grade.host_profit)}</td><td className="p-3 font-semibold"><span className="flex flex-wrap items-baseline gap-2">{Number(grade.discount_amount) > 0 && <del className="text-[10px] font-normal text-muted">{money(grade.original_retail_price)}</del>}<span>{money(grade.retail_price)}</span></span>{Number(grade.discount_amount) > 0 && <small className="mt-1 block text-[9px] text-[#8B6847]">After active discount</small>}</td><td className="p-3"><label className="sr-only" htmlFor={`host-pricing-${grade.grade}`}>{pricingMode === 'profit' ? 'Host profit' : 'Final customer price'} for {grades[index]}</label><input id={`host-pricing-${grade.grade}`} className="field max-w-36" type="number" min="0" step="1" value={editableValue ?? ''} onChange={(event) => pricingMode === 'profit' ? setProfitValues((current) => current.map((value, i) => i === index ? event.target.value : value)) : setRetailValues((current) => current.map((value, i) => i === index ? event.target.value : value))}/></td></tr>; })}</tbody></table></div>
        <div className="mt-5 rounded-xl border border-[#D9C6A6] bg-white/80 p-3">
          <div className="mb-3"><h4 className="font-display text-xl">Size-wise production &amp; retail schedule</h4><p className="mt-1 text-[10px] leading-5 text-muted">Each rectangular size uses its own V26 lab cost and default Host margin. The Photographer payout is fixed across sizes within a grade. A Host grade-level pricing override, when saved, applies across that grade’s sizes. Grade V is intentionally excluded.</p></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[920px] text-left text-[11px]"><thead className="bg-[#EEE5D9] text-[9px] uppercase tracking-[.12em] text-[#72583D]"><tr><th className="p-2.5">Grade</th><th className="p-2.5">Rectangular size</th><th className="p-2.5">Production · private</th><th className="p-2.5">Photographer payout · locked</th><th className="p-2.5">Host profit · private</th><th className="p-2.5">Retail before discount</th><th className="p-2.5">Customer price</th></tr></thead><tbody>{(selectedArtwork?.size_pricing || []).flatMap((group) => (group.sizes || []).map((size) => <tr key={`${group.grade}-${size.key}`} className="border-t border-[#EEE5D9]"><td className="p-2.5 font-semibold">Grade {['I','II','III','IV'][group.grade - 1]}</td><td className="p-2.5 whitespace-nowrap">{size.size}</td><td className="p-2.5">{money(size.production_cost)}{size.lab_cost_is_estimate && <small className="block text-[9px] text-[#9A6A32]">Estimate</small>}</td><td className="p-2.5 text-[#365B48]">{money(size.photographer_payout_locked)}</td><td className="p-2.5">{money(size.host_profit_after_discount)}{Number(size.discount_amount) > 0 && <small className="block text-[9px] text-muted">Before discount: {money(size.host_profit)}</small>}</td><td className="p-2.5">{money(size.base_retail_price)}</td><td className="p-2.5 font-semibold">{money(size.customer_price)}</td></tr>))}</tbody></table></div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="max-w-3xl text-[10px] leading-5 text-muted">The same Grade I–IV pricing values will be applied only to the {pricingTargetIds.length} selected photograph(s) by {pricingArtistName}. Customer-price mode sets the retail price at each grade’s signature size; the resulting Host profit applies across that grade’s rectangular sizes. A timed discount can reduce Host profit only; the Photographer’s guaranteed payout is never reduced. Grade V retains its separate Host quotation.</p><button type="button" className="btn-primary" disabled={Boolean(busy) || !pricingTargetIds.length} onClick={saveProfit} aria-busy={busy === 'profit'}>{spin('profit')} {busy === 'profit' ? 'Saving…' : `Save Pricing for ${pricingTargetIds.length} Photograph(s)`}</button></div>
        <p className="mt-2 text-[9px] leading-5 text-muted">The V26 supplied lab-cost figures already include 18% GST; GST is not added again. Live insured Shiprocket shipping is calculated separately at checkout. Production costs and Host margins remain private. A saved Host pricing override supersedes the default margin matrix for that selected grade.</p>
      </> : <p className="mt-4 rounded-xl border border-dashed border-[#D9C6A6] p-5 text-sm text-muted">{!pricingArtistId ? 'Choose one Photographer to load only that Photographer’s pricing.' : pricingSelectionMode === 'selected' ? 'Choose one or more photographs in the selector above.' : 'This Photographer has no photography listings to price.'}</p>}

      </>}
    </section>

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
{collapsedSections.discount ? savedSummary('discount', 'Collector Privilege Discount', `${discountCategory === 'painting' ? 'Original Paintings' : 'Fine-Art Photography'} · ${discountScope === 'global' ? 'Global default' : (selectedDiscountArtwork?.title || 'Individual artwork')} · ${discount.enabled ? `${discount.percent}% ON` : 'OFF'}`) : <>
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#FAF7F0] p-2 text-[#B88746]"><BadgePercent size={18}/></span><div><p className="eyebrow">Timed collector pricing</p><h3 className="font-display text-2xl">Collector Privilege Discount</h3></div></div>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <label className="label">Artwork category<select className="field mt-1" value={discountCategory} onChange={(event) => { setDiscountCategory(event.target.value); const next = snapshot.artworks.find((item) => item.category === (event.target.value === 'painting' ? 'Painting' : 'Photography')); setDiscountArtworkId(next?.id || ''); }}><option value="painting">All Original Paintings</option><option value="photography">All Fine-Art Photography</option></select></label>
        <label className="label">Discount scope<select className="field mt-1" value={discountScope} onChange={(event) => setDiscountScope(event.target.value)}><option value="global">Global Default</option><option value="artwork">Individual Artwork</option></select></label>
        {discountScope === 'artwork' && <label className="label">Select artwork<select className="field mt-1" value={discountArtworkId} onChange={(event) => setDiscountArtworkId(event.target.value)}><option value="">Choose an artwork</option>{discountArtworks.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.artist_name}</option>)}</select></label>}
        <label className="label">Discount Percentage (%)<input className="field mt-1" type="number" min="0" max="100" step="0.5" value={discount.percent} onChange={(event) => setDiscount((current) => ({ ...current, percent: event.target.value }))}/></label>
        <label className="label">Start date &amp; time<input className="field mt-1" type="datetime-local" value={discount.starts} onChange={(event) => setDiscount((current) => ({ ...current, starts: event.target.value }))}/></label>
        <label className="label">End date &amp; time<input className="field mt-1" type="datetime-local" value={discount.ends} onChange={(event) => setDiscount((current) => ({ ...current, ends: event.target.value }))}/></label>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><label className="inline-flex items-center gap-3 text-xs font-semibold"><input type="checkbox" checked={discount.enabled} onChange={(event) => setDiscount((current) => ({ ...current, enabled: event.target.checked }))} className="h-4 w-4 accent-[#B88746]"/> Collector Privilege Discount ON</label><div className="flex gap-2"><button type="button" className="btn-secondary" disabled={Boolean(busy) || (discountScope === 'artwork' && !selectedDiscountArtwork)} onClick={resetDiscount}>Reset / Remove</button><button type="button" className="btn-primary" disabled={Boolean(busy) || (discountScope === 'artwork' && !selectedDiscountArtwork)} onClick={saveDiscount} aria-busy={busy === 'discount'}>{spin('discount')} {busy === 'discount' ? 'Saving…' : 'Save Discount'}</button></div></div>
      <p className="mt-3 text-[10px] leading-5 text-muted">Painting discounts are capped at the platform commission margin; the Painter's original guaranteed payout remains unchanged. Photography discounts do not reduce the Photographer's fixed payout. Only active date windows are advertised or charged.</p>

      </>}
    </section>

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
{collapsedSections.release ? savedSummary('release', 'Edition Grade Release Lock', `${releaseArtwork?.title || 'Selected photograph'} · Released grades: ${release.grades.join(', ') || 'None'}`) : <>
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#FAF7F0] p-2 text-[#B88746]"><Crown size={18}/></span><div><p className="eyebrow">Curatorial access</p><h3 className="font-display text-2xl">Edition Grade Release Lock</h3></div></div>
      {releaseArtwork ? <>
        <p className="mt-3 text-xs text-muted">First choose one photograph. The switches below apply only to that photograph; they never change another photograph's release.</p>
        <label className="label mt-3 block">Photograph to manage<select className="field mt-1" value={releaseArtworkId} onChange={(event) => setReleaseArtworkId(event.target.value)}><option value="">Choose a photograph</option>{snapshot.artworks.filter((item) => item.category === 'Photography').map((item) => <option key={item.id} value={item.id}>{item.title} · {item.artist_name}</option>)}</select></label>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{grades.map((label, index) => { const number = index + 1; const enabled = release.grades.includes(number); return <label key={number} className="flex items-center gap-3 rounded-xl border border-[#D9C6A6] bg-white/70 p-3 text-xs font-semibold"><input type="checkbox" className="h-4 w-4 accent-[#B88746]" checked={enabled} onChange={(event) => setRelease((current) => ({ ...current, grades: event.target.checked ? [...new Set([...current.grades, number])].sort((a,b) => a-b) : current.grades.filter((grade) => grade !== number) }))}/><span>{label}</span><span className={`ml-auto text-[9px] ${enabled ? 'text-[#365B48]' : 'text-muted'}`}>{enabled ? 'ON' : 'OFF'}</span></label>; })}</div>
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn-secondary" onClick={() => setRelease((current) => ({ ...current, grades: [1,2,3,4,5] }))}>Release All Grades</button><button type="button" className="btn-secondary" onClick={saveRelease}>Release Selected Grades</button><button type="button" className="btn-secondary" onClick={() => setRelease((current) => ({ ...current, grades: [] }))}>Release None</button></div>
        {release.grades.length < 5 && <label className="label mt-3">Curatorial Release Note<textarea className="field mt-1 min-h-24" maxLength={500} value={release.note} onChange={(event) => setRelease((current) => ({ ...current, note: event.target.value }))} placeholder="A short curatorial reason for this restricted release."/></label>}
        <div className="mt-4 flex justify-end"><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveRelease} aria-busy={busy === 'release'}>{spin('release')} {busy === 'release' ? 'Saving…' : 'Save Grade Availability'}</button></div>
      </> : <p className="mt-3 text-xs text-muted">Choose a fine-art photograph above to manage its individual grade switches.</p>}

      </>}
    </section>

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
{collapsedSections.honeycomb ? savedSummary('honeycomb', 'Private Production Partner Dispatch', `${honeycomb.email || 'No partner email saved'} · ${honeycomb.pincode || 'No hub pincode saved'}`) : <>
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#FAF7F0] p-2 text-[#B88746]"><ShieldCheck size={18}/></span><div><p className="eyebrow">Private white-label production routing</p><h3 className="font-display text-2xl">Honeycomb Partner Dispatch</h3></div></div>
      <div className="mt-4 grid gap-3 md:grid-cols-2"><label className="label">Honeycomb Partner Email<input className="field mt-1" type="email" maxLength={254} value={honeycomb.email} onChange={(event) => setHoneycomb((current) => ({ ...current, email: event.target.value }))} placeholder="production@partner.example"/></label><label className="label">Honeycomb Hub Pincode<input className="field mt-1" inputMode="numeric" maxLength={6} value={honeycomb.pincode} onChange={(event) => setHoneycomb((current) => ({ ...current, pincode: event.target.value.replace(/\D/g, '').slice(0, 6) }))} placeholder="6-digit PIN"/></label><label className="label md:col-span-2">Honeycomb Hub Warehouse Address<textarea className="field mt-1 min-h-20" maxLength={1000} value={honeycomb.address} onChange={(event) => setHoneycomb((current) => ({ ...current, address: event.target.value }))} placeholder="Full dispatch / warehouse pickup address"/></label></div>
      <div className="mt-4 flex flex-wrap justify-end gap-2"><button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={sendTestHoneycomb} aria-busy={busy === 'test-email'}>{spin('test-email')} {busy === 'test-email' ? 'Sending test…' : 'Send Test Honeycomb Dispatch Email'}</button><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveHoneycomb} aria-busy={busy === 'honeycomb'}>{spin('honeycomb')} {busy === 'honeycomb' ? 'Saving…' : 'Save Honeycomb Details'}</button></div>

      </>}
    </section>

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
{collapsedSections.grade5 ? savedSummary('grade5', 'Sovereign Museum Edition · Grade V', `24 × 36: ${grade5.small || 'Not configured'} · 36 × 54: ${grade5.large || 'Not configured'}`) : <>
      <div><p className="eyebrow">Host quotation · one shared 1 of 1 edition</p><h3 className="font-display text-2xl">Sovereign Museum Edition · Grade V</h3></div>
      <div className="mt-4 grid gap-3 md:grid-cols-3"><label className="label">Collector Scale · 24 × 36 in retail price<input className="field mt-1" type="number" min="0" step="100" value={grade5.small} onChange={(event) => setGrade5((current) => ({ ...current, small: event.target.value }))}/></label><label className="label">Monumental Scale · 36 × 54 in retail price<input className="field mt-1" type="number" min="0" step="100" value={grade5.large} onChange={(event) => setGrade5((current) => ({ ...current, large: event.target.value }))}/></label><label className="label">Private vendor cost override (optional)<input className="field mt-1" type="number" min="0" step="100" value={grade5.cost} onChange={(event) => setGrade5((current) => ({ ...current, cost: event.target.value }))}/><small className="mt-1 block text-[9px] text-muted">Leave blank to use the size-specific estimates: ₹23,500 for 24 × 36 in and ₹56,000 for 36 × 54 in. An entered amount overrides both sizes.</small></label></div>
      <label className="label mt-3">Material specification note<textarea className="field mt-1 min-h-20" maxLength={1200} value={grade5.note} onChange={(event) => setGrade5((current) => ({ ...current, note: event.target.value }))}/></label>
      <label className="label mt-3">Approved bespoke frame finishes · JSON array<textarea className="field mt-1 min-h-28 font-mono text-xs" value={grade5.finishesText} onChange={(event) => setGrade5((current) => ({ ...current, finishesText: event.target.value }))} placeholder='[{"id":"walnut","name":"Walnut","color":"#4A3022"}]'/></label>
      <div className="mt-3 flex justify-end"><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveGrade5} aria-busy={busy === 'grade5'}>{spin('grade5')} {busy === 'grade5' ? 'Saving…' : 'Save Sovereign Configuration'}</button></div>
      <p className="mt-2 text-[10px] leading-5 text-muted">The two Sovereign sizes share one edition counter. Vendor cost, material notes and finishes remain private to Host APIs.</p>

      </>}
    </section>

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
{collapsedSections.occasion ? savedSummary('occasion', 'Occasion Privilege Banner', `${occasion.enabled ? 'ON' : 'OFF'} · ${occasion.message || 'No message saved'}`) : <>
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#FAF7F0] p-2 text-[#B88746]"><Sparkles size={18}/></span><div><p className="eyebrow">Invisible unless active</p><h3 className="font-display text-2xl">Occasion Privilege Banner</h3></div></div>
      <label className="label mt-4">Occasion / Sale Message<input className="field mt-1" maxLength={220} value={occasion.message} onChange={(event) => setOccasion((current) => ({ ...current, message: event.target.value }))} placeholder="Good Friday Collector Privilege — 15% Off Select Editions"/></label>
      <div className="mt-3 grid gap-3 md:grid-cols-2"><label className="label">Start date &amp; time (optional)<input className="field mt-1" type="datetime-local" value={occasion.starts} onChange={(event) => setOccasion((current) => ({ ...current, starts: event.target.value }))}/></label><label className="label">End date &amp; time (optional)<input className="field mt-1" type="datetime-local" value={occasion.ends} onChange={(event) => setOccasion((current) => ({ ...current, ends: event.target.value }))}/></label></div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><label className="inline-flex items-center gap-3 text-xs font-semibold"><input type="checkbox" checked={occasion.enabled} onChange={(event) => setOccasion((current) => ({ ...current, enabled: event.target.checked }))} className="h-4 w-4 accent-[#B88746]"/> Occasion Privilege Banner ON</label><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveOccasion} aria-busy={busy === 'occasion'}>{spin('occasion')} {busy === 'occasion' ? 'Saving…' : 'Save Occasion Banner'}</button></div>
      <p className="mt-3 text-[10px] leading-5 text-muted">When OFF, outside its time window, or without a message, no public banner element is rendered.</p>

      </>}
    </section>
  </section>;
}
