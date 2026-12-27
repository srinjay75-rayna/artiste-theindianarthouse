'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { hostFetch } from '@/lib/host-fetch';

const emptyForm = { headline: '', note: '', lead_painting_id: '', is_published: true };

function formFrom(edit) {
  return edit ? {
    headline: edit.host_headline || '',
    note: edit.host_note || '',
    lead_painting_id: edit.host_lead_painting_id || '',
    is_published: edit.is_published !== false,
  } : emptyForm;
}

export default function HostWeeklyJournalPanel({ paintings = [], refreshKey = 0 }) {
  const [journal, setJournal] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState('load');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const receive = useCallback((data) => {
    setJournal(data);
    setForm(formFrom(data.edit));
  }, []);

  useEffect(() => {
    let active = true;
    setBusy('load');
    setError('');
    hostFetch('/api/journal/weekly?host=1', { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Could not load the Weekly Journal.');
        if (active) receive(data);
      })
      .catch((loadError) => { if (active) setError(loadError.message); })
      .finally(() => { if (active) setBusy(''); });
    return () => { active = false; };
  }, [receive, refreshKey]);

  async function send(action, payload = {}) {
    if (busy) return;
    setBusy(action);
    setError('');
    setNotice('');
    try {
      const response = await hostFetch('/api/journal/weekly', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'The Journal could not be updated.');
      receive(data);
      setNotice(data.message || 'Saved.');
    } catch (sendError) {
      setError(sendError.message);
    } finally {
      setBusy('');
    }
  }

  const issue = journal?.issue;
  const archiveReady = journal?.archive_ready !== false;
  const available = paintings.filter((painting) => painting.is_approved === true && painting.is_sold !== true && Number(painting.stock_quantity ?? 1) > 0);
  const locked = Boolean(busy) || !journal || !archiveReady;

  return (
    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl">Weekly Journal</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">A new issue publishes itself every Monday from the live gallery. Everything below is optional.</p>
        </div>
        <a href="/journal" target="_blank" rel="noreferrer" className="studio-pill">Open the Journal <ExternalLink size={14} aria-hidden="true" /></a>
      </div>

      {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {journal && !archiveReady && <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm leading-6 text-amber-900">The Journal is live. To keep past issues and edit this one, run <b>schema-v61-weekly-journal.sql</b> once in the Supabase SQL editor.</p>}
      {!journal && !error && <p className="mt-5 text-sm text-muted">Loading this week’s issue…</p>}

      {journal && (
        <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,.85fr)_minmax(0,1fr)]">
          <div className="rounded-2xl border border-[#D5C5AA] bg-white/70 p-4">
            {issue ? (
              <>
                <p className="text-[13px] font-semibold text-[#8A672E]">No. {issue.number} · Week of {issue.week_label}{journal.edit?.is_published === false ? ' · Hidden' : ''}</p>
                <p className="mt-1 font-display text-2xl leading-tight">{issue.headline}</p>
                <p className="mt-2 text-sm leading-6 text-muted">{issue.intro}</p>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted">Lead artwork</dt><dd>{issue.lead?.title || 'None'}</dd>
                  <dt className="text-muted">New works</dt><dd>{issue.new_works.length + (issue.lead_is_new ? 1 : 0)}</dd>
                  <dt className="text-muted">New artists</dt><dd>{issue.artists.length}</dd>
                  <dt className="text-muted">Art O Adda</dt><dd>{issue.art_o_adda_works.length}</dd>
                </dl>
              </>
            ) : <p className="text-sm text-muted">The first issue appears once an approved artwork is available.</p>}
            <button type="button" className="studio-pill mt-4" disabled={locked} onClick={() => send('recurate')}><RefreshCw size={14} className={busy === 'recurate' ? 'animate-spin' : ''} aria-hidden="true" /> {busy === 'recurate' ? 'Curating…' : 'Curate again'}</button>
          </div>

          <form className="grid content-start gap-3" onSubmit={(event) => { event.preventDefault(); send('save', form); }}>
            <label className="label">Your headline
              <input className="field mt-1" maxLength={140} disabled={locked} value={form.headline} onChange={(event) => setForm((current) => ({ ...current, headline: event.target.value }))} placeholder="Leave blank to use the automatic headline" />
            </label>
            <label className="label">Note from the Host
              <textarea className="field mt-1 min-h-24" maxLength={700} disabled={locked} value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} placeholder="A few words to collectors (optional)" />
            </label>
            <label className="label">Lead artwork
              <select className="field mt-1" disabled={locked} value={form.lead_painting_id} onChange={(event) => setForm((current) => ({ ...current, lead_painting_id: event.target.value }))}>
                <option value="">Chosen automatically</option>
                {available.map((painting) => <option key={painting.id} value={painting.id}>{painting.title} · {painting.artist_name || 'Artiste™ Studio'}</option>)}
              </select>
            </label>
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="h-5 w-5 accent-[#2F4239]" disabled={locked} checked={form.is_published} onChange={(event) => setForm((current) => ({ ...current, is_published: event.target.checked }))} />
              Show this week’s issue to collectors
            </label>
            <button className="btn-primary justify-self-start" disabled={locked}>{busy === 'save' ? 'Saving…' : 'Save changes'}</button>
          </form>
        </div>
      )}
    </section>
  );
}
