'use client';
import CollectivePriceApproval from './CollectivePriceApproval';
import { AtelierScene } from '@/components/ArtHouse3DStage';

import { payoutEligibleAt } from '@/lib/payout-hold';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, LogOut, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import MentorPaintingUpload from '@/components/MentorPaintingUpload';
import SegmentedToggle from '@/components/SegmentedToggle';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
const dateLabel = (value) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

function mobileDigits(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  return digits;
}

const emptyContact = { email: '', phone: '', whatsapp: '', account_holder_name: '', upi_id: '', bank_account_number: '', confirm_bank_account_number: '', ifsc_code: '', bank_name: '', branch_name: '', payout_note: '' };
const paintingFilters = [
  ['Pricing Requests', 'Pricing requests', 'Awaiting pricing'],
  ['Listed Works', 'Listed', 'Listed / Available'],
  ['Sold Works', 'Sold', 'Sold'],
  ['Delisted', 'Delisted', 'Delisted'],
  ['All', 'All', ''],
];

export default function PranabRoyMentorClient() {
  const [passcode, setPasscode] = useState('');
  const [section, setSection] = useState('');
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [utrById, setUtrById] = useState({});
  const [mentorContactForm, setMentorContactForm] = useState(emptyContact);
  const [mentorContactEditing, setMentorContactEditing] = useState(false);
  const [ifscBusy, setIfscBusy] = useState(false);
  const [ifscVerified, setIfscVerified] = useState(false);
  const [paintingFilter, setPaintingFilter] = useState('Pricing Requests');
  const [syncedAt, setSyncedAt] = useState(null);
  const [syncStale, setSyncStale] = useState(false);

  const hasSavedMentorContact = Boolean(
    dashboard?.mentor_contact?.email
    || dashboard?.mentor_contact?.phone
    || dashboard?.mentor_contact?.account_holder_name
    || dashboard?.mentor_contact?.ifsc_code
  );

  const filteredPaintings = useMemo(() => {
    const paintings = Array.isArray(dashboard?.paintings) ? dashboard.paintings : [];
    if (paintingFilter === 'Pricing Requests') return paintings.filter((painting) => painting.status === 'Awaiting pricing');
    if (paintingFilter === 'Listed Works') return paintings.filter((painting) => painting.status === 'Listed / Available');
    if (paintingFilter === 'Sold Works') return paintings.filter((painting) => painting.status === 'Sold');
    if (paintingFilter === 'Delisted') return paintings.filter((painting) => painting.status === 'Delisted');
    return paintings;
  }, [dashboard?.paintings, paintingFilter]);

  const loadDashboard = useCallback(async () => {
    const response = await fetch('/api/art-o-adda/mentor', { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      setSection('');
      setDashboard(null);
      setMentorContactForm(emptyContact);
      setMentorContactEditing(false);
      setIfscVerified(false);
      return false;
    }
    if (!response.ok) throw new Error(data.error || 'Could not load the mentor portal.');
    setDashboard(data);
    setSyncedAt(Date.now());
    setSyncStale(false);
    const contact = data.mentor_contact || {};
    setMentorContactForm({
      ...emptyContact,
      email: String(contact.email || ''),
      phone: mobileDigits(contact.phone),
      whatsapp: mobileDigits(contact.whatsapp),
      account_holder_name: String(contact.account_holder_name || ''),
      upi_id: String(contact.upi_id || ''),
      ifsc_code: String(contact.ifsc_code || ''),
      bank_name: String(contact.bank_name || ''),
      branch_name: String(contact.branch_name || ''),
      payout_note: String(contact.payout_note || ''),
    });
    const isContactSaved = Boolean(contact.email || contact.phone || contact.account_holder_name || contact.ifsc_code);
    setIfscVerified(Boolean(contact.verified_at && contact.bank_name && contact.branch_name && contact.ifsc_code));
    setMentorContactEditing(!isContactSaved);
    return true;
  }, []);

  const refreshDashboardOnly = useCallback(async () => {
    const response = await fetch('/api/art-o-adda/mentor', { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      setSection('');
      setDashboard(null);
      return false;
    }
    if (!response.ok) throw new Error(data.error || 'Could not refresh mentor payout status.');
    setDashboard(data);
    setSyncedAt(Date.now());
    setSyncStale(false);
    return true;
  }, []);

  useEffect(() => {
    if (!dashboard) return undefined;
    const sync = () => {
      if (document.visibilityState === 'hidden') return;
      refreshDashboardOnly().catch(() => setSyncStale(true));
    };
    const timer = setInterval(sync, 12000);
    // Returning to the tab shows the Host's latest payout at once.
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [Boolean(dashboard), refreshDashboardOnly]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadDashboard()
      .catch((loadError) => { if (active) setError(loadError.message || 'Could not load mentor portal.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadDashboard]);

  async function submitLogin(event) {
    event.preventDefault();
    setBusyKey('login');
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/art-o-adda/mentor', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', passcode }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Mentor login failed.');
      setPasscode('');
      await loadDashboard();
      setNotice('Welcome to the Art O Adda Mentor Portal.');
      window.dispatchEvent(new Event('artiste:mentor-sign-in'));
    } catch (loginError) {
      setError(loginError.message || 'Mentor login failed.');
    } finally {
      setBusyKey('');
    }
  }

  async function performAction(action, payload, key, confirmText = '') {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusyKey(key);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/art-o-adda/mentor', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'The mentor action could not be completed.');
      setNotice(data.message || 'Saved.');
      await loadDashboard();
    } catch (actionError) {
      setError(actionError.message || 'The mentor action could not be completed.');
    } finally {
      setBusyKey('');
    }
  }

  async function saveMentorContact(event) {
    event.preventDefault();
    setBusyKey('save-mentor-contact');
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/art-o-adda/mentor', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_mentor_contact', ...mentorContactForm }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save mentor contact details.');
      setMentorContactForm({
        ...emptyContact,
        email: String(data.mentor_contact?.email || ''),
        phone: mobileDigits(data.mentor_contact?.phone),
        whatsapp: mobileDigits(data.mentor_contact?.whatsapp),
        account_holder_name: String(data.mentor_contact?.account_holder_name || ''),
        upi_id: String(data.mentor_contact?.upi_id || ''),
        ifsc_code: String(data.mentor_contact?.ifsc_code || ''),
        bank_name: String(data.mentor_contact?.bank_name || ''),
        branch_name: String(data.mentor_contact?.branch_name || ''),
        payout_note: String(data.mentor_contact?.payout_note || ''),
      });
      setIfscVerified(Boolean(data.mentor_contact?.verified_at && data.mentor_contact?.bank_name && data.mentor_contact?.branch_name));
      setMentorContactEditing(false);
      setNotice(data.message || 'Mentor contact and order-email settings saved.');
      await loadDashboard();
    } catch (saveError) {
      setError(saveError.message || 'Could not save mentor contact details.');
    } finally {
      setBusyKey('');
    }
  }

  async function verifyMentorIfsc() {
    const ifsc = String(mentorContactForm.ifsc_code || '').trim().toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      setError('Enter a valid 11-character IFSC code before verification.');
      setIfscVerified(false);
      return;
    }
    setIfscBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/artist/verify-ifsc?ifsc=${encodeURIComponent(ifsc)}`, { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.verified !== true) throw new Error(data.error || 'Could not verify this IFSC code.');
      setMentorContactForm((current) => ({ ...current, ifsc_code: data.ifsc || ifsc, bank_name: data.bank_name || '', branch_name: data.branch_name || '' }));
      setIfscVerified(true);
      setNotice(`IFSC verified: ${data.bank_name} · ${data.branch_name}`);
    } catch (verifyError) {
      setIfscVerified(false);
      setMentorContactForm((current) => ({ ...current, bank_name: '', branch_name: '' }));
      setError(verifyError.message || 'Could not verify this IFSC code.');
    } finally {
      setIfscBusy(false);
    }
  }

  async function logout() {
    setBusyKey('logout');
    try {
      await fetch('/api/art-o-adda/mentor', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      });
      setSection('');
      setDashboard(null);
      setMentorContactForm(emptyContact);
      setMentorContactEditing(false);
      setIfscVerified(false);
      setNotice('You have been logged out.');
      window.dispatchEvent(new Event('artiste:mentor-sign-out'));
    } finally {
      setBusyKey('');
    }
  }

  return (
    <main className="paper-grain min-h-screen px-4 py-8 sm:px-7 md:py-12">
      <div className="mx-auto max-w-7xl">
        <Link href="/art-o-adda" className="btn-secondary inline-flex items-center justify-center gap-2">
          <ArrowLeft size={13} /> Art O Adda Collective
        </Link>

        <header className="mx-auto max-w-3xl py-10 text-center md:py-14">
          <p className="eyebrow">Private leadership access · Kolkata</p>
          <h1 className="mt-3 font-display text-4xl leading-tight md:text-6xl">Mentor <em className="text-clay">Portal</em></h1>
          <p className="mt-3 text-sm text-muted">Sri Pranab Roy · Founder &amp; Mentor, Art O Adda</p>
          <div className="mx-auto mt-6 h-px w-24 bg-[#B88746]" />
        </header>

        {error && <p role="alert" className="mx-auto mb-4 max-w-3xl rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mx-auto mb-4 max-w-3xl rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

        {loading ? (
          <p className="mx-auto max-w-md rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 text-center text-sm text-muted">Loading secure mentor portal…</p>
        ) : !dashboard ? (
          <form onSubmit={submitLogin} className="mx-auto max-w-md rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-7 shadow-soft">
          <AtelierScene paintingOnly />
          <div className="flex items-center gap-2 text-[#80613A]"><ShieldCheck size={17} /><p className="eyebrow">Art O Adda Mentor Login</p></div>
            <h2 className="mt-2 font-display text-3xl">Welcome, Sri Pranab Roy</h2>
            <label className="label mt-6 block">
              Mentor passcode
              <input className="field mt-2" type="password" autoComplete="current-password" value={passcode} onChange={(event) => setPasscode(event.target.value)} required />
            </label>
            <button className="btn-primary mt-5 w-full" disabled={busyKey === 'login'}>{busyKey === 'login' ? 'Verifying…' : 'Unlock Mentor Portal'}</button>
            <p className="mt-4 text-center text-[10px] leading-5 text-muted">This private dashboard is separate from the Art O Adda artist-members portal.</p>
          </form>
        ) : (
          <div className="space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4">
              <div><p className="eyebrow">Secure mentor session</p><p className="mt-1 text-sm font-semibold">Art O Adda · Sri Pranab Roy</p></div>
              <div className="flex gap-2">
                <button type="button" onClick={() => loadDashboard().catch((loadError) => setError(loadError.message))} className="btn-secondary inline-flex items-center gap-2"><RefreshCw size={13} /> Refresh</button>
                <button type="button" onClick={logout} disabled={busyKey === 'logout'} className="btn-secondary inline-flex items-center gap-2"><LogOut size={13} /> Log Out</button>
              </div>
            </div>

            {section ? <button type="button" className="btn-secondary" onClick={() => setSection('')}>Back to mentor options</button> : (
              <div className="grid gap-4">
                {[['upload', 'Upload a painting'], ['paintings', 'Collective paintings'], ['payouts', 'Mentor payouts'], ['settings', 'Mentor & order email settings']].map(([key, label]) => (
                  <button type="button" key={key} className="house-action" onClick={() => setSection(key)}>{label}</button>
                ))}
              </div>
            )}
            {section === 'upload' && <MentorPaintingUpload names={dashboard.artist_names} onSaved={refreshDashboardOnly} />}
            {section === 'settings' && <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="eyebrow">Private mentor coordination · Kolkata</p>
                  <h2 className="mt-1 font-display text-2xl">Art O Adda Mentor &amp; Order Email Settings</h2>
                  <p className="mt-2 max-w-3xl text-xs leading-5 text-muted">These details are used for paid-order confirmations and Painting COA PDF email notifications. Verified bank and optional UPI details are stored securely for mentor settlements.</p>
                </div>
                <span className="pill">Mentor-managed · Secure</span>
              </div>

              {hasSavedMentorContact && !mentorContactEditing ? (
                <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                  <div className="rounded-2xl bg-[#2F4239] p-5 text-[#F7F1E3] shadow-[0_16px_30px_-18px_rgba(24,34,29,.8)]">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-display text-2xl leading-tight">{dashboard.mentor_contact?.bank_name || 'Bank not verified'}</p>
                        <p className="text-[13px] text-[#D9D2C0]">{dashboard.mentor_contact?.branch_name || 'Add an IFSC code to verify the branch'}</p>
                      </div>
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold ${dashboard.mentor_contact?.verified_at ? 'bg-[#DCE9DE] text-[#24452F]' : 'bg-[#F5E6C8] text-[#6D4F27]'}`}><ShieldCheck size={14} aria-hidden="true" /> {dashboard.mentor_contact?.verified_at ? 'IFSC verified' : 'Not verified'}</span>
                    </div>
                    <p className="mt-6 text-2xl font-semibold tabular-nums tracking-[.12em]">{dashboard.mentor_contact?.bank_account_number_masked || 'Account not saved'}</p>
                    <dl className="mt-4 grid grid-cols-2 gap-3 text-[13px]">
                      <div className="min-w-0"><dt className="text-[#C9C1AE]">Account holder</dt><dd className="mt-0.5 break-words font-semibold">{dashboard.mentor_contact?.account_holder_name || 'Not saved'}</dd></div>
                      <div><dt className="text-[#C9C1AE]">IFSC</dt><dd className="mt-0.5 font-semibold">{dashboard.mentor_contact?.ifsc_code || 'Not saved'}</dd></div>
                      <div className="col-span-2 min-w-0"><dt className="text-[#C9C1AE]">UPI ID</dt><dd className="mt-0.5 break-all font-semibold">{dashboard.mentor_contact?.upi_id || 'Not added'}</dd></div>
                    </dl>
                  </div>
                  <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-[#CFC0A8] bg-[#FAF5EB] p-5">
                    <dl className="grid gap-3 text-sm">
                      <div><dt className="text-[13px] text-muted">Order and certificate emails go to</dt><dd className="mt-0.5 break-all font-semibold">{dashboard.mentor_contact?.email || 'No email saved'}</dd></div>
                      <div><dt className="text-[13px] text-muted">Phone</dt><dd className="mt-0.5 font-semibold">{dashboard.mentor_contact?.phone ? `+91 ${mobileDigits(dashboard.mentor_contact.phone)}` : 'Not saved'}</dd></div>
                      <div><dt className="text-[13px] text-muted">WhatsApp</dt><dd className="mt-0.5 font-semibold">{dashboard.mentor_contact?.whatsapp ? `+91 ${mobileDigits(dashboard.mentor_contact.whatsapp)}` : 'Not saved'}</dd></div>
                      {dashboard.mentor_contact?.payout_note && <div><dt className="text-[13px] text-muted">Payout note</dt><dd className="mt-0.5 whitespace-pre-wrap">{dashboard.mentor_contact.payout_note}</dd></div>}
                    </dl>
                    <button type="button" className="studio-pill self-start" onClick={() => setMentorContactEditing(true)}>Edit details</button>
                  </div>
                </div>
              ) : (
                <form onSubmit={saveMentorContact} className="grid gap-3 sm:grid-cols-2">
                  <label className="label sm:col-span-2">
                    Email for automatic order &amp; Painting COA PDF notifications
                    <input className="field mt-1" type="email" required maxLength={254} autoComplete="email" value={mentorContactForm.email} onChange={(event) => setMentorContactForm((current) => ({ ...current, email: event.target.value }))} placeholder="mentor@example.com" />
                  </label>
                  <label className="label">
                    Primary Phone
                    <div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3">
                      <span className="mr-2 text-sm text-muted">+91</span>
                      <input className="w-full bg-transparent py-3 text-sm outline-none" type="tel" inputMode="numeric" autoComplete="tel-national" pattern="[6-9][0-9]{9}" minLength={10} maxLength={10} required value={mentorContactForm.phone} onChange={(event) => setMentorContactForm((current) => ({ ...current, phone: event.target.value.replace(/\D/g, '').slice(0, 10) }))} placeholder="10-digit mobile number" />
                    </div>
                  </label>
                  <label className="label">
                    WhatsApp Number
                    <div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3">
                      <span className="mr-2 text-sm text-muted">+91</span>
                      <input className="w-full bg-transparent py-3 text-sm outline-none" type="tel" inputMode="numeric" autoComplete="tel-national" pattern="[6-9][0-9]{9}" minLength={10} maxLength={10} required value={mentorContactForm.whatsapp} onChange={(event) => setMentorContactForm((current) => ({ ...current, whatsapp: event.target.value.replace(/\D/g, '').slice(0, 10) }))} placeholder="10-digit WhatsApp number" />
                    </div>
                  </label>
                  <label className="label">Account Holder Name
                    <input className="field mt-1" required minLength={2} maxLength={120} autoComplete="name" value={mentorContactForm.account_holder_name} onChange={(event) => setMentorContactForm((current) => ({ ...current, account_holder_name: event.target.value }))} placeholder="Exact bank account holder name" />
                  </label>
                  <label className="label">UPI ID <span className="font-normal text-muted">(optional)</span>
                    <input className="field mt-1" maxLength={270} autoComplete="off" value={mentorContactForm.upi_id} onChange={(event) => setMentorContactForm((current) => ({ ...current, upi_id: event.target.value }))} placeholder="name@bank" />
                  </label>
                  <label className="label">Bank Account Number
                    <input className="field mt-1" type="password" inputMode="numeric" autoComplete="new-password" minLength={8} maxLength={20} required value={mentorContactForm.bank_account_number} onChange={(event) => setMentorContactForm((current) => ({ ...current, bank_account_number: event.target.value.replace(/\D/g, '').slice(0, 20) }))} placeholder="8–20 digit account number" />
                  </label>
                  <label className="label">Confirm Bank Account Number
                    <input className="field mt-1" type="password" inputMode="numeric" autoComplete="new-password" minLength={8} maxLength={20} required value={mentorContactForm.confirm_bank_account_number} onChange={(event) => setMentorContactForm((current) => ({ ...current, confirm_bank_account_number: event.target.value.replace(/\D/g, '').slice(0, 20) }))} placeholder="Re-enter account number" />
                  </label>
                  <div className="sm:col-span-2">
                    <label className="label">IFSC Code
                      <div className="mt-1 flex flex-wrap gap-2">
                        <input className="field min-w-[190px] flex-1 uppercase" required minLength={11} maxLength={11} autoComplete="off" value={mentorContactForm.ifsc_code} onChange={(event) => { const value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11); setMentorContactForm((current) => ({ ...current, ifsc_code: value, bank_name: '', branch_name: '' })); setIfscVerified(false); }} placeholder="11-character IFSC" />
                        <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={verifyMentorIfsc} disabled={ifscBusy || mentorContactForm.ifsc_code.length !== 11}>{ifscBusy ? <RefreshCw size={13} className="animate-spin"/> : <ShieldCheck size={13}/>} {ifscBusy ? 'Verifying…' : 'Verify IFSC'}</button>
                      </div>
                    </label>
                    {ifscVerified && <p className="mt-2 text-xs font-semibold text-green-800">✓ IFSC verified against Razorpay bank directory.</p>}
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <label className="label">Bank Name<input className="field mt-1" readOnly value={mentorContactForm.bank_name} placeholder="Populated after IFSC verification" /></label>
                      <label className="label">Branch Name<input className="field mt-1" readOnly value={mentorContactForm.branch_name} placeholder="Populated after IFSC verification" /></label>
                    </div>
                  </div>
                  <label className="label sm:col-span-2">Optional Payout Note
                    <textarea className="field mt-1 min-h-20" maxLength={300} value={mentorContactForm.payout_note} onChange={(event) => setMentorContactForm((current) => ({ ...current, payout_note: event.target.value }))} placeholder="Short transfer coordination note (optional)" />
                    <small className="mt-1 block text-muted">Maximum 300 characters. For safety, re-enter the bank account number and confirmation whenever editing saved payout details.</small>
                  </label>
                  <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
                    {hasSavedMentorContact && <button type="button" className="btn-secondary" onClick={() => setMentorContactEditing(false)}>Cancel</button>}
                    <button type="submit" disabled={busyKey === 'save-mentor-contact' || !ifscVerified || mentorContactForm.bank_account_number.length < 8 || mentorContactForm.bank_account_number !== mentorContactForm.confirm_bank_account_number} className="btn-primary">{busyKey === 'save-mentor-contact' ? 'Saving…' : 'Save & Lock Mentor Settings'}</button>
                  </div>
                </form>
              )}
            </section>}

            {section === 'payouts' && <section>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="font-display text-3xl">Your 15% share</h2>
                  <p className="mt-1 text-sm text-muted">Recorded for each Art O Adda painting sold. The Host sees the same status.</p>
                </div>
                <span className="inline-flex items-center gap-2 rounded-full border border-[#D5C5AA] bg-[#F9F4EA] px-3 py-1.5 text-[13px] text-[#51483F]" role="status">
                  <span className="live-dot" data-state={syncStale ? 'stale' : 'live'} aria-hidden="true" />
                  {syncStale ? 'Reconnecting…' : syncedAt ? `Synced with Host ${new Date(syncedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'Connecting…'}
                </span>
              </div>
              <div className="grid gap-5 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 sm:grid-cols-[1.2fr_1fr_1fr] sm:items-end">
                <div>
                  <p className="text-[13px] font-semibold text-[#5C5A50]">Still to receive</p>
                  <p className="mt-1 font-display text-4xl tabular-nums text-[#7F541F]">{money(dashboard.totals?.pending)}</p>
                </div>
                <div><p className="text-[13px] font-semibold text-[#5C5A50]">Received</p><p className="mt-1 font-display text-2xl tabular-nums text-green-800">{money(dashboard.totals?.received)}</p></div>
                <div><p className="text-[13px] font-semibold text-[#5C5A50]">Total earned</p><p className="mt-1 font-display text-2xl tabular-nums">{money(dashboard.totals?.receivable)}</p></div>
                <div className="payout-meter sm:col-span-3" aria-hidden="true"><span style={{ width: `${Number(dashboard.totals?.receivable) > 0 ? Math.min(100, (Number(dashboard.totals?.received) / Number(dashboard.totals.receivable)) * 100) : 0}%` }} /></div>
              </div>
              <div className="mt-4 overflow-x-auto rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA]">
                <table className="stack-table w-full text-left text-sm">
                  <thead className="bg-[#f0e9df] text-[13px]"><tr>{['Order', 'Artist', 'Sale value', 'Your 15%', 'Status', 'UTR / note', 'Action'].map((label) => <th className="p-3" key={label}>{label}</th>)}</tr></thead>
                  <tbody>
                    {(dashboard.payouts || []).map((row) => {
                      const isPaid = String(row.organization_payout_status || '').toLowerCase() === 'paid';
                      return (
                        <tr key={row.id} className="border-t border-[#e9dfd1] align-top">
                          <td data-label="Order" className="p-3"><b>{row.order_ref || row.order_id}</b><small className="mt-1 block text-muted">{dateLabel(row.created_at)}</small></td>
                          <td data-label="Artist" className="p-3">{row.artist_name}</td>
                          <td data-label="Sale value" className="p-3">{money(row.gross_amount)}</td>
                          <td data-label="Your 15%" className="p-3 font-semibold text-clay">{money(row.organization_fee)}</td>
                          <td data-label="Status" className="p-3"><span className={`rounded-full px-2.5 py-1 font-semibold ${isPaid ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>{isPaid ? 'Received / Paid' : 'Pending'}</span>{Number(row.organization_paid_amount) > 0 && <small className="mt-2 block text-muted">Received {money(row.organization_paid_amount)}</small>}{row.organization_paid_at && <small className="block text-muted">{dateLabel(row.organization_paid_at)}</small>}</td>
                          <td data-label="UTR / note" className="p-3"><input className="field min-w-40" maxLength={200} value={utrById[row.id] ?? row.organization_utr ?? ''} disabled={isPaid} onChange={(event) => setUtrById((current) => ({ ...current, [row.id]: event.target.value }))} placeholder="Optional UTR / note" /></td>
                          <td data-label="Action" className="p-3">{isPaid ? <span className="inline-flex items-center gap-1 text-green-800"><CheckCircle2 size={14} /> Received / Paid</span> : Date.now() < payoutEligibleAt(row) ? <span>Held until 72h after delivery</span> : <button type="button" disabled={Boolean(busyKey)} onClick={() => performAction('mark_payout_received', { payoutId: row.id, utr: utrById[row.id] ?? row.organization_utr ?? '' }, `payout-${row.id}`, `Mark ${money(row.organization_fee)} mentor share for order ${row.order_ref || row.order_id} as received?`)} className="action-btn whitespace-nowrap">{busyKey === `payout-${row.id}` ? 'Saving…' : 'Mark Payout Received'}</button>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!dashboard.payouts?.length && <p className="p-6 text-center text-sm text-muted">No Art O Adda mentor share entries have been recorded yet.</p>}
              </div>
            </section>}

            {section === 'paintings' && <section>
              <div className="mb-4"><p className="eyebrow">Collective catalogue · original works</p><h2 className="mt-1 font-display text-3xl">All Art O Adda Paintings</h2><p className="mt-1 text-xs text-muted">Review contributing artists, remaining inventory, listing status and original artwork details. Sold works remain visible for records.</p></div>
              <SegmentedToggle
                className="mb-4"
                label="Art O Adda paintings"
                value={paintingFilter}
                onChange={setPaintingFilter}
                options={paintingFilters.map(([value, label, status]) => ({
                  value,
                  label,
                  count: status ? (dashboard.paintings || []).filter((painting) => painting.status === status).length : (dashboard.paintings || []).length,
                }))}
              />
              <div className="grid gap-3 lg:grid-cols-2">
                {filteredPaintings.map((painting) => {
                  const sold = painting.status === 'Sold';
                  const listed = painting.status === 'Listed / Available';
                  const stock = Number(painting.stock_quantity || 0);
                  return (
                    <article key={painting.id} className="flex min-w-0 gap-3 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-3 sm:gap-4 sm:p-4">
                      {painting.image_url ? <img src={painting.image_url} alt={painting.title || 'Art O Adda painting'} loading="lazy" className="h-28 w-24 shrink-0 rounded-xl border border-[#e4d8c7] bg-[#E9E0D2] object-contain p-1.5 sm:h-32 sm:w-28" /> : <div className="flex h-28 w-24 shrink-0 items-center justify-center rounded-xl bg-[#eee5d9] text-[9px] text-muted sm:h-32 sm:w-28">No preview</div>}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <h3 className="font-display text-xl leading-tight">{painting.title}</h3>
                          <span className={`rounded-full px-2.5 py-1 text-[9px] font-bold uppercase ${sold ? 'bg-slate-200 text-slate-700' : listed ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>{painting.status}</span>
                        </div>
                        <p className="mt-2 text-xs text-muted">Contributing artist: <b className="text-ink">{painting.artist_name}</b></p>
                        <p className="mt-1 text-xs text-muted">{painting.medium || 'Medium not recorded'} · {painting.dimensions_display}</p>
                        <p className="mt-1 text-xs text-muted">{painting.collective_pricing_pending ? 'Awaiting your or the Host’s price and approval' : <>Price: <b className="text-ink">{money(painting.price)}</b></>}{stock > 0 ? ` · ${stock} in stock` : ' · Out of stock'}</p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {painting.collective_pricing_pending ? <CollectivePriceApproval disabled={Boolean(busyKey)} onApprove={patch => performAction('set_painting_status', { paintingId: painting.id, ...patch }, 'painting-' + painting.id)} /> : <button type="button" disabled={sold || Boolean(busyKey)} onClick={() => performAction('set_painting_status', { paintingId: painting.id, is_approved: !listed }, `painting-${painting.id}`)} className="action-btn">{busyKey === `painting-${painting.id}` ? 'Saving…' : listed ? 'Delist' : 'Relist'}</button>}
                          {!sold && <button type="button" disabled={Boolean(busyKey)} onClick={() => performAction('delete_painting', { paintingId: painting.id }, `delete-${painting.id}`, `Permanently delete the unsold painting “${painting.title}”?`)} className="action-btn danger inline-flex items-center gap-1"><Trash2 size={13} />{busyKey === `delete-${painting.id}` ? 'Deleting…' : 'Delete'}</button>}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
              {!filteredPaintings.length && <p className="rounded-2xl border border-dashed border-[#D5C5AA] p-8 text-center text-sm text-muted">No paintings match this filter.</p>}
            </section>}
            <p className="text-center text-[9px] uppercase tracking-[.18em] text-muted">Private mentor workspace · Artiste™ — The Indian Art House</p>
          </div>
        )}
      </div>
    </main>
  );
}
