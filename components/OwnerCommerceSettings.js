"use client";
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgePercent, Crown, LockKeyhole, Save, ShieldCheck, Sparkles } from 'lucide-react';

const grades = ['Grade I', 'Grade II', 'Grade III', 'Grade IV', 'Grade V'];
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
  const [snapshot, setSnapshot] = useState({ global: {}, artworks: [] });
  const [selectedId, setSelectedId] = useState('');
  const [targetScope, setTargetScope] = useState('artwork');
  const [profitValues, setProfitValues] = useState(['', '', '', '', '']);
  const [discount, setDiscount] = useState({ enabled: false, percent: '0', starts: '', ends: '' });
  const [release, setRelease] = useState({ mode: 'all', note: '' });
  const [occasion, setOccasion] = useState({ enabled: false, message: '', starts: '', ends: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const response = await fetch('/api/owner/commerce-settings', { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not load private pricing settings.');
    setSnapshot({ global: data.global || {}, artworks: data.artworks || [] });
    setSelectedId((current) => current || data.artworks?.[0]?.id || '');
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

  const selectedArtwork = useMemo(() => snapshot.artworks.find((item) => String(item.id) === String(selectedId)) || null, [snapshot.artworks, selectedId]);

  const displayedGrades = targetScope === 'global'
    ? (selectedArtwork?.global_grades || selectedArtwork?.grades || [])
    : (selectedArtwork?.grades || []);

  useEffect(() => {
    if (!selectedArtwork) return;
    const source = targetScope === 'global'
      ? (selectedArtwork.global_grades || selectedArtwork.grades || [])
      : (selectedArtwork.grades || []);
    setProfitValues(source.map((grade, index) => {
      const key = `host_profit_grade_${index + 1}`;
      const stored = targetScope === 'global' ? snapshot.global[key] : selectedArtwork.settings?.[key];
      return String(stored ?? grade.host_profit ?? '');
    }));
    const artSettings = selectedArtwork.settings || {};
    const useArtDiscount = targetScope === 'artwork' && artSettings.discount_enabled !== null && artSettings.discount_enabled !== undefined;
    const sourceSettings = targetScope === 'artwork' && useArtDiscount ? artSettings : snapshot.global;
    setDiscount({
      enabled: Boolean(sourceSettings.discount_enabled),
      percent: String(sourceSettings.discount_percent ?? 0),
      starts: dateInput(sourceSettings.discount_starts_at),
      ends: dateInput(sourceSettings.discount_ends_at),
    });
    setRelease({ mode: artSettings.edition_release_mode || 'all', note: artSettings.edition_release_note || '' });
  }, [selectedArtwork, targetScope, snapshot.global]);

  async function save(payload, key, successMessage) {
    if (busy) return;
    setBusy(key); setError(''); setNotice('');
    try {
      const response = await fetch('/api/owner/commerce-settings', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save these settings.');
      setNotice(data.message || successMessage);
      await load();
    } catch (saveError) { setError(saveError.message || 'Could not save these settings.'); }
    finally { setBusy(''); }
  }

  function saveProfit() {
    if (!selectedArtwork) return;
    const payload = { scope: targetScope, painting_id: selectedArtwork.id };
    profitValues.forEach((value, index) => { payload[`host_profit_grade_${index + 1}`] = value === '' ? null : Number(value); });
    save(payload, 'profit', 'Host profit settings saved.');
  }

  function saveDiscount() {
    if (targetScope === 'artwork' && !selectedArtwork) return;
    save({
      scope: targetScope,
      ...(selectedArtwork ? { painting_id: selectedArtwork.id } : {}),
      discount_enabled: discount.enabled,
      discount_percent: Number(discount.percent || 0),
      discount_starts_at: dateIso(discount.starts),
      discount_ends_at: dateIso(discount.ends),
    }, 'discount', 'Collector Privilege Discount settings saved.');
  }

  function saveRelease() {
    if (!selectedArtwork) return;
    save({ scope: 'artwork', painting_id: selectedArtwork.id, edition_release_mode: release.mode, edition_release_note: release.note }, 'release', 'Edition release controls saved.');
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

  return <section className="grid gap-6">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="eyebrow">Private host controls</p><h2 className="mt-1 font-display text-3xl">Pricing &amp; Collector Privileges</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-muted">Production costs and profit controls are served only by the authenticated Host API. Artist payouts remain locked at their guaranteed amounts.</p></div><span className="pill"><LockKeyhole size={11} className="mr-1"/> Host authenticated</span></div>
    {loading && <p className="rounded-xl border border-[#D9C6A6] bg-white/70 p-4 text-xs text-muted">Loading private host settings…</p>}
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="eyebrow">Fixed cost · locked payout · editable host profit</p><h3 className="mt-1 font-display text-2xl">Pricing &amp; Host Profit Engine</h3></div><span className="pill"><ShieldCheck size={11} className="mr-1"/> Artist share cannot be edited</span></div>
      <div className="mt-4 grid gap-3 md:grid-cols-[1fr_220px]"><label className="label">Photography artwork<select className="field mt-1" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}><option value="">Choose a photography artwork</option>{snapshot.artworks.map((artwork) => <option key={artwork.id} value={artwork.id}>{artwork.title} · {artwork.artist_name}</option>)}</select></label><label className="label">Profit setting applies to<select className="field mt-1" value={targetScope} onChange={(event) => setTargetScope(event.target.value)}><option value="global">Global default · All photos</option><option value="artwork">Selected artwork only</option></select></label></div>
      {selectedArtwork ? <>
        <div className="mt-4 overflow-x-auto rounded-xl border border-[#D9C6A6] bg-white/80"><table className="w-full min-w-[720px] text-left text-xs"><thead className="bg-[#EEE5D9] text-[9px] uppercase tracking-[.15em] text-[#72583D]"><tr><th className="p-3">Edition</th><th className="p-3">Fixed production &amp; framing cost</th><th className="p-3">Artist share · locked</th><th className="p-3">Host profit · editable</th><th className="p-3">Customer retail</th></tr></thead><tbody>{displayedGrades.map((grade, index) => <tr key={grade.grade} className="border-t border-[#EEE5D9]"><td className="p-3 font-semibold">{grades[index]}</td><td className="p-3"><span className="font-semibold">{money(grade.fixed_lab_cost)}</span>{grade.lab_cost_is_estimate && <small className="ml-1 text-[9px] text-muted">estimate</small>}</td><td className="p-3"><span className="inline-flex items-center gap-1 text-[#365B48]"><LockKeyhole size={11}/>{money(grade.artist_payout_locked)}</span></td><td className="p-3"><label className="sr-only" htmlFor={`host-profit-${grade.grade}`}>Host profit for {grades[index]}</label><input id={`host-profit-${grade.grade}`} className="field max-w-36" type="number" min="0" step="1" value={profitValues[index] ?? ''} onChange={(event) => setProfitValues((current) => current.map((value, i) => i === index ? event.target.value : value))}/></td><td className="p-3 font-semibold"><span className="flex flex-wrap items-baseline gap-2">{Number(grade.discount_amount) > 0 && <del className="text-[10px] font-normal text-muted">{money(grade.original_retail_price)}</del>}<span>{money(grade.retail_price)}</span></span></td></tr>)}</tbody></table></div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="text-[10px] leading-5 text-muted">The retail total shown is calculated by the server and refreshed after saving. Shiprocket shipping remains separate at checkout.</p><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveProfit} aria-busy={busy === 'profit'}>{spin('profit')} {busy === 'profit' ? 'Saving…' : 'Save Host Profit'}</button></div>
      </> : <p className="mt-4 rounded-xl border border-dashed border-[#D9C6A6] p-5 text-sm text-muted">No photography artworks are available for this pricing panel yet.</p>}
    </section>

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#FAF7F0] p-2 text-[#B88746]"><BadgePercent size={18}/></span><div><p className="eyebrow">Timed collector pricing</p><h3 className="font-display text-2xl">Collector Privilege Discount</h3></div></div>
      <div className="mt-4 grid gap-3 md:grid-cols-2"><label className="label">Discount setting<select className="field mt-1" value={targetScope} onChange={(event) => setTargetScope(event.target.value)}><option value="global">Global · All Photography</option><option value="artwork">Selected artwork only</option></select></label><label className="label">Discount Percentage (%)<input className="field mt-1" type="number" min="0" max="90" step="0.5" value={discount.percent} onChange={(event) => setDiscount((current) => ({ ...current, percent: event.target.value }))}/></label><label className="label">Start date &amp; time<input className="field mt-1" type="datetime-local" value={discount.starts} onChange={(event) => setDiscount((current) => ({ ...current, starts: event.target.value }))}/></label><label className="label">End date &amp; time<input className="field mt-1" type="datetime-local" value={discount.ends} onChange={(event) => setDiscount((current) => ({ ...current, ends: event.target.value }))}/></label></div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><label className="inline-flex items-center gap-3 text-xs font-semibold"><input type="checkbox" checked={discount.enabled} onChange={(event) => setDiscount((current) => ({ ...current, enabled: event.target.checked }))} className="h-4 w-4 accent-[#B88746]"/> Collector Privilege Discount ON</label><button type="button" className="btn-primary" disabled={Boolean(busy) || (targetScope === 'artwork' && !selectedArtwork)} onClick={saveDiscount} aria-busy={busy === 'discount'}>{spin('discount')} {busy === 'discount' ? 'Saving…' : 'Save Discount'}</button></div>
      <p className="mt-3 text-[10px] leading-5 text-muted">Discount value is deducted only from Host Profit; the Photographer’s guaranteed payout and fixed production cost remain unchanged. A date outside the active window displays no badge and charges the regular price.</p>
    </section>

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#FAF7F0] p-2 text-[#B88746]"><Crown size={18}/></span><div><p className="eyebrow">Curatorial access</p><h3 className="font-display text-2xl">Edition Grade Release Lock</h3></div></div>
      {selectedArtwork ? <><label className="label mt-4">Public release selector<select className="field mt-1" value={release.mode} onChange={(event) => setRelease((current) => ({ ...current, mode: event.target.value }))}><option value="all">All Grades (Grades I–V Open)</option><option value="grade_4_5">Limited Collector Release — Grades IV &amp; V Only</option><option value="grade_5">Sovereign Flagship Release — Grade V Only</option></select></label>{release.mode !== 'all' && <label className="label mt-3">Curatorial Release Note / Reason<textarea className="field mt-1 min-h-24" maxLength={500} value={release.note} onChange={(event) => setRelease((current) => ({ ...current, note: event.target.value }))} placeholder="Limited Collector Edition — Released exclusively in Grade IV & Grade V museum formats"/></label>}<div className="mt-4 flex justify-end"><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveRelease} aria-busy={busy === 'release'}>{spin('release')} {busy === 'release' ? 'Saving…' : 'Save Release Lock'}</button></div></> : <p className="mt-3 text-xs text-muted">Choose a photography artwork above to manage its public edition grades.</p>}
    </section>

    <section className="rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 md:p-6">
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#FAF7F0] p-2 text-[#B88746]"><Sparkles size={18}/></span><div><p className="eyebrow">Invisible unless active</p><h3 className="font-display text-2xl">Occasion Privilege Banner</h3></div></div>
      <label className="label mt-4">Occasion / Sale Message<input className="field mt-1" maxLength={220} value={occasion.message} onChange={(event) => setOccasion((current) => ({ ...current, message: event.target.value }))} placeholder="Good Friday Collector Privilege — 15% Off Select Editions"/></label>
      <div className="mt-3 grid gap-3 md:grid-cols-2"><label className="label">Start date &amp; time (optional)<input className="field mt-1" type="datetime-local" value={occasion.starts} onChange={(event) => setOccasion((current) => ({ ...current, starts: event.target.value }))}/></label><label className="label">End date &amp; time (optional)<input className="field mt-1" type="datetime-local" value={occasion.ends} onChange={(event) => setOccasion((current) => ({ ...current, ends: event.target.value }))}/></label></div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><label className="inline-flex items-center gap-3 text-xs font-semibold"><input type="checkbox" checked={occasion.enabled} onChange={(event) => setOccasion((current) => ({ ...current, enabled: event.target.checked }))} className="h-4 w-4 accent-[#B88746]"/> Occasion Privilege Banner ON</label><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveOccasion} aria-busy={busy === 'occasion'}>{spin('occasion')} {busy === 'occasion' ? 'Saving…' : 'Save Occasion Banner'}</button></div>
      <p className="mt-3 text-[10px] leading-5 text-muted">When OFF, outside its time window, or without a message, no public banner element is rendered.</p>
    </section>
  </section>;
}
