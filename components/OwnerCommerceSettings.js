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
  const [snapshot, setSnapshot] = useState({ global: {}, global_grades: [], artworks: [] });
  const [selectedId, setSelectedId] = useState('');
  const [releaseArtworkId, setReleaseArtworkId] = useState('');
  const [targetScope, setTargetScope] = useState('global');
  const [discountScope, setDiscountScope] = useState('global');
  const [discountCategory, setDiscountCategory] = useState('photography');
  const [discountArtworkId, setDiscountArtworkId] = useState('');
  const [profitValues, setProfitValues] = useState(['', '', '', '', '']);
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
    setSnapshot({ global: data.global || {}, global_grades: data.global_grades || [], artworks: data.artworks || [] });
    setSelectedId((current) => current || data.artworks?.find((item) => item.category === 'Photography')?.id || '');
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

  const selectedArtwork = useMemo(() => snapshot.artworks.find((item) => String(item.id) === String(selectedId)) || null, [snapshot.artworks, selectedId]);
  const releaseArtwork = useMemo(() => snapshot.artworks.find((item) => String(item.id) === String(releaseArtworkId) && item.category === 'Photography') || null, [snapshot.artworks, releaseArtworkId]);

  const displayedGrades = targetScope === 'global'
    ? (snapshot.global_grades || [])
    : (selectedArtwork?.grades || []);
  const discountArtworks = useMemo(() => snapshot.artworks.filter((item) => item.category === (discountCategory === 'painting' ? 'Painting' : 'Photography')), [snapshot.artworks, discountCategory]);
  const selectedDiscountArtwork = discountArtworks.find((item) => String(item.id) === String(discountArtworkId)) || null;

  useEffect(() => {
    const source = targetScope === 'global' ? (snapshot.global_grades || []) : (selectedArtwork?.grades || []);
    const settings = targetScope === 'global' ? snapshot.global : (selectedArtwork?.settings || {});
    setProfitValues(source.map((grade, index) => {
      const key = `host_profit_grade_${index + 1}`;
      return String(settings?.[key] ?? grade.host_profit ?? '');
    }));
    const artSettings = releaseArtwork?.settings || {};
    const legacyGrades = artSettings.edition_release_mode_v23 === 'grade_3_only' ? [3]
      : artSettings.edition_release_mode_v23 === 'collector_sovereign' ? [4, 5]
      : artSettings.edition_release_mode_v23 === 'sovereign_single' ? [5] : [1, 2, 3, 4, 5];
    setRelease({ grades: Array.isArray(artSettings.released_grade_numbers_v24) ? artSettings.released_grade_numbers_v24 : legacyGrades, note: artSettings.edition_release_note_v24 || artSettings.edition_release_note_v23 || '' });
  }, [selectedArtwork, releaseArtwork, targetScope, snapshot.global, snapshot.global_grades]);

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
    if (targetScope === 'artwork' && !selectedArtwork) return;
    const payload = { scope: targetScope, ...(targetScope === 'artwork' ? { painting_id: selectedArtwork.id } : {}) };
    profitValues.forEach((value, index) => { payload[`host_profit_grade_${index + 1}`] = value === '' ? null : Number(value); });
    save(payload, 'profit', 'Host profit settings saved.');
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
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="eyebrow">Private host controls</p><h2 className="mt-1 font-display text-3xl">Pricing &amp; Collector Privileges</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-muted">Set one default retail price structure for all photographs, or override one selected photograph. Grade I–IV customer prices scale by the chosen print area; Grade V keeps its two fixed Host-quoted sizes. Photographer payout rules remain locked. Painting prices are not managed here.</p></div><span className="pill"><LockKeyhole size={11} className="mr-1"/> Host authenticated</span></div>
    {loading && <p className="rounded-xl border border-[#D9C6A6] bg-white/70 p-4 text-xs text-muted">Loading private host settings…</p>}
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
{collapsedSections.profit ? savedSummary('profit', 'Pricing & Host Profit Engine', `${targetScope === 'global' ? 'Global photography default' : (selectedArtwork?.title || 'Selected artwork')} · ${displayedGrades.length} grades`) : <>
      <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="eyebrow">Fixed cost · locked payout · editable host profit</p><h3 className="mt-1 font-display text-2xl">Pricing &amp; Host Profit Engine</h3></div><span className="pill"><ShieldCheck size={11} className="mr-1"/> Artist share cannot be edited</span></div>
      <div className="mt-4 grid gap-3 md:grid-cols-[1fr_220px]"><label className="label">Apply pricing to photograph<select className="field mt-1" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}><option value="">All Photography Artworks (Global Default)</option>{snapshot.artworks.filter((artwork) => artwork.category === 'Photography').map((artwork) => <option key={artwork.id} value={artwork.id}>{artwork.title} · {artwork.artist_name}</option>)}</select></label><label className="label">Pricing scope<select className="field mt-1" value={targetScope} onChange={(event) => setTargetScope(event.target.value)}><option value="global">Global default · All photos</option><option value="artwork">Selected artwork only</option></select></label></div>
      {(targetScope === 'global' || selectedArtwork) && displayedGrades.length ? <>
        <div className="mt-4 overflow-x-auto rounded-xl border border-[#D9C6A6] bg-white/80"><table className="w-full min-w-[720px] text-left text-xs"><thead className="bg-[#EEE5D9] text-[9px] uppercase tracking-[.15em] text-[#72583D]"><tr><th className="p-3">Edition</th><th className="p-3">Fixed production &amp; framing cost</th><th className="p-3">Artist share · locked</th><th className="p-3">Host profit · editable</th><th className="p-3">Customer retail</th></tr></thead><tbody>{displayedGrades.map((grade, index) => <tr key={grade.grade} className="border-t border-[#EEE5D9]"><td className="p-3 font-semibold">{grades[index]}</td><td className="p-3"><span className="font-semibold">{money(grade.fixed_lab_cost)}</span>{grade.lab_cost_is_estimate && <small className="ml-1 text-[9px] text-muted">estimate</small>}</td><td className="p-3"><span className="inline-flex items-center gap-1 text-[#365B48]"><LockKeyhole size={11}/>{money(grade.artist_payout_locked)}</span></td><td className="p-3"><label className="sr-only" htmlFor={`host-profit-${grade.grade}`}>Host profit for {grades[index]}</label><input id={`host-profit-${grade.grade}`} className="field max-w-36" type="number" min="0" step="1" value={profitValues[index] ?? ''} onChange={(event) => setProfitValues((current) => current.map((value, i) => i === index ? event.target.value : value))}/></td><td className="p-3 font-semibold"><span className="flex flex-wrap items-baseline gap-2">{Number(grade.discount_amount) > 0 && <del className="text-[10px] font-normal text-muted">{money(grade.original_retail_price)}</del>}<span>{money(grade.retail_price)}</span></span></td></tr>)}</tbody></table></div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="text-[10px] leading-5 text-muted">This is the base-grade price at the catalogue reference size. Customer-selected Grade I–IV dimensions are priced proportionally by print area; Grade V remains fixed-size. Delivery is calculated separately at checkout.</p><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveProfit} aria-busy={busy === 'profit'}>{spin('profit')} {busy === 'profit' ? 'Saving…' : 'Save Host Profit'}</button></div>
      </> : <p className="mt-4 rounded-xl border border-dashed border-[#D9C6A6] p-5 text-sm text-muted">{targetScope === 'global' ? 'Global grade defaults are ready before the first photograph is published.' : 'Choose a photography artwork to edit its individual profit overrides.'}</p>}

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
      <div className="mt-4 grid gap-3 md:grid-cols-3"><label className="label">Smaller size · 24 × 36 in retail price<input className="field mt-1" type="number" min="0" step="100" value={grade5.small} onChange={(event) => setGrade5((current) => ({ ...current, small: event.target.value }))}/></label><label className="label">Large size · 36 × 54 in retail price<input className="field mt-1" type="number" min="0" step="100" value={grade5.large} onChange={(event) => setGrade5((current) => ({ ...current, large: event.target.value }))}/></label><label className="label">Private vendor cost<input className="field mt-1" type="number" min="0" step="100" value={grade5.cost} onChange={(event) => setGrade5((current) => ({ ...current, cost: event.target.value }))}/></label></div>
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
