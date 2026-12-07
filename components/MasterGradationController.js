'use client';

import { useCallback, useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const FORMATS = [
  { key: 'only_print', label: 'Only Print' },
  { key: 'print_1_frame', label: 'Print + 1" Frame' },
  { key: 'margin_2_frame', label: '2" Margin + 1" Frame' },
  { key: 'gallery_wrap', label: 'Gallery Wrap' },
];
const HEADERS = ['Substrate','Size','Presentation Format','Vendor Cost GST Inclusive','Display Name','Paper Specs','Framing Specs','Description','Active','Markup Percent','Retail Override'];

function parseCsv(text) {
  const output = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); if (row.some((value) => String(value).trim())) output.push(row);
      row = []; cell = '';
    } else cell += char;
  }
  if (cell.length || row.length) { row.push(cell); if (row.some((value) => String(value).trim())) output.push(row); }
  return output;
}
const normal = (value) => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const sizeKey = (value, substrate) => substrate?.sizes?.find((row) => normal(row.key) === normal(value) || normal(row.label) === normal(value))?.key || '';
const substrateKey = (value, matrix) => matrix.find((entry) => normal(entry.key) === normal(value) || normal(entry.label) === normal(value) || normal(entry.name) === normal(value))?.key || '';
const formatKey = (value) => {
  const key = normal(value);
  if (['only_print','print_only'].includes(key)) return 'only_print';
  if (['print_1_frame','print_plus_1_frame','1_frame'].includes(key)) return 'print_1_frame';
  if (['margin_2_frame','2_margin_1_frame','2_margin_plus_1_frame'].includes(key)) return 'margin_2_frame';
  if (['gallery_wrap','gallery_wrapped'].includes(key)) return 'gallery_wrap';
  return '';
};

export default function MasterGradationController() {
  const [matrix, setMatrix] = useState([]);
  const [profit, setProfit] = useState({ markups: {}, flat_buffer: 0 });
  const [previewGradeOneFee, setPreviewGradeOneFee] = useState(1000);
  const [frames, setFrames] = useState({ standard: [], floating_canvas: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingGrades, setEditingGrades] = useState({});
  const [editingCell, setEditingCell] = useState('');
  const [cellDraft, setCellDraft] = useState({ cost: '', retail: '' });

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await hostFetch('/api/owner/photography-grades', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load the master gradation matrix.');
      setMatrix(data.masterMatrix || []);
      setEditingGrades(Object.fromEntries((data.masterMatrix || []).map((row) => [row.key, row.grade_locked === false])));
      setProfit(data.profitEngine || { markups: {}, flat_buffer: 0 });
      setFrames(data.frameCatalogue || { standard: [], floating_canvas: [] });
    } catch (loadError) { setError(loadError.message || 'Could not load the Host pricing controller.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const downloadBlankCsv = () => {
    const rows = [HEADERS];
    for (const substrate of matrix) for (const size of substrate.sizes || []) for (const format of FORMATS) {
      rows.push([substrate.label, size.label, format.label, '', substrate.name, substrate.specs, substrate.framing_specs || '', substrate.description || '', substrate.active ? 'TRUE' : 'FALSE', profit.markups?.[substrate.key] ?? substrate.markup, '']);
    }
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"','""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'artiste-v36-master-gradation-blank-format.csv'; anchor.click(); URL.revokeObjectURL(url);
  };

  const saveAll = async (payload = {}) => {
    if (busy) return;
    setBusy('save'); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/photography-grades', { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ action:'save_master_matrix', masterMatrix:matrix, profitEngine:profit, frameCatalogue:frames, ...payload }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save the Master Gradation Matrix.');
      setMatrix(data.masterMatrix); setProfit(data.profitEngine); setFrames(data.frameCatalogue); setNotice(data.message || 'Master matrix saved and locked.');
    } catch (saveError) { setError(saveError.message || 'Could not save the matrix.'); }
    finally { setBusy(''); }
  };

  const importCsv = async (file) => {
    if (!file) return;
    setError(''); setNotice(''); setBusy('import');
    try {
      if (!file.name.toLowerCase().endsWith('.csv')) throw new Error('Please upload the Version 36 CSV template.');
      const rows = parseCsv(await file.text());
      if (rows.length < 2) throw new Error('The CSV contains no data rows.');
      const headers = rows[0].map(normal); const col = (...keys) => headers.findIndex((header) => keys.includes(header));
      const c = { substrate:col('substrate','grade','grade_key'), size:col('size','size_group'), format:col('presentation_format','format'), cost:col('vendor_cost_gst_inclusive','vendor_cost','vendor_cost_inclusive_gst'), name:col('display_name','name'), specs:col('paper_specs','substrate_specs','specs'), framing:col('framing_specs','framing'), description:col('description'), active:col('active','enabled'), markup:col('markup_percent','markup','grade_markup'), retail:col('retail_override','retail_price_override') };
      if (Object.values(c).some((index) => index < 0)) throw new Error('The CSV must contain all Version 36 template headers.');
      const next = JSON.parse(JSON.stringify(matrix)); const nextProfit = JSON.parse(JSON.stringify(profit)); let imported = 0;
      for (const row of rows.slice(1)) {
        const key = substrateKey(row[c.substrate], next); if (!key) continue;
        const substrate = next.find((entry) => entry.key === key); const sKey = sizeKey(row[c.size], substrate); const fKey = formatKey(row[c.format]);
        if (!sKey || !fKey) continue;
        const size = substrate.sizes.find((entry) => entry.key === sKey);
        const rawCost = String(row[c.cost] ?? '').replace(/[₹,\s]/g, '');
        size.costs[fKey] = rawCost === '' || rawCost.toLowerCase() === 'null' ? null : Number(rawCost);
        if (!Number.isFinite(size.costs[fKey]) && size.costs[fKey] !== null) throw new Error(`Invalid vendor cost in ${substrate.label} · ${size.label}.`);
        const rawRetail = String(row[c.retail] ?? '').replace(/[₹,\s]/g, '');
        if (rawRetail) { const retail = Number(rawRetail); if (!Number.isFinite(retail) || retail <= 0) throw new Error(`Invalid retail override in ${substrate.label} · ${size.label}.`); size.retail_overrides[fKey] = Math.round(retail); }
        else delete size.retail_overrides[fKey];
        const name = String(row[c.name] || '').trim(); const specs = String(row[c.specs] || '').trim(); const framing = String(row[c.framing] || '').trim(); const description = String(row[c.description] || '').trim();
        if (name) substrate.name = name.slice(0,160); if (specs) substrate.specs = specs.slice(0,1200); if (framing) substrate.framing_specs = framing.slice(0,1200); if (description) substrate.description = description.slice(0,1600);
        if (row[c.active] !== undefined && String(row[c.active]).trim()) substrate.active = !['false','no','0','off'].includes(String(row[c.active]).trim().toLowerCase());
        const markup = Number(row[c.markup]); if (String(row[c.markup] || '').trim() && Number.isFinite(markup) && markup >= 0 && markup <= 300) nextProfit.markups[key] = markup;
        size.locked_cells[fKey] = false; substrate.grade_locked = false; imported += 1;
      }
      if (!imported) throw new Error('No valid substrate / size / format cost cells were imported.');
      setMatrix(next); setProfit(nextProfit); setEditingGrades(Object.fromEntries(next.map((entry) => [entry.key, true]))); setNotice(`${imported} vendor-cost cells imported. Review the matrix and Save & Lock.`);
    } catch (importError) { setError(importError.message || 'Could not read the CSV.'); }
    finally { setBusy(''); }
  };

  const setCell = (substrateKeyValue, sizeKeyValue, format, patch) => setMatrix((current) => current.map((substrate) => substrate.key !== substrateKeyValue ? substrate : ({ ...substrate, sizes:substrate.sizes.map((size) => size.key !== sizeKeyValue ? size : ({ ...size, costs:{ ...size.costs, [format]:patch.cost }, retail_overrides:{ ...size.retail_overrides, ...(patch.retail !== '' ? { [format]:Math.round(Number(patch.retail)) } : {}) }, locked_cells:{ ...size.locked_cells, [format]:true } })) })));
  const setSubstrate = (key, patch) => setMatrix((current) => current.map((row) => row.key === key ? { ...row, ...patch } : row));
  const saveGrade = async (key) => {
    const next = matrix.map((row) => row.key !== key ? row : ({ ...row, grade_locked:true, sizes:row.sizes.map((size) => ({ ...size, locked_cells:Object.fromEntries(Object.keys(size.costs).map((format) => [format, true])) })) }));
    setEditingGrades((current) => ({ ...current, [key]:false }));
    await saveAll({ masterMatrix:next });
  };
  const setFrame = (category, id, patch) => setFrames((current) => ({ ...current, [category]:current[category].map((row) => row.id === id ? { ...row, ...patch } : row) }));

  const editCell = (substrate, size, format) => { setEditingCell(`${substrate.key}|${size.key}|${format.key}`); setCellDraft({ cost:String(size.costs?.[format.key] ?? ''), retail:String(size.retail_overrides?.[format.key] ?? '') }); };
  const saveCell = async (substrate, size, format) => {
    const costText = cellDraft.cost.trim(); const retailText = cellDraft.retail.trim();
    const cost = costText === '' ? null : Number(costText); const retail = retailText === '' ? '' : Number(retailText);
    if (cost !== null && (!Number.isFinite(cost) || cost < 0 || cost > 10000000)) { setError('Enter a valid GST-inclusive vendor cost.'); return; }
    if (retail !== '' && (!Number.isFinite(retail) || retail <= 0 || retail > 100000000)) { setError('Enter a valid optional retail override.'); return; }
    const next = matrix.map((row) => row.key !== substrate.key ? row : ({ ...row, grade_locked:false, sizes:row.sizes.map((entry) => entry.key !== size.key ? entry : ({ ...entry, costs:{ ...entry.costs, [format.key]:cost }, retail_overrides:{ ...entry.retail_overrides, ...(retail === '' ? {} : { [format.key]:Math.round(retail) }) }, locked_cells:{ ...entry.locked_cells, [format.key]:true } })) }));
    if (retail === '') { const row = next.find((entry) => entry.key === substrate.key)?.sizes.find((entry) => entry.key === size.key); delete row.retail_overrides[format.key]; }
    setMatrix(next); setEditingCell(''); await saveAll({ masterMatrix:next });
  };

  const uploadFrame = async (category, frameId, file) => {
    if (!file) return;
    setBusy(`upload-${frameId}`); setError(''); setNotice('');
    try {
      const form = new FormData(); form.append('file', file); form.append('category', category); form.append('frameId', frameId);
      const response = await hostFetch('/api/owner/photography-frame-upload', { method:'POST', body:form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not upload the frame reference image.');
      setFrame(category, frameId, { image_url:data.image_url }); setNotice('Frame reference uploaded. Click Save & Lock to publish the catalogue update.');
    } catch (uploadError) { setError(uploadError.message || 'Frame image upload failed.'); }
    finally { setBusy(''); }
  };

  const frameGroup = (category, title, description) => <section className="mt-5 rounded-2xl border border-[#D5C5AA] bg-white/65 p-4">
    <div><h3 className="font-display text-xl">{title}</h3><p className="mt-1 text-xs leading-5 text-muted">{description}</p></div>
    <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{(frames[category] || []).map((frame) => <article key={frame.id} className="rounded-xl border border-[#E6D9C7] bg-[#F9F4EA] p-3">
      <div className="mb-2 flex items-center justify-between gap-2"><b className="text-xs">{frame.name}</b><label className="flex items-center gap-1 text-[9px]"><input type="checkbox" checked={Boolean(frame.active)} onChange={(event) => setFrame(category, frame.id, { active:event.target.checked })}/> Active</label></div>
      <div className="flex items-center gap-2"><span className="h-7 w-7 rounded border border-black/10" style={{ background:frame.color }}/><input className="field min-w-0" value={frame.color} maxLength={7} onChange={(event) => setFrame(category, frame.id, { color:event.target.value })} aria-label={`${frame.name} fallback colour`}/></div>
      {frame.image_url ? <img src={frame.image_url} alt={frame.name} className="mt-2 h-24 w-full rounded-lg bg-[#E8DDCA] object-contain"/> : <div className="mt-2 flex h-24 items-center justify-center rounded-lg bg-[#E8DDCA] text-[10px] text-muted">Reference image not uploaded</div>}
      <input className="field mt-2" value={frame.name} maxLength={100} onChange={(event) => setFrame(category, frame.id, { name:event.target.value })} aria-label={`${frame.name} finish name`}/>
      <label className="mt-2 block text-[9px] font-semibold uppercase tracking-wider text-muted">Upload / replace reference photo<input type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 block w-full text-[10px]" disabled={Boolean(busy)} onChange={(event) => { uploadFrame(category, frame.id, event.target.files?.[0]); event.target.value=''; }}/></label>
    </article>)}</div>
  </section>;

  if (loading) return <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"><p className="text-sm text-muted">Loading Host Master Gradation Matrix…</p></section>;
  return <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="eyebrow">Photo Stop B2B costing · GST-inclusive vendor rates</p><h2 className="mt-1 font-display text-2xl">Master Gradation Matrix &amp; Frame Gallery</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-muted">Five substrates · seven size groups · four production formats. Vendor costs, photographer fees and Host profit are visible only to the authenticated Host.</p></div><span className="pill">Host-only costing</span></div>
    <div className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-[#D5C5AA] bg-white/70 p-3"><button type="button" className="btn-secondary" onClick={downloadBlankCsv}>Download Blank Format (.CSV)</button><label className="label">Upload Filled CSV<input type="file" accept=".csv,text/csv" className="mt-2 block w-full text-xs" disabled={Boolean(busy)} onChange={(event) => { importCsv(event.target.files?.[0]); event.target.value=''; }}/></label></div>
    {notice && <p role="status" className="mt-3 rounded-xl bg-green-50 p-3 text-xs text-green-800">{notice}</p>}{error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-800">{error}</p>}
    <div className="mt-5 grid gap-3 rounded-2xl border border-[#D5C5AA] bg-white/70 p-4 md:grid-cols-3"><div><p className="eyebrow">Photographer fee scaling</p><h3 className="font-display text-xl">1 : 2 : 3 : 5 artist fee ratio</h3><p className="mt-1 text-[10px] leading-5 text-muted">Grade II Canvas shares Grade II's 2× fee ratio. Grade V remains on its separate Sovereign payout model.</p></div><label className="label">Grade I Photographer Fee · Preview Only (₹)<input className="field mt-1" type="number" min="1000" max="1000000" step="1" value={previewGradeOneFee} onChange={(event) => setPreviewGradeOneFee(Math.max(1000, Math.min(1000000, Number(event.target.value || 1000))))}/><span className="mt-1 block text-[9px] normal-case tracking-normal text-muted">Preview only. Live retail uses the Photographer’s saved Grade I fee; this control never changes artist compensation.</span></label><label className="label">Flat Packaging / COA / Gloves Buffer (₹)<input className="field mt-1" type="number" min="0" max="100000" value={profit.flat_buffer ?? 0} onChange={(event) => setProfit((current) => ({ ...current, flat_buffer:Number(event.target.value || 0) }))}/><span className="mt-1 block text-[9px] normal-case tracking-normal text-muted">Default ₹0. Applied before Host markup.</span></label></div>
    <div className="mt-4 grid gap-4"><p className="eyebrow">Manual Entry · edit each substrate, size and production cell</p>{matrix.map((substrate) => <article key={substrate.key} className="rounded-2xl border border-[#D5C5AA] bg-white/70 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="eyebrow">{substrate.label} · {substrate.ratio}× ratio</p><h3 className="font-display text-xl">{substrate.name}</h3><p className="mt-1 text-xs text-muted">{substrate.specs}</p></div><div className="flex items-center gap-3"><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={substrate.active} onChange={(event) => setSubstrate(substrate.key, { active:event.target.checked })}/> Active</label><button type="button" className="action-btn" disabled={Boolean(busy)} onClick={() => editingGrades[substrate.key] ? saveGrade(substrate.key) : setEditingGrades((current) => ({ ...current, [substrate.key]:true }))}>{editingGrades[substrate.key] ? 'Save & Lock Grade' : 'Edit Grade'}</button></div></div>
      <div className="mt-3 grid gap-3 md:grid-cols-2"><label className="label">Display / substrate name<input className="field mt-1" disabled={!editingGrades[substrate.key]} value={substrate.name} onChange={(event) => setSubstrate(substrate.key, { name:event.target.value })}/></label><label className="label">Paper / substrate specifications<input className="field mt-1" disabled={!editingGrades[substrate.key]} value={substrate.specs} onChange={(event) => setSubstrate(substrate.key, { specs:event.target.value })}/></label><label className="label">Framing specifications<input className="field mt-1" disabled={!editingGrades[substrate.key]} value={substrate.framing_specs || ''} onChange={(event) => setSubstrate(substrate.key, { framing_specs:event.target.value })}/></label><label className="label">Description<input className="field mt-1" disabled={!editingGrades[substrate.key]} value={substrate.description || ''} onChange={(event) => setSubstrate(substrate.key, { description:event.target.value })}/></label><label className="label">Host markup (%)<input className="field mt-1" disabled={!editingGrades[substrate.key]} type="number" min="0" max="300" value={profit.markups?.[substrate.key] ?? substrate.markup} onChange={(event) => setProfit((current) => ({ ...current, markups:{ ...current.markups, [substrate.key]:Number(event.target.value || 0) } }))}/></label></div>
      <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[980px] text-left text-xs"><thead><tr className="border-b border-[#D5C5AA] text-[9px] uppercase tracking-wider text-muted"><th className="p-2">Size</th>{FORMATS.map((format) => <th key={format.key} className="p-2">{format.label}<br/><span className="normal-case font-normal">Vendor cost · GST incl.</span></th>)}</tr></thead><tbody>{substrate.sizes.map((size) => <tr key={size.key} className="border-b border-[#EEE5D9] align-top"><th className="p-2 font-semibold">{size.label}</th>{FORMATS.map((format) => {
        const cellId = `${substrate.key}|${size.key}|${format.key}`; const unavailable = size.costs?.[format.key] === null || size.costs?.[format.key] === undefined; const editing = editingCell === cellId; const vendorCost = size.costs?.[format.key]; const markup = Number(profit.markups?.[substrate.key] ?? substrate.markup); const fee = Number(previewGradeOneFee || 1000) * Number(substrate.ratio || 1); const buffer = Number(profit.flat_buffer || 0); const retailOverride = size.retail_overrides?.[format.key]; const workingCost = editing ? (cellDraft.cost.trim() === '' ? null : Number(cellDraft.cost)) : vendorCost; const workingRetail = editing ? cellDraft.retail : (retailOverride ?? ''); const formula = workingCost === null || !Number.isFinite(Number(workingCost)) ? null : Math.round((Number(workingCost) + fee + buffer) * (1 + markup / 100)); const baseSP = String(workingRetail || '').trim() ? Math.round(Number(workingRetail)) : formula; const netProfit = baseSP === null ? null : baseSP - Number(workingCost) - fee - buffer;
        return <td key={format.key} className="p-2"><div className="min-w-[155px]">{unavailable && !editing ? <p className="rounded bg-[#F1EAE0] p-2 text-[9px] text-muted">Not offered · add a vendor cost to enable</p> : <><input className="field" type="number" min="0" disabled={!editing || !editingGrades[substrate.key]} value={editing ? cellDraft.cost : vendorCost ?? ''} onChange={(event) => setCellDraft((current) => ({ ...current, cost:event.target.value }))}/><label className="mt-1 block text-[8px] uppercase tracking-wide text-muted">Optional retail override</label><input className="field mt-1" type="number" min="1" disabled={!editing || !editingGrades[substrate.key]} placeholder="Auto formula" value={workingRetail} onChange={(event) => setCellDraft((current) => ({ ...current, retail:event.target.value }))}/>{baseSP !== null && <><p className="mt-1 text-[9px] text-muted">Base_SP preview: {money(baseSP)}</p><p className={`mt-1 text-[9px] font-semibold ${netProfit < 0 ? 'text-red-700' : 'text-[#2F4239]'}`}>Net Host Profit: {money(netProfit)}{netProfit < 0 ? ' · Below cost floor' : ''}</p></>}</>}<button type="button" className="mt-1 text-[9px] font-bold uppercase tracking-wider text-[#8B6847]" disabled={!editingGrades[substrate.key]} onClick={() => editing ? saveCell(substrate, size, format) : editCell(substrate, size, format)}>{editing ? 'Save & Lock Cell' : (unavailable ? 'Add Cost' : 'Edit Cell')}</button></div></td>;
      })}</tr>)}</tbody></table></div>
    </article>)}</div>
    {frameGroup('standard','All-Grades Standard Framing Catalogue','These 10 standard finishes are offered for Print + 1" Frame and 2" Margin + 1" Frame across all five paper and canvas substrates.')}
    {frameGroup('floating_canvas','Grade II Canvas Exclusive Floating Frame Catalogue','These floating finishes appear only when Grade II Canvas and Floating Frame are selected. They are never shown for paper substrates.')}
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3"><p className="max-w-2xl text-[10px] leading-5 text-muted">Base_SP = ROUND((Vendor Cost + Grade I Fee × Substrate Ratio + Flat Buffer) × (1 + Grade Markup)). Vendor rates are GST-inclusive; GST is not added again. Live Shiprocket shipping is excluded. Blind white-label delivery includes the centre gold-sealed Artiste™ COA and white cotton handling gloves.</p><button type="button" className="btn-primary" onClick={() => { const locked = matrix.map((row) => ({ ...row, grade_locked:true, sizes:row.sizes.map((size) => ({ ...size, locked_cells:Object.fromEntries(Object.keys(size.costs).map((key) => [key,true])) })) })); setMatrix(locked); setEditingGrades({}); saveAll({ masterMatrix:locked }); }} disabled={Boolean(busy)}>{busy === 'save' ? 'Saving…' : 'Save & Lock Master Matrix'}</button></div>
  </section>;
}
