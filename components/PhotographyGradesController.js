'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';
import { PHOTOGRAPHY_GRADES, PHOTOGRAPHY_SIZE_OPTIONS } from '@/lib/photography-pricing';

const inr = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const clone = (value) => JSON.parse(JSON.stringify(value));

function parseCsv(source) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell); cell = '';
      if (row.some((item) => String(item).trim())) rows.push(row);
      row = [];
    } else cell += char;
  }
  if (cell.length || row.length) { row.push(cell); if (row.some((item) => String(item).trim())) rows.push(row); }
  return rows;
}

function excelColumnIndex(reference) {
  let value = 0;
  for (const char of String(reference || '').replace(/\d/g, '').toUpperCase()) value = value * 26 + char.charCodeAt(0) - 64;
  return value - 1;
}

async function inflateEntry(buffer, entry) {
  const view = new DataView(buffer);
  const offset = entry.localOffset;
  if (view.getUint32(offset, true) !== 0x04034b50) throw new Error('The Excel workbook contains an invalid ZIP entry.');
  const nameLength = view.getUint16(offset + 26, true);
  const extraLength = view.getUint16(offset + 28, true);
  const start = offset + 30 + nameLength + extraLength;
  const compressed = buffer.slice(start, start + entry.compressedSize);
  if (entry.method === 0) return new TextDecoder().decode(compressed);
  if (entry.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('This browser cannot decompress this Excel workbook. Save the rate card as CSV and upload it again.');
  try {
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(stream).text();
  } catch {
    throw new Error('The Excel workbook could not be decompressed. Save the rate card as CSV and upload it again.');
  }
}

async function parseXlsx(file) {
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  let end = -1;
  for (let index = Math.max(0, buffer.byteLength - 65558); index <= buffer.byteLength - 22; index += 1) {
    if (view.getUint32(index, true) === 0x06054b50) end = index;
  }
  if (end < 0) throw new Error('The .xlsx file is not a valid Excel workbook.');
  const entries = new Map();
  let cursor = end + 22;
  const count = view.getUint16(end + 10, true);
  const directorySize = view.getUint32(end + 12, true);
  const directoryStart = view.getUint32(end + 16, true);
  cursor = directoryStart;
  const directoryEnd = directoryStart + directorySize;
  while (cursor + 46 <= directoryEnd && entries.size <= count + 2) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(buffer.slice(cursor + 46, cursor + 46 + nameLength));
    entries.set(name, { method, compressedSize, localOffset });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  const sheetEntry = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetEntry) throw new Error('The workbook does not contain a first worksheet.');
  const sheetXml = await inflateEntry(buffer, sheetEntry);
  const stringsEntry = entries.get('xl/sharedStrings.xml');
  const stringsXml = stringsEntry ? await inflateEntry(buffer, stringsEntry) : '';
  const parser = new DOMParser();
  const stringsDoc = stringsXml ? parser.parseFromString(stringsXml, 'application/xml') : null;
  const strings = stringsDoc ? Array.from(stringsDoc.getElementsByTagName('si')).map((si) => Array.from(si.getElementsByTagName('t')).map((node) => node.textContent || '').join('')) : [];
  const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
  const xmlError = sheetDoc.getElementsByTagName('parsererror')[0];
  if (xmlError) throw new Error('The first Excel worksheet is not valid XML.');
  return Array.from(sheetDoc.getElementsByTagName('row')).map((row) => {
    const cells = [];
    for (const cell of Array.from(row.getElementsByTagName('c'))) {
      const position = excelColumnIndex(cell.getAttribute('r'));
      const type = cell.getAttribute('t');
      let value = cell.getElementsByTagName('v')[0]?.textContent || '';
      if (type === 's') value = strings[Number(value)] || '';
      if (type === 'inlineStr') value = cell.getElementsByTagName('t')[0]?.textContent || '';
      cells[position] = value;
    }
    return cells;
  });
}


const RATE_CARD_HEADERS = ['Grade', 'Size', 'Retail Price', 'Display Name', 'Display Label', 'Paper Specs', 'Framing Specs', 'Description', 'Active'];

function rateCardRows(config) {
  const roman = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V' };
  return [RATE_CARD_HEADERS, ...(config?.grades || []).flatMap((grade) => (grade.sizes || []).map((size) => [
    `Grade ${roman[Number(grade.grade)] || grade.grade}`,
    size.size || size.key,
    '',
    '',
    '',
    '',
    '',
    '',
    Boolean(grade.active) ? 'true' : 'false',
  ]))];
}

function csvEscape(value) {
  const raw = String(value ?? '');
  return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvTemplateBlob(rows) {
  const content = `\uFEFF${rows.map((row) => row.map(csvEscape).join(',')).join('\r\n')}`;
  return new Blob([content], { type: 'text/csv;charset=utf-8' });
}

function xmlEscape(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function excelColumnName(index) {
  let value = index + 1;
  let output = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    output = String.fromCharCode(65 + remainder) + output;
    value = Math.floor((value - 1) / 26);
  }
  return output;
}

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function concatBytes(parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

function makeStoredZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const content = encoder.encode(file.content);
    const checksum = crc32(content);
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034B50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, content.length, true);
    localView.setUint32(22, content.length, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    local.set(name, 30);
    localParts.push(local, content);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014B50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, content.length, true);
    centralView.setUint32(24, content.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, localOffset, true);
    central.set(name, 46);
    centralParts.push(central);
    localOffset += local.length + content.length;
  }
  const centralDirectory = concatBytes(centralParts);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054B50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralDirectory.length, true);
  endView.setUint32(16, localOffset, true);
  endView.setUint16(20, 0, true);
  return concatBytes([...localParts, centralDirectory, end]);
}

function xlsxTemplateBlob(rows) {
  const sheetRows = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      const reference = `${excelColumnName(columnIndex)}${rowIndex + 1}`;
      return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
    }).join('');
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join('');
  const files = [
    { name: '[Content_Types].xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>' },
    { name: '_rels/.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Artiste Rate Card" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/worksheets/sheet1.xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>${sheetRows}</sheetData></worksheet>` },
  ];
  return new Blob([makeStoredZip(files)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function gradeNumber(value) {
  const raw = String(value || '').trim().toUpperCase().replace(/^GRADE\s*/, '');
  const roman = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
  return Number(raw) || roman[raw] || null;
}

function parseSizeKey(value, grade) {
  const raw = String(value || '').toLowerCase().replace(/\s/g, '').replace(/[×*]/g, 'x');
  if (grade === 5) {
    if (raw.includes('large') || raw.includes('36x54')) return 'large';
    if (raw.includes('small') || raw.includes('24x36')) return 'smaller';
  }
  const match = raw.match(/(8x12|12x18|16x24|20x30|24x36|30x40|36x48)/);
  return match?.[1] || null;
}

function normaliseHeader(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); }

function applyRateCardRows(rows, current) {
  if (!Array.isArray(rows) || rows.length < 2) throw new Error('The rate card must include a header row and at least one data row.');
  const headers = rows[0].map(normaliseHeader);
  const findColumn = (...keys) => headers.findIndex((header) => keys.includes(header));
  const gradeColumn = findColumn('grade', 'grade_number', 'grade_no');
  const nameColumn = findColumn('display_name', 'grade_name', 'name');
  const labelColumn = findColumn('display_label', 'grade_label', 'label');
  const sizeColumn = findColumn('size_key', 'size', 'print_size');
  const priceColumn = findColumn('retail_price', 'price', 'collector_price', 'rate');
  const substrateColumn = findColumn('paper_specs', 'substrate', 'paper', 'paper_specifications');
  const framingColumn = findColumn('framing_specs', 'framing', 'frame_specs', 'framing_specifications');
  const descriptionColumn = findColumn('description', 'display_description', 'copy');
  const activeColumn = findColumn('active', 'enabled');
  if (gradeColumn < 0 || sizeColumn < 0 || priceColumn < 0) throw new Error('The rate card needs Grade, Size (or Size Key) and Retail Price columns.');
  const next = clone(current);
  let previousGrade = null;
  let imported = 0;
  for (const row of rows.slice(1)) {
    const parsed = gradeNumber(row[gradeColumn]) || previousGrade;
    if (!parsed || parsed < 1 || parsed > 5) continue;
    previousGrade = parsed;
    const grade = next.grades.find((entry) => entry.grade === parsed);
    if (!grade) continue;
    const displayName = nameColumn >= 0 ? String(row[nameColumn] || '').trim() : '';
    const displayLabel = labelColumn >= 0 ? String(row[labelColumn] || '').trim() : '';
    const substrate = substrateColumn >= 0 ? String(row[substrateColumn] || '').trim() : '';
    const framing = framingColumn >= 0 ? String(row[framingColumn] || '').trim() : '';
    const description = descriptionColumn >= 0 ? String(row[descriptionColumn] || '').trim() : '';
    if (displayName) grade.name = displayName;
    if (displayLabel) grade.label = displayLabel;
    if (substrate) grade.substrate = substrate;
    if (framing) grade.framing = framing;
    if (description) grade.description = description;
    if (activeColumn >= 0 && String(row[activeColumn] || '').trim()) grade.active = !['false', 'no', '0', 'off', 'locked'].includes(String(row[activeColumn]).trim().toLowerCase());
    const key = parseSizeKey(row[sizeColumn], parsed);
    if (!key) continue;
    const size = grade.sizes.find((entry) => entry.key === key);
    if (!size) continue;
    const importedSizeLabel = String(row[sizeColumn] || '').trim();
    if (importedSizeLabel) size.size = importedSizeLabel.slice(0, 80);
    const price = Number(String(row[priceColumn] || '').replace(/[₹,\s]/g, ''));
    if (!Number.isFinite(price) || price <= 0) throw new Error(`Invalid retail price in Grade ${parsed} · ${String(row[sizeColumn])}.`);
    size.retail_price = Math.round(price * 100) / 100;
    imported += 1;
  }
  if (!imported) throw new Error('No valid grade / size / retail-price rows were found in the rate card.');
  return { config: next, imported };
}

export default function PhotographyGradesController() {
  const [config, setConfig] = useState(null);
  const [locked, setLocked] = useState(false);
  const [grade5Unlocked, setGrade5Unlocked] = useState(false);
  const [artworks, setArtworks] = useState([]);
  const [editing, setEditing] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionFeedback, setActionFeedback] = useState({});
  const [selectedArtwork, setSelectedArtwork] = useState('');
  const [overrideGrade, setOverrideGrade] = useState('1');
  const [overrideSize, setOverrideSize] = useState('12x18');
  const [overridePrice, setOverridePrice] = useState('');
  const [rateImportNote, setRateImportNote] = useState('');
  const [manualEntryMode, setManualEntryMode] = useState(false);

  const load = useCallback(async () => {
    setBusy('load'); setError('');
    try {
      const response = await hostFetch('/api/owner/photography-grades', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load photography grade settings.');
      setConfig(data.config);
      setLocked(Boolean(data.locked));
      setGrade5Unlocked(Boolean(data.grade5Unlocked));
      setArtworks(data.artworks || []);
      setEditing(!data.locked);
    } catch (loadError) { setError(loadError.message || 'Could not load the grade controller.'); }
    finally { setBusy(''); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const selectedArtworkRecord = useMemo(() => artworks.find((row) => String(row.id) === String(selectedArtwork)) || null, [artworks, selectedArtwork]);
  const selectedGradeSizes = useMemo(() => {
    const grade = config?.grades?.find((row) => Number(row.grade) === Number(overrideGrade));
    return grade?.sizes || [];
  }, [config, overrideGrade]);

  function updateGrade(gradeNumber, patch) {
    setConfig((current) => ({ ...current, grades: current.grades.map((grade) => grade.grade === gradeNumber ? { ...grade, ...patch } : grade) }));
  }

  function updateSize(gradeNumber, sizeKey, value) {
    setConfig((current) => ({ ...current, grades: current.grades.map((grade) => grade.grade !== gradeNumber ? grade : {
      ...grade,
      sizes: grade.sizes.map((size) => size.key === sizeKey ? { ...size, retail_price: value === '' ? '' : Number(value) } : size),
    }) }));
  }

  function updateSizeLabel(gradeNumber, sizeKey, value) {
    setConfig((current) => ({ ...current, grades: current.grades.map((grade) => grade.grade !== gradeNumber ? grade : {
      ...grade,
      sizes: grade.sizes.map((size) => size.key === sizeKey ? { ...size, size: value.slice(0, 80) } : size),
    }) }));
  }

  function downloadBlankRateCard(format) {
    const rows = rateCardRows(config);
    if (format === 'xlsx') downloadBlob('artiste-photography-rate-card-blank.xlsx', xlsxTemplateBlob(rows));
    else downloadBlob('artiste-photography-rate-card-blank.csv', csvTemplateBlob(rows));
  }

  async function importRateCard(file) {
    if (!file) return;
    setError(''); setNotice(''); setRateImportNote('');
    try {
      const extension = file.name.toLowerCase().split('.').pop();
      if (!['csv', 'xlsx'].includes(extension)) throw new Error('Upload an .xlsx or .csv rate card.');
      const rows = extension === 'csv' ? parseCsv(await file.text()) : await parseXlsx(file);
      const result = applyRateCardRows(rows, config);
      setConfig(result.config);
      setRateImportNote(`${result.imported} grade-size retail rates imported. Review the values and click Save & Lock.`);
    } catch (importError) { setError(importError.message || 'Could not read the rate card.'); }
  }

  async function save() {
    if (!config || busy) return;
    setBusy('save'); setError(''); setNotice(''); setActionFeedback((current) => ({ ...current, save: { status: 'loading', message: 'Saving and locking photography grades…' } }));
    try {
      const response = await hostFetch('/api/owner/photography-grades', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config, grade5Unlocked }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save photography grades.');
      setConfig(data.config); setLocked(true); setEditing(false); setManualEntryMode(false);
      setActionFeedback((current) => ({ ...current, save: { status: 'success', message: data.message || 'Photography grades saved and locked.' } }));
    } catch (saveError) { setActionFeedback((current) => ({ ...current, save: { status: 'error', message: saveError.message || 'Could not save the grade rate card.' } })); }
    finally { setBusy(''); }
  }

  async function saveOverride() {
    if (!selectedArtworkRecord || busy) return;
    const amount = Number(overridePrice);
    if (!Number.isFinite(amount) || amount <= 0) { setActionFeedback((current) => ({ ...current, override: { status: 'error', message: 'Enter a positive retail price for this photograph.' } })); return; }
    setBusy('override'); setError(''); setNotice(''); setActionFeedback((current) => ({ ...current, override: { status: 'loading', message: 'Saving photograph price override…' } }));
    try {
      const overrides = clone(selectedArtworkRecord.grade_config_overrides || {});
      const gradeKey = String(overrideGrade);
      overrides[gradeKey] ||= { sizes: {} };
      overrides[gradeKey].sizes[overrideSize] = amount;
      const response = await hostFetch('/api/owner/photography-grades', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'artwork_override', paintingId: selectedArtwork, overrides }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save artwork pricing override.');
      setArtworks((current) => current.map((row) => row.id === selectedArtwork ? { ...row, grade_config_overrides: data.overrides } : row));
      setActionFeedback((current) => ({ ...current, override: { status: 'success', message: data.message || 'Photograph-specific retail override saved.' } }));
    } catch (saveError) { setActionFeedback((current) => ({ ...current, override: { status: 'error', message: saveError.message || 'Could not save this photograph override.' } })); }
    finally { setBusy(''); }
  }

  if (!config) return <section className="mb-5 rounded-2xl border border-[#D5C5AA] bg-[#ECE2D0] p-5"><p className="text-sm text-muted">{error || (busy ? 'Loading photography grades…' : 'Photography grade settings are not available.')}</p><button type="button" onClick={load} className="btn-secondary mt-3">Retry</button></section>;

  return <section className="mb-5 rounded-2xl border border-[#D5C5AA] bg-[#ECE2D0] p-5 md:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="eyebrow">Host-controlled public rate card</p><h2 className="mt-1 font-display text-2xl">Photography Grades System Controller</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-muted">Edit presentation specifications and collector retail rates. Artist income and payout shares are excluded from this controller and remain locked.</p></div>
      <div className="flex flex-wrap items-center gap-2">{locked && !editing && <span className="rounded-full border border-[#A8B8A7] bg-white/70 px-3 py-1 text-[9px] font-bold uppercase tracking-wider text-[#2F4239]">Saved &amp; locked</span>}<button type="button" onClick={() => { setEditing((value) => !value); setManualEntryMode(false); }} className="btn-secondary">{editing ? 'View locked card' : 'Edit configuration'}</button><button type="button" onClick={() => { setEditing(true); setManualEntryMode(true); }} className="btn-secondary">Manual Entry</button></div>
    </div>

    <div className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-[#D5C5AA] bg-white/60 p-3">
      <label className="label min-w-[220px] flex-1">Import rate card (.xlsx / .csv)<input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="mt-2 block w-full text-xs" disabled={!editing || Boolean(busy)} onChange={(event) => { importRateCard(event.target.files?.[0]); event.target.value = ''; }}/></label>
      <div className="flex flex-wrap gap-2"><button type="button" className="btn-secondary" onClick={() => downloadBlankRateCard('xlsx')} disabled={Boolean(busy)}>Download Blank Format (.XLSX / .CSV)</button><button type="button" className="btn-secondary" onClick={() => downloadBlankRateCard('csv')} disabled={Boolean(busy)}>Download CSV</button></div>
      <p className="w-full text-[10px] leading-5 text-muted">Exact headers: Grade, Size, Retail Price, Display Name, Display Label, Paper Specs, Framing Specs, Description, Active. One row per grade-size combination. The blank template pre-fills every Grade and Size; complete the remaining columns, then upload the .XLSX or .CSV file. The import updates grade names, labels, specifications, descriptions, active state and size-wise retail prices.</p>
    </div>
    {manualEntryMode && <div className="mt-3 rounded-xl border border-[#B9C8B5] bg-white/80 p-3"><p className="text-xs font-bold text-[#2F4239]">Manual Entry mode is active</p><p className="mt-1 text-[10px] leading-5 text-muted">Edit each grade name, display label, paper and framing specifications, description, size label and retail price directly in the fields below. Photographer payout shares are not present in this editor and cannot be changed here. Click Save &amp; Lock when finished.</p></div>}
    {rateImportNote && <p className="mt-2 text-xs text-[#2F4239]">{rateImportNote}</p>}

    <div className="mt-5 grid gap-4">
      {config.grades.map((grade) => <article key={grade.grade} className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8B6847]">{grade.label || `GRADE ${grade.grade}`}</p><h3 className="mt-1 font-display text-xl">{grade.name}</h3></div><label className="inline-flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={Boolean(grade.active)} disabled={!editing || (grade.grade === 5 && !grade5Unlocked)} onChange={(event) => updateGrade(grade.grade, { active: event.target.checked })}/> Active on storefront</label></div>
        {grade.grade === 5 && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D5C5AA] bg-white/80 p-3"><div><b className="text-xs">Grade V — Bespoke / Sovereign Edition master lock</b><p className="mt-1 text-[10px] text-muted">Locked by default. Unlock only when both Sovereign size rates and presentation details are final.</p></div><label className="inline-flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={grade5Unlocked} disabled={!editing} onChange={(event) => { setGrade5Unlocked(event.target.checked); updateGrade(5, { active: event.target.checked }); }}/> Unlock Grade V purchases</label></div>}
        <div className="mt-3 grid gap-3 md:grid-cols-2"><label className="label">Display name<input className="field mt-1" value={grade.name} disabled={!editing} maxLength={100} onChange={(event) => updateGrade(grade.grade, { name: event.target.value })}/></label><label className="label">Display label<input className="field mt-1" value={grade.label} disabled={!editing} maxLength={120} onChange={(event) => updateGrade(grade.grade, { label: event.target.value })}/></label><label className="label md:col-span-2">Paper / substrate specifications<textarea className="field mt-1 min-h-20" value={grade.substrate} disabled={!editing} maxLength={2000} onChange={(event) => updateGrade(grade.grade, { substrate: event.target.value })}/></label><label className="label md:col-span-2">Framing specifications<textarea className="field mt-1 min-h-20" value={grade.framing} disabled={!editing} maxLength={2000} onChange={(event) => updateGrade(grade.grade, { framing: event.target.value })}/></label><label className="label md:col-span-2">Collector description<textarea className="field mt-1 min-h-20" value={grade.description} disabled={!editing} maxLength={2000} onChange={(event) => updateGrade(grade.grade, { description: event.target.value })}/></label></div>
        <div className="mt-4"><p className="text-[9px] font-bold uppercase tracking-wider text-[#8B6847]">Size-wise collector retail rates</p><div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{grade.sizes.map((size) => <div className="rounded-lg border border-[#E7DCCB] bg-white/70 p-2" key={size.key}><label className="label">Display size<input className="field mt-1" value={size.size || ''} disabled={!editing} maxLength={80} onChange={(event) => updateSizeLabel(grade.grade, size.key, event.target.value)}/></label><label className="label mt-2">Retail price (₹)<input className="field mt-1 min-w-0" type="number" min="1" step="1" value={size.retail_price ?? ''} disabled={!editing} onChange={(event) => updateSize(grade.grade, size.key, event.target.value)}/></label></div>)}</div></div>
      </article>)}
    </div>

    <section className="mt-5 rounded-2xl border border-[#D5C5AA] bg-white/65 p-4">
      <div><p className="eyebrow">Individual photograph override</p><h3 className="mt-1 font-display text-xl">Artwork-specific retail adjustment</h3><p className="mt-1 text-xs text-muted">A private override affects only the selected photograph. It never changes the global grade card or the Photographer’s locked payout.</p></div>
      <div className="mt-3 grid gap-3 md:grid-cols-4"><label className="label md:col-span-2">Photograph<select className="field mt-1" value={selectedArtwork} onChange={(event) => { setSelectedArtwork(event.target.value); setOverridePrice(''); }}><option value="">Select a photograph</option>{artworks.map((artwork) => <option key={artwork.id} value={artwork.id}>{artwork.title} · {artwork.artist_name || 'Artist'}</option>)}</select></label><label className="label">Grade<select className="field mt-1" value={overrideGrade} onChange={(event) => { setOverrideGrade(event.target.value); setOverridePrice(''); const grade = Number(event.target.value); setOverrideSize(grade === 5 ? 'smaller' : '12x18'); }}>{config.grades.map((grade) => <option key={grade.grade} value={grade.grade}>Grade {grade.grade}</option>)}</select></label><label className="label">Size<select className="field mt-1" value={overrideSize} onChange={(event) => setOverrideSize(event.target.value)}>{selectedGradeSizes.map((size) => <option key={size.key} value={size.key}>{size.size}</option>)}</select></label><label className="label">Override retail price (₹)<input className="field mt-1" type="number" min="1" step="1" value={overridePrice} onChange={(event) => setOverridePrice(event.target.value)} placeholder="Leave blank to use global rate"/></label><div className="flex flex-col items-end gap-2"><button type="button" onClick={saveOverride} disabled={!selectedArtwork || !overridePrice || busy === 'override'} aria-busy={busy === 'override'} className="btn-secondary w-full">{busy === 'override' ? <><span className="inline-spinner mr-2"/> SAVING OVERRIDE…</> : 'Save artwork override'}</button>{actionFeedback.override?.message && <p className={`w-full rounded-xl border p-2 text-[10px] ${actionFeedback.override.status === 'error' ? 'border-red-200 bg-red-50 text-red-800' : actionFeedback.override.status === 'success' ? 'border-green-200 bg-green-50 text-green-800' : 'border-[#D5C5AA] bg-white text-muted'}`} role={actionFeedback.override.status === 'error' ? 'alert' : 'status'}>{actionFeedback.override.status === 'loading' && <span className="inline-spinner mr-1 align-middle"/>}{actionFeedback.override.message}</p>}</div></div>
      {selectedArtworkRecord && Object.keys(selectedArtworkRecord.grade_config_overrides || {}).length > 0 && <p className="mt-2 text-[10px] text-muted">This photograph has saved private grade-specific retail overrides.</p>}
    </section>

    {error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-xs text-red-800" role="alert">{error}</p>}
    {notice && <p className="mt-4 rounded-xl bg-green-50 p-3 text-xs text-green-800" role="status">{notice}</p>}
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3"><p className="text-[10px] text-muted">Saving publishes active grades and prices to the public photography storefront. Inactive grades cannot be purchased.</p><div className="flex flex-col items-end gap-2"><button type="button" onClick={save} disabled={!editing || Boolean(busy)} aria-busy={busy === 'save'} className="btn-primary">{busy === 'save' ? <><span className="inline-spinner mr-2"/> SAVING GRADES…</> : 'Save & Lock'}</button>{actionFeedback.save?.message && <p className={`max-w-sm rounded-xl border p-2 text-right text-[10px] ${actionFeedback.save.status === 'error' ? 'border-red-200 bg-red-50 text-red-800' : actionFeedback.save.status === 'success' ? 'border-green-200 bg-green-50 text-green-800' : 'border-[#D5C5AA] bg-white text-muted'}`} role={actionFeedback.save.status === 'error' ? 'alert' : 'status'}>{actionFeedback.save.status === 'loading' && <span className="inline-spinner mr-1 align-middle"/>}{actionFeedback.save.message}</p>}</div></div>
  </section>;
}
