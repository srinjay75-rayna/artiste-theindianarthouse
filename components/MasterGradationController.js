'use client';

import { useCallback, useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';
import { calculateMasterGradationPrice } from '@/lib/photography-master-gradation';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const localMonthKey = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; };
const FORMATS = [
  { key: 'only_print', label: 'Only Print' },
  { key: 'print_1_frame', label: 'Print + 1" Frame' },
  { key: 'margin_2_frame', label: '2" Margin + 1" Frame' },
  { key: 'gallery_wrap', label: 'Gallery Wrap' },
  { key: 'gallery_wrap_floating_frame', label: 'Gallery Wrap + Floating Frame', canvasOnly: true },
];
const formatsForSubstrate = (substrate) => substrate?.key === 'grade_2_canvas' ? FORMATS : FORMATS.filter((format) => !['gallery_wrap', 'gallery_wrap_floating_frame'].includes(format.key));
const CSV_HEADERS = ['Substrate', 'Size', 'Presentation Format', 'Vendor Cost'];

function parseCsv(text) {
  const output = []; let row = []; let cell = ''; let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell); if (row.some((value) => String(value).trim())) output.push(row);
      row = []; cell = '';
    } else cell += char;
  }
  if (cell.length || row.length) { row.push(cell); if (row.some((value) => String(value).trim())) output.push(row); }
  return output;
}
const normal = (value) => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function LockedHeader({ title, subtitle, locked, onEdit }) {
  return <div className="flex flex-wrap items-center justify-between gap-3">
    <div><h3 className="font-display text-xl text-[#24332C]">{title}</h3>{subtitle && <p className="mt-1 text-[10px] leading-5 text-muted">{subtitle}</p>}</div>
    <div className="flex items-center gap-2"><span className="rounded-full bg-[#24332C] px-2.5 py-1 text-[8px] font-bold tracking-[.14em] text-[#FAF5EB]">{locked ? 'LOCKED' : 'EDITING'}</span><button type="button" className="action-btn" onClick={onEdit}>{locked ? 'EDIT' : 'CLOSE'}</button></div>
  </div>;
}

export default function MasterGradationController() {
  const [matrix, setMatrix] = useState([]);
  const [frames, setFrames] = useState({ standard: [], floating_canvas: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingGrades, setEditingGrades] = useState({});
  const [editingEarnings, setEditingEarnings] = useState({});
  const [earningDrafts, setEarningDrafts] = useState({});
  const [expenseMonth, setExpenseMonth] = useState(localMonthKey);
  const [expense, setExpense] = useState({ white_gloves_expense: 0, gold_foil_certificates_expense: 0, total_expense: 0 });
  const [expenseDraft, setExpenseDraft] = useState({ gloves: '0', certificates: '0' });
  const [editingExpense, setEditingExpense] = useState(false);
  const [editingCategories, setEditingCategories] = useState({ standard: false, floating_canvas: false });
  const [editingFrames, setEditingFrames] = useState({});
  const [frameDrafts, setFrameDrafts] = useState({});

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await hostFetch('/api/owner/photography-grades', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load the master gradation matrix.');
      setMatrix(data.masterMatrix || []);
      setFrames(data.frameCatalogue || { standard: [], floating_canvas: [] });
    } catch (loadError) { setError(loadError.message || 'Could not load the Host pricing controller.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const post = async (payload, busyKey, successFallback) => {
    if (busy && busy !== busyKey) return false;
    setBusy(busyKey); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/photography-grades', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'The Host setting could not be saved.');
      if (data.masterMatrix) setMatrix(data.masterMatrix);
      if (data.frameCatalogue) setFrames(data.frameCatalogue);
      setNotice(data.message || successFallback || 'Saved and locked.');
      return true;
    } catch (saveError) { setError(saveError.message || 'The Host setting could not be saved.'); return false; }
    finally { setBusy(''); }
  };

  const downloadBlankCsv = () => {
    const rows = [CSV_HEADERS];
    for (const substrate of matrix) for (const size of substrate.sizes || []) for (const format of formatsForSubstrate(substrate)) rows.push([substrate.label, size.label, format.label, '']);
    const csv = rows.map((line) => line.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'artiste-photostop-vendor-cost-matrix.csv'; anchor.click(); URL.revokeObjectURL(url);
  };

  const importCsv = async (file) => {
    if (!file) return;
    setError(''); setNotice(''); setBusy('import');
    try {
      if (!file.name.toLowerCase().endsWith('.csv')) throw new Error('Please upload the blank CSV format supplied by this controller.');
      const rows = parseCsv(await file.text());
      if (rows.length < 2) throw new Error('The CSV contains no vendor-cost rows.');
      const headers = rows[0].map(normal);
      const namedCostColumn = headers.indexOf('vendor_cost');
      const legacyCostColumn = headers.findIndex((header, index) => index >= 3 && header.startsWith('vendor_cost_'));
      const columns = { grade: headers.indexOf('substrate'), size: headers.indexOf('size'), format: headers.indexOf('presentation_format'), cost: namedCostColumn >= 0 ? namedCostColumn : legacyCostColumn };
      if (Object.values(columns).some((index) => index < 0)) throw new Error(`CSV headers must be: ${CSV_HEADERS.join(', ')}. Previously downloaded Artiste CSVs remain accepted.`);
      const next = JSON.parse(JSON.stringify(matrix));
      const seen = new Set(); let imported = 0;
      for (const row of rows.slice(1)) {
        const gradeText = normal(row[columns.grade]);
        const substrate = next.find((item) => [normal(item.key), normal(item.label), normal(item.name)].includes(gradeText));
        if (!substrate) throw new Error(`Unknown substrate: ${row[columns.grade] || '(blank)'}.`);
        const sizeText = normal(row[columns.size]);
        const size = (substrate.sizes || []).find((item) => normal(item.key) === sizeText || normal(item.label) === sizeText);
        if (!size) throw new Error(`Unknown size “${row[columns.size]}” for ${substrate.label}.`);
        const formatText = normal(row[columns.format]);
        const canonicalFormatText = ['gallery_wrap_floating_frame', 'gallery_wrap_floating_frame_presentation', 'gallery_wrap_plus_floating_frame', 'floating_frame_presentation'].includes(formatText)
          ? 'gallery_wrap_floating_frame'
          // The legacy four-column CSV called its fourth Gallery Wrap column "Floating Frame".
          // Preserve that saved supplier cost as Gallery Wrap; only the explicit new
          // Gallery Wrap + Floating Frame key/label belongs in the fifth canvas column.
          : formatText === 'floating_frame' ? 'gallery_wrap' : formatText;
        const format = formatsForSubstrate(substrate).find((item) => normal(item.key) === canonicalFormatText || normal(item.label) === canonicalFormatText);
        if (!format) throw new Error(`Unknown presentation format “${row[columns.format]}”.`);
        const unique = `${substrate.key}|${size.key}|${format.key}`;
        if (seen.has(unique)) throw new Error(`Duplicate CSV row: ${substrate.label} · ${size.label} · ${format.label}.`);
        seen.add(unique);
        const rawCost = String(row[columns.cost] ?? '').replace(/[₹,\s]/g, '');
        const cost = rawCost === '' || rawCost.toLowerCase() === 'null' || rawCost === '—' ? null : Number(rawCost);
        if (cost !== null && (!Number.isFinite(cost) || cost < 0 || cost > 10000000)) throw new Error(`Invalid Photo Stop vendor cost for ${substrate.label} · ${size.label} · ${format.label}.`);
        size.costs[format.key] = cost;
        imported += 1;
      }
      const expected = matrix.reduce((count, substrate) => count + (substrate.sizes || []).length * formatsForSubstrate(substrate).length, 0);
      const legacyExpected = matrix.reduce((count, substrate) => count + (substrate.sizes || []).length * 4, 0);
      if (seen.size !== expected && seen.size !== legacyExpected) throw new Error(`The complete matrix requires ${expected} rows (or ${legacyExpected} rows for an older four-format canvas CSV). ${seen.size} valid rows were found.`);
      await post({ action: 'save_vendor_costs', masterMatrix: next }, 'import', 'Photo Stop vendor costs saved.');
      // The POST response already supplies the committed, server-sanitised matrix.
    } catch (importError) { setError(importError.message || 'Could not import the vendor-cost CSV.'); }
    finally { setBusy(''); }
  };

  const saveGrade = async (substrate) => {
    const saved = await post({ action: 'save_grade', key: substrate.key, active: substrate.active !== false }, `grade-${substrate.key}`);
    if (saved) setEditingGrades((current) => ({ ...current, [substrate.key]: false }));
  };

  const earningCellId = (substrateKey, sizeKey, formatKey) => `${substrateKey}|${sizeKey}|${formatKey}`;

  const saveHostEarning = async (substrate, size, format, cellId) => {
    const raw = earningDrafts[cellId];
    const amount = Number(raw);
    if (raw === undefined || raw === '' || !Number.isFinite(amount) || amount < 0 || amount > 10000000) {
      setError('Enter a valid non-negative Host earning amount for this portfolio variant.');
      return;
    }
    const saved = await post({
      action: 'save_host_earning',
      substrateKey: substrate.key,
      sizeKey: size.key,
      formatKey: format.key,
      hostEarning: amount,
    }, `host-earning-${cellId}`);
    if (saved) {
      setEditingEarnings((current) => ({ ...current, [cellId]: false }));
      setEarningDrafts((current) => { const next = { ...current }; delete next[cellId]; return next; });
    }
  };

  const loadExpenseMonth = async (month) => {
    try {
      const response = await hostFetch(`/api/owner/monthly-operating-expenses?month=${encodeURIComponent(month)}`, { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load monthly gloves and certificates expenses.');
      const row = data.expense || {};
      setExpense({ white_gloves_expense: Number(row.white_gloves_expense || 0), gold_foil_certificates_expense: Number(row.gold_foil_certificates_expense || 0), total_expense: Number(row.total_expense || 0) });
      setExpenseDraft({ gloves: String(row.white_gloves_expense || 0), certificates: String(row.gold_foil_certificates_expense || 0) });
      setEditingExpense(false);
    } catch (loadError) { setError(loadError.message || 'Could not load monthly expenses.'); }
  };
  useEffect(() => { loadExpenseMonth(expenseMonth); }, [expenseMonth]);

  const saveMonthlyExpense = async () => {
    const gloves = Number(expenseDraft.gloves);
    const certificates = Number(expenseDraft.certificates);
    if (!Number.isFinite(gloves) || gloves < 0 || !Number.isFinite(certificates) || certificates < 0) { setError('Enter valid non-negative monthly expense amounts.'); return; }
    setBusy('monthly-expense'); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/monthly-operating-expenses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ month: expenseMonth, whiteGlovesExpense: gloves, goldFoilCertificatesExpense: certificates }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save monthly operating expenses.');
      const row = data.expense || {};
      setExpense({ white_gloves_expense: Number(row.white_gloves_expense || 0), gold_foil_certificates_expense: Number(row.gold_foil_certificates_expense || 0), total_expense: Number(row.total_expense || 0) });
      setExpenseDraft({ gloves: String(row.white_gloves_expense || 0), certificates: String(row.gold_foil_certificates_expense || 0) });
      setEditingExpense(false);
      setNotice(data.message || 'Monthly expenses saved and locked.');
      window.dispatchEvent(new Event('artiste:accounting-refresh'));
    } catch (saveError) { setError(saveError.message || 'Could not save monthly operating expenses.'); }
    finally { setBusy(''); }
  };

  const uploadFrame = async (category, frameId, file) => {
    if (!file) return;
    setError(''); setNotice(''); setBusy(`upload-${frameId}`);
    try {
      const form = new FormData(); form.append('file', file); form.append('category', category); form.append('frameId', frameId);
      const response = await hostFetch('/api/owner/photography-frame-upload', { method: 'POST', body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not upload this frame reference photo.');
      setFrameDrafts((current) => ({ ...current, [frameId]: { ...(current[frameId] || {}), image_url: data.image_url } }));
      setNotice('Reference photo uploaded. Click Save & Lock on this frame to publish it.');
    } catch (uploadError) { setError(uploadError.message || 'Could not upload this frame reference photo.'); }
    finally { setBusy(''); }
  };

  const saveFrame = async (category, frame) => {
    const draft = frameDrafts[frame.id] || {};
    const nextFrame = { id: frame.id, name: String(draft.name ?? frame.name).trim(), image_url: String(draft.image_url ?? frame.image_url ?? ''), active: draft.active ?? frame.active !== false };
    const saved = await post({ action: 'save_frame', category, frame: nextFrame }, `frame-${frame.id}`);
    if (saved) {
      setFrames((current) => ({ ...current, [category]: current[category].map((row) => row.id === frame.id ? { ...row, ...nextFrame, color: '', is_new: false } : row) }));
      setEditingFrames((current) => ({ ...current, [frame.id]: false }));
      setFrameDrafts((current) => { const next = { ...current }; delete next[frame.id]; return next; });
    }
  };

  const copyFrameToFloatingCanvas = async (frame) => {
    if (!frame?.image_url || frame.active === false) return;
    const current = frames.floating_canvas || [];
    if (current.some((entry) => entry.image_url === frame.image_url)) {
      setError('This image is already present in the Grade II Canvas Floating-Frame Catalogue.');
      return;
    }
    if (current.length >= 30) {
      setError('The floating-frame catalogue has reached its 30-option limit.');
      return;
    }
    const id = `canvas-float-copy-${window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`;
    const copiedFrame = {
      id,
      name: `${String(frame.name || 'Canvas Floating Finish').trim().slice(0, 76)} · Canvas`,
      image_url: frame.image_url,
      active: true,
    };
    setBusy(`copy-${id}`); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/photography-grades', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_frame', category: 'floating_canvas', frame: copiedFrame }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not copy this image into the floating-frame catalogue.');
      setFrames(data.frameCatalogue || { ...frames, floating_canvas: [...current, { ...copiedFrame, category: 'floating_canvas' }] });
      setNotice('Existing uploaded image copied to the Grade II Canvas Floating-Frame Catalogue and saved.');
    } catch (copyError) {
      setError(copyError.message || 'Could not copy this image into the floating-frame catalogue.');
    } finally {
      setBusy('');
    }
  };

  const saveFrameCategory = async (category) => {
    const categoryFrames = (frames[category] || []).map((frame) => ({
      id: frame.id,
      name: String(frameDrafts[frame.id]?.name ?? frame.name).trim(),
      image_url: String(frameDrafts[frame.id]?.image_url ?? frame.image_url ?? ''),
      active: frameDrafts[frame.id]?.active ?? frame.active !== false,
    }));
    if (categoryFrames.some((frame) => !frame.name)) { setError('Every frame needs a title before the catalogue can be saved.'); return; }
    if (Object.keys(editingFrames).some((id) => editingFrames[id] && categoryFrames.some((frame) => frame.id === id))) { setError('Save each open frame card before locking this catalogue.'); return; }
    const saved = await post({ action: 'save_frame_catalogue', category, frames: categoryFrames }, `frames-${category}`);
    if (saved) { setEditingCategories((current) => ({ ...current, [category]: false })); setFrameDrafts({}); setEditingFrames({}); }
  };

  const addFrameOption = (category) => {
    const current = frames[category] || [];
    if (current.length >= 30) { setError('This frame catalogue has reached its 30-option limit.'); return; }
    const nextIndex = current.length + 1;
    const id = `${category}-${window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`}`;
    const name = category === 'standard' ? `Frame Finish ${String(nextIndex).padStart(2, '0')}` : `Canvas Floating Finish ${String(nextIndex).padStart(2, '0')}`;
    const frame = { id, name, image_url: '', active: true, category, is_new: true };
    setFrames((value) => ({ ...value, [category]: [...(value[category] || []), frame] }));
    setEditingCategories({ standard: category === 'standard', floating_canvas: category === 'floating_canvas' });
    setEditingGrades({}); setEditingExpense(false); setEditingFrames({ [id]: true });
    setFrameDrafts({ [id]: { name, image_url: '', active: true } });
    setError(''); setNotice('New frame slot added. Upload its real corner reference photo, then Save & Lock.');
  };

  const categoryCard = (category, title, subtitle) => {
    const isEditing = Boolean(editingCategories[category]);
    const list = frames[category] || [];
    return <section key={category} className="mt-4 rounded-2xl border border-[#CFC0A8] bg-[#FAF5EB] p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1"><LockedHeader title={title} subtitle={subtitle} locked={!isEditing} onEdit={() => {
          const nextOpen = !editingCategories[category];
          setEditingCategories(nextOpen ? { standard: category === 'standard', floating_canvas: category === 'floating_canvas' } : { standard: false, floating_canvas: false });
          setEditingGrades({}); setEditingExpense(false); setEditingFrames({}); setFrameDrafts({});
        }}/></div>
        <button type="button" className="btn-secondary shrink-0 !px-3 !py-2 text-[9px]" onClick={() => addFrameOption(category)}>+ ADD FRAME OPTION</button>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((frame, index) => {
          const rowEditing = Boolean(editingFrames[frame.id]);
          const draft = frameDrafts[frame.id] || {};
          const name = draft.name ?? frame.name;
          const imageUrl = draft.image_url ?? frame.image_url;
          const active = draft.active ?? frame.active !== false;
          return <article key={frame.id} className="rounded-xl border border-[#D8C7AA] bg-white/75 p-3">
            {imageUrl ? <img src={imageUrl} alt={`${name} corner reference`} className="h-28 w-full rounded-lg bg-[#EEE5D8] object-cover"/> : <div className="flex h-28 items-center justify-center rounded-lg bg-[#EEE5D8] text-[10px] text-muted">Real frame corner photograph required</div>}
            <p className="mt-2 text-[9px] font-bold uppercase tracking-wider text-[#8A672E]">{category === 'standard' ? `Standard Finish ${String(index + 1).padStart(2, '0')}` : `Canvas Floating Finish ${String(index + 1).padStart(2, '0')}`}</p>
            {!rowEditing ? <div className="mt-1 flex items-center justify-between gap-2"><span className="text-sm font-semibold text-[#24332C]">{frame.name}</span><span className={`pill ${frame.active ? '' : 'opacity-60'}`}>{frame.active ? 'Active' : 'Inactive'} · LOCKED</span></div> : <>
              <label className="label mt-2">FRAME TITLE<input className="field mt-1" value={name} maxLength={100} onChange={(event) => setFrameDrafts((current) => ({ ...current, [frame.id]: { ...current[frame.id], name: event.target.value } }))}/></label>
              <label className="mt-2 flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={Boolean(active)} onChange={(event) => setFrameDrafts((current) => ({ ...current, [frame.id]: { ...current[frame.id], active: event.target.checked } }))}/> Active</label>
              <label className="label mt-2">REAL FRAME CORNER REFERENCE PHOTO<input type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 block w-full text-[10px]" disabled={busy === `upload-${frame.id}`} onChange={(event) => { uploadFrame(category, frame.id, event.target.files?.[0]); event.target.value = ''; }}/></label>
            </>}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">{rowEditing ? <><button type="button" className="action-btn" onClick={() => {
              if (frame.is_new) setFrames((current) => ({ ...current, [category]: current[category].filter((row) => row.id !== frame.id) }));
              setEditingFrames((current) => { const next = { ...current }; delete next[frame.id]; return next; });
              setFrameDrafts((current) => { const next = { ...current }; delete next[frame.id]; return next; });
            }}>{frame.is_new ? 'CANCEL / REMOVE' : 'CANCEL'}</button><button type="button" className="btn-primary" disabled={Boolean(busy) || !String(imageUrl || '').trim() || !String(name || '').trim()} onClick={() => saveFrame(category, frame)}>{busy === `frame-${frame.id}` ? 'Saving…' : 'SAVE & LOCK'}</button></> : <><span className="text-[9px] text-muted">{frame.image_url ? 'Reference saved' : 'No reference photo'}</span><button type="button" className="action-btn" onClick={() => {
              setEditingCategories((current) => ({ ...current, [category]: true, [category === 'standard' ? 'floating_canvas' : 'standard']: false }));
              setEditingGrades({}); setEditingExpense(false); setEditingFrames({ [frame.id]: true });
              setFrameDrafts({ [frame.id]: { name: frame.name, image_url: frame.image_url || '', active: frame.active !== false } });
            }}>EDIT</button>{category === 'standard' && frame.image_url && frame.active !== false && <button type="button" className="action-btn" disabled={Boolean(busy)} onClick={() => copyFrameToFloatingCanvas(frame)}>{busy.startsWith('copy-') ? 'COPYING…' : 'COPY TO CANVAS FLOATING'}</button>}</>}</div>
          </article>;
        })}
        <button type="button" onClick={() => addFrameOption(category)} className="flex min-h-[208px] flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#B88746]/70 bg-[#F7F0E4]/70 p-5 text-center transition-colors hover:border-[#24332C] hover:bg-[#EFE4D1]">
          <span className="flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-[#B88746] font-display text-2xl text-[#8A672E]">+</span>
          <span className="mt-3 text-[10px] font-bold uppercase tracking-[.16em] text-[#24332C]">ADD FRAME OPTION</span>
          <span className="mt-1 text-[9px] text-muted">Create the next {category === 'standard' ? 'standard finish' : 'canvas floating finish'}</span>
        </button>
      </div>
      {isEditing && <div className="mt-4 mb-16 flex justify-end pb-2"><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => saveFrameCategory(category)}>{busy === `frames-${category}` ? 'Saving…' : 'SAVE & LOCK CATALOGUE'}</button></div>}
    </section>;
  };

  // The Host matrix is the canonical ₹1,000 Grade-I-base schedule.
  // Individual artist base fees are applied by the shared pricing engine at checkout.
  const masterQuote = (substrate, sizeKey, formatKey) => {
    try {
      return calculateMasterGradationPrice({
        matrix,
        artistBaseFee: 1000,
        substrateKey: substrate.key,
        sizeKey,
        formatKey,
        discountPercent: 0,
        experienceYears15Plus: false,
      });
    } catch {
      return null;
    }
  };

  if (loading) return <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"><p className="text-sm text-muted">Loading Host Master Gradation Matrix…</p></section>;
  return <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="eyebrow">Photo Stop B2B costing · saved vendor rates</p><h2 className="mt-1 font-display text-2xl">Master Gradation Matrix &amp; Frame Gallery</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-muted">Five substrates · seven size groups · vendor costs are managed only through the CSV rate-card flow. Photographer fee scaling remains automatic and private.</p></div><span className="pill">Host-only costing</span></div>
    <div className="mt-4 flex flex-wrap items-end gap-4 rounded-xl border border-[#D5C5AA] bg-white/70 p-3">
      <button type="button" className="btn-secondary" onClick={downloadBlankCsv}>DOWNLOAD BLANK CSV</button>
      <label className="label">UPLOAD FILLED CSV<input type="file" accept=".csv,text/csv" className="mt-2 block w-full text-xs" disabled={Boolean(busy)} onChange={(event) => { importCsv(event.target.files?.[0]); event.target.value = ''; }}/></label>
      <span className="text-[9px] text-muted">Only this CSV flow can change Photo Stop vendor base costs. Existing uploaded rate values are preserved exactly.</span>
    </div>
    {notice && <p role="status" className="mt-3 rounded-xl bg-green-50 p-3 text-xs text-green-800">{notice}</p>}{error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-800">{error}</p>}

    <section id="host-managed-frame-galleries" className="mt-4 rounded-2xl border border-[#CFC0A8] bg-[#FAF5EB] p-4">
      <h3 className="font-display text-2xl text-[#24332C]">Host-Managed Frame Galleries</h3>
      <p className="mt-1 text-[10px] leading-5 text-muted">Standard frame finishes apply to Print + 1" Frame and 2" Margin + 1" Frame. Grade II 400 GSM canvas has a separate Gallery Wrap + Floating Frame option and floating-finish gallery; standard and floating frame catalogues are managed independently.</p>
      {categoryCard('standard', 'All-Grades Standard Framing Catalogue', 'Standard frame finishes · available for Print + 1" Frame and 2" Margin + 1" Frame across Grades I–IV and Grade II Canvas.')}
      {categoryCard('floating_canvas', 'Grade II Canvas Floating-Frame Catalogue', 'Separate canvas floating-frame finishes · shown only for Grade II Canvas → Gallery Wrap + Floating Frame. Add the finish, upload its reference photo, then Save & Lock.')}
      <p className="mt-3 rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-[10px] leading-5 text-muted">The two galleries are separate. Images in the standard gallery do not automatically appear for canvas floating frames. Use “Copy to Canvas Floating” on a saved standard image to reuse it, or add a new floating-frame option and upload its reference photo.</p>
    </section>

    <section className="mt-4 rounded-2xl border border-[#CFC0A8] bg-[#FAF5EB] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-display text-xl text-[#24332C]">Gloves &amp; Certificates Monthly Expense</h3><p className="mt-1 text-[10px] leading-5 text-muted">Recorded as an operating expense in the Host Profit &amp; Loss statement. It is not included in artwork selling prices.</p></div><div className="flex items-center gap-2"><span className="rounded-full bg-[#24332C] px-2.5 py-1 text-[8px] font-bold tracking-[.14em] text-[#FAF5EB]">{editingExpense ? 'EDITING' : 'LOCKED'}</span><button type="button" className="action-btn" onClick={() => { if (editingExpense) { setExpenseDraft({ gloves: String(expense.white_gloves_expense), certificates: String(expense.gold_foil_certificates_expense) }); setEditingExpense(false); } else { setExpenseDraft({ gloves: String(expense.white_gloves_expense), certificates: String(expense.gold_foil_certificates_expense) }); setEditingExpense(true); setEditingGrades({}); setEditingCategories({ standard: false, floating_canvas: false }); setEditingFrames({}); setFrameDrafts({}); } }}>{editingExpense ? 'CANCEL' : 'EDIT'}</button></div></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(180px,.7fr)_1fr_1fr] sm:items-end"><label className="label">Month &amp; Year<input type="month" className="field mt-1" value={expenseMonth} onChange={(event) => setExpenseMonth(event.target.value)} /></label><div className="rounded-xl bg-white/75 p-3"><p className="text-[9px] font-bold uppercase tracking-wider text-muted">White Art-Handling Gloves Expense (₹)</p>{editingExpense ? <input className="field mt-2" type="number" min="0" step="0.01" value={expenseDraft.gloves} onChange={(event) => setExpenseDraft((value) => ({ ...value, gloves: event.target.value }))}/> : <p className="mt-2 font-display text-2xl">{money(expense.white_gloves_expense)}</p>}</div><div className="rounded-xl bg-white/75 p-3"><p className="text-[9px] font-bold uppercase tracking-wider text-muted">Gold-Foil Certificates Expense (₹)</p>{editingExpense ? <input className="field mt-2" type="number" min="0" step="0.01" value={expenseDraft.certificates} onChange={(event) => setExpenseDraft((value) => ({ ...value, certificates: event.target.value }))}/> : <p className="mt-2 font-display text-2xl">{money(expense.gold_foil_certificates_expense)}</p>}</div></div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><span className="inline-flex items-center gap-2 rounded-full bg-[#24332C] px-4 py-2 text-xs font-semibold text-[#FAF5EB]">Monthly Total · {money(editingExpense ? (Number(expenseDraft.gloves || 0) + Number(expenseDraft.certificates || 0)) : expense.total_expense)}</span>{editingExpense && <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveMonthlyExpense}>{busy === 'monthly-expense' ? 'Saving…' : 'SAVE & LOCK'}</button>}</div>
    </section>

    <div className="mt-4 space-y-4">{matrix.map((substrate) => {
      const editing = Boolean(editingGrades[substrate.key]);
      return <article key={substrate.key} className="rounded-2xl border border-[#CFC0A8] bg-[#FAF5EB] p-4">
        <LockedHeader title={`${substrate.label} · ${substrate.name}`} subtitle={`${substrate.specs} · automatic ${substrate.ratio}× photographer payout ratio`} locked={!editing} onEdit={() => { const nextOpen = !editingGrades[substrate.key]; if (editingGrades[substrate.key]) load(); setEditingGrades(nextOpen ? { [substrate.key]: true } : {}); setEditingExpense(false); setEditingCategories({ standard: false, floating_canvas: false }); setEditingFrames({}); setFrameDrafts({}); }}/>
        {editing && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D8C7AA] bg-white/70 p-3">
          <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={substrate.active !== false} onChange={(event) => setMatrix((current) => current.map((row) => row.key === substrate.key ? { ...row, active: event.target.checked } : row))}/> Active on storefront</label>
          <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => saveGrade(substrate)}>{busy === `grade-${substrate.key}` ? 'Saving…' : 'SAVE & LOCK GRADE'}</button>
        </div>}
        <p className="mt-3 text-[10px] leading-5 text-muted">Each size and presentation has its own Host earning. Use EDIT on an individual variant to change only that variant; SAVE &amp; LOCK stores it independently. The matrix shows the baseline at a ₹1,000 Grade I artist fee.</p>
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[1180px] text-left text-xs"><thead><tr className="border-b border-[#D8C7AA] text-[9px] uppercase tracking-wider text-muted"><th className="p-2">Size</th>{formatsForSubstrate(substrate).map((format) => <th key={format.key} className="p-2">{format.label}<br/><span className="normal-case font-normal">Selling price breakdown</span></th>)}</tr></thead><tbody>{(substrate.sizes || []).map((size) => <tr key={size.key} className="border-b border-[#EEE5D9]"><th className="p-2 font-semibold">{size.label}</th>{formatsForSubstrate(substrate).map((format) => {
          const savedQuote = masterQuote(substrate, size.key, format.key);
          const cellId = earningCellId(substrate.key, size.key, format.key);
          const cellEditing = Boolean(editingEarnings[cellId]);
          return <td key={format.key} className="p-2 align-top">{!savedQuote ? <span className="inline-block rounded-lg bg-[#EEE5D8] px-2.5 py-2 text-muted">Not offered</span> : <div className="min-w-[215px] rounded-lg border border-[#E4D8C7] bg-white/80 p-2.5 leading-5">
            <p className="flex justify-between gap-2"><span className="text-muted">PhotoStop cost</span><b>{money(savedQuote.vendor_cost)}</b></p>
            <p className="flex justify-between gap-2"><span className="text-muted">Artist payout</span><b>{money(savedQuote.artist_payout)}</b></p>
            <p className="flex justify-between gap-2"><span className="text-muted">Selling price</span><b>{money(savedQuote.base_sp)}</b></p>
            <div className="mt-1 border-t border-[#E9DFD1] pt-1">
              <div className="flex items-center justify-between gap-2"><span className="font-semibold text-[#2F4239]">Host earning</span><b className="text-[#2F4239]">{money(savedQuote.host_profit_before_discount)}</b></div>
              {!cellEditing && <div className="mt-2 flex justify-end"><span className="mr-auto text-[9px] text-muted">LOCKED</span><button type="button" className="action-btn" disabled={Boolean(busy)} onClick={() => { setEditingEarnings((current) => ({ ...current, [cellId]: true })); setEarningDrafts((current) => ({ ...current, [cellId]: String(savedQuote.host_profit_before_discount) })); setError(''); setNotice(''); }}>EDIT EARNING</button></div>}
              {cellEditing && <div className="mt-2 space-y-2 rounded-lg bg-[#F6F0E6] p-2">
                <label className="label">Host earning (₹)<input className="field mt-1" type="number" min="0" max="10000000" step="1" value={earningDrafts[cellId] ?? String(savedQuote.host_profit_before_discount)} onChange={(event) => setEarningDrafts((current) => ({ ...current, [cellId]: event.target.value }))}/></label>
                <p className="text-[9px] leading-4 text-muted">Only this size and presentation will change. The resulting selling price is rounded to the nearest ₹10. The original baseline remains unchanged until you save.</p>
                <div className="flex flex-wrap justify-end gap-2"><button type="button" className="action-btn" disabled={Boolean(busy)} onClick={() => { setEditingEarnings((current) => ({ ...current, [cellId]: false })); setEarningDrafts((current) => { const next = { ...current }; delete next[cellId]; return next; }); }}>CANCEL</button><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => saveHostEarning(substrate, size, format, cellId)}>{busy === `host-earning-${cellId}` ? 'Saving…' : 'SAVE & LOCK'}</button></div>
              </div>}
            </div>
            <p className="mt-2 flex justify-between gap-2"><span className="text-muted">Customer price after discount</span><b>{money(savedQuote.collector_price)}</b></p>
            <p className="flex justify-between gap-2"><span className="font-semibold text-[#2F4239]">Host earning after discount</span><b className="text-[#2F4239]">{money(savedQuote.host_profit)}</b></p>
          </div>}</td>; })}</tr>)}</tbody></table></div>
        {substrate.key === 'grade_2_canvas' && <p className="mt-2 text-[9px] text-muted">Gallery Wrap and Gallery Wrap + Floating Frame are separate 400 GSM canvas choices. The floating-frame column uses the separate quoted PhotoStop rate. The three standard presentation choices remain available here alongside both canvas-specific choices; standard and floating frame selections remain separate.</p>}
      </article>;
    })}</div>


    <div className="mt-5 rounded-xl bg-[#EEE5D8] p-3"><p className="text-[10px] leading-5 text-[#51483F]">Selling price is shown separately from its components. Artist payout and PhotoStop vendor cost are deducted from the selling price; the remaining amount is Host earning. Active discounts reduce the customer price and Host earning, not the artist payout or vendor cost. Each portfolio variant has an independent Host earning amount. A saved Host earning affects only its matching grade, size and presentation; every other variant keeps its saved selling price. Photographer fees continue to follow the saved Grade I base fee and the 1 : 2 : 3 : 5 Grade I–IV payout ratio. Gloves and certificates remain separate monthly operating expenses.</p></div>
  </section>;
}
