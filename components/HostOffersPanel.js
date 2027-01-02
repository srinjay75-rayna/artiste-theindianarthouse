'use client';

import ArtworkPicker from './ArtworkPicker';
import { ArrowUpRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';

const empty = { name: '', offer_type: 'discount', discount_percent: '', discount_rupees: '', buy_quantity: 1, reward_quantity: 1, qualifying_artwork_ids: [], reward_artwork_ids: [], same_artist_and_pickup_only: true, allow_stacking: false, minimum_artist_pool_rupees: 0, minimum_host_pool_rupees: 0, maximum_redemptions: '', starts_at: '', ends_at: '' };
const localDate = (value) => value ? new Date(new Date(value).getTime() + 330 * 60000).toISOString().slice(0, 16) : '';

export default function HostOffersPanel({ paintings = [] }) {
  const [reserve, setReserve] = useState(null);
  const [offers, setOffers] = useState([]);
  const [checkoutMissing, setCheckoutMissing] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [draft, setDraft] = useState(empty);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const load = async () => {
    const response = await hostFetch('/api/owner/offers', { cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Could not load offers. Apply the Phase 1 migration before editing drafts.');
    setReserve(body.reserveBalance);
    setOffers(body.offers || []);
    setCheckoutMissing(body.checkoutMissing || []);
  };
  useEffect(() => { load().catch((error) => setMessage(error.message)); }, []);
  const patch = (key, value) => {
    setDirty(true);
    setDraft(current => ({ ...current, [key]: value,
      ...(key === 'discount_percent' && value ? { discount_rupees: '' } : key === 'discount_rupees' && value ? { discount_percent: '' } : {}),
      ...(key === 'offer_type' ? { discount_percent: '', discount_rupees: '', reward_artwork_ids: [], allow_stacking: false, buy_quantity: 1, reward_quantity: 1 } : {}) }));
  };
  const submit = async (action = 'save') => {
    setLoading(true);
    setMessage('');
    try {
      const response = await hostFetch('/api/owner/offers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft, action, enabled: false }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not save the offer.');
      setDraft(empty); setDirty(false); window.localStorage.setItem('artiste:prices', String(Date.now()));
      await load();
      setMessage(action === 'activate' ? 'Offer activated.' : action === 'stop' ? 'Offer stopped.' : 'Draft saved. Artists must approve these terms before you activate the offer.');
    } catch (error) { setMessage(error.message); }
    finally { setLoading(false); }
  };
  const works = paintings.filter(work => work.id);
  const bogo = draft.offer_type === 'buy_x_get_y';
  return <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 text-[#263E34] md:p-8">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="eyebrow">Collaborative offers</p>
        <h2 className="mt-1 font-display text-3xl">{draft.id ? 'Edit offer' : 'Create an offer'}</h2>
        <p className="mt-2 text-sm text-muted">Save a draft, collect artist approvals, then activate it here.</p></div>
      {reserve !== null && <div className="rounded-xl bg-[#2F4239] px-5 py-3 text-[#F9F4EA]"><small>Shipping reserve</small><p className="font-display text-2xl">₹{Number(reserve).toLocaleString('en-IN')}</p></div>}
    </div>
    {checkoutMissing.length > 0 && <p role="status" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">Offer activation is unavailable until the Host configures: {checkoutMissing.join(', ')}.</p>}
    {message && <p role="status" className="mt-3 rounded-lg bg-white p-3 text-sm">{message}</p>}
    <h3 className="mt-6 border-t border-[#D5C5AA] pt-5 font-display text-2xl">1. Offer details</h3>
    <div className="mt-3 grid gap-4 md:grid-cols-2">
      <label className="label">Offer name<input className="field mt-2 w-full" value={draft.name} onChange={(event) => patch('name', event.target.value)}/></label>
      <label className="label">Offer type<select className="field mt-2 w-full" value={draft.offer_type} onChange={(event) => patch('offer_type', event.target.value)}><option value="discount">Percentage or fixed amount</option><option value="buy_x_get_y">Buy X Get Y free</option></select></label>
      {draft.offer_type === 'discount' ? <><label className="label">Percentage discount (%)<input className="field mt-2 w-full" type="number" min="0" max="100" step="0.01" value={draft.discount_percent} onChange={(event) => patch('discount_percent', event.target.value)}/></label><label className="label">Or fixed amount (₹)<input className="field mt-2 w-full" type="number" min="0" step="0.01" value={draft.discount_rupees} onChange={(event) => patch('discount_rupees', event.target.value)}/></label></> : <><label className="label">Buy quantity<input className="field mt-2 w-full" type="number" min="1" max="20" value={draft.buy_quantity} onChange={(event) => patch('buy_quantity', Number(event.target.value))}/></label><label className="label">Free reward quantity<input className="field mt-2 w-full" type="number" min="1" max="20" value={draft.reward_quantity} onChange={(event) => patch('reward_quantity', Number(event.target.value))}/></label></>}
      <label className="label">Starts (IST)<input className="field mt-2 w-full" type="datetime-local" value={draft.starts_at} onChange={(event) => patch('starts_at', event.target.value)}/></label>
      <label className="label">Ends (IST)<input className="field mt-2 w-full" type="datetime-local" value={draft.ends_at} onChange={(event) => patch('ends_at', event.target.value)}/></label>
    </div>
    <details className="mt-4 rounded-xl border border-[#D5C5AA] p-4"><summary className="cursor-pointer text-sm font-semibold">Limits, minimum payouts and pickup rules</summary><div className="mt-3 grid gap-4 md:grid-cols-3">
      <label className="label">Maximum redemptions<input className="field mt-2 w-full" type="number" min="1" value={draft.maximum_redemptions} onChange={(event) => patch('maximum_redemptions', event.target.value)}/></label>
      <label className="label">Minimum artist net pool (₹)<input className="field mt-2 w-full" type="number" min="0" step="0.01" value={draft.minimum_artist_pool_rupees} onChange={(event) => patch('minimum_artist_pool_rupees', event.target.value)}/></label>
      <label className="label">Minimum Host order pool (₹)<input className="field mt-2 w-full" type="number" min="0" step="0.01" value={draft.minimum_host_pool_rupees} onChange={(event) => patch('minimum_host_pool_rupees', event.target.value)}/></label>
    </div>
    <div className="mt-3 flex flex-wrap gap-4 text-xs">{draft.offer_type === 'buy_x_get_y' ? <p>Buy X Get Y applies to eligible works even when another discount is active.</p> : <label><input type="checkbox" checked={draft.allow_stacking} onChange={(event) => patch('allow_stacking', event.target.checked)}/> Apply on top of product discounts and other eligible offers</label>}<label><input type="checkbox" checked={draft.same_artist_and_pickup_only} onChange={(event) => patch('same_artist_and_pickup_only', event.target.checked)}/> Same artist and pickup only</label></div></details>
    {draft.offer_type === 'buy_x_get_y' && <p className="mt-3 text-xs">Buy and reward quantities can differ. Together they must fit within 20 items. Each copy counts once.</p>}
    <h3 className="mt-6 border-t border-[#D5C5AA] pt-5 font-display text-2xl">2. Choose artwork</h3>
    <div className={bogo ? 'mt-4 grid gap-4 md:grid-cols-2' : 'mt-4'}>
      <ArtworkPicker multiple works={works} label={bogo ? 'Buy' : 'Eligible works'} value={draft.qualifying_artwork_ids} onChange={ids => patch('qualifying_artwork_ids', ids)} />
      {bogo && <ArtworkPicker multiple works={works} label="Get free" value={draft.reward_artwork_ids} onChange={ids => patch('reward_artwork_ids', ids)} />}
    </div>
    <div className="mt-6 rounded-xl bg-[#E9E1CF] p-4 text-sm" aria-live="polite">
      <b>{draft.name || 'Offer preview'}</b> · {bogo ? 'Buy ' + draft.buy_quantity + ' and get ' + draft.reward_quantity + ' free' : draft.discount_rupees ? '₹' + draft.discount_rupees + ' off' : (draft.discount_percent || 0) + '% off'} · {draft.qualifying_artwork_ids.length} qualifying works
    </div>
    {dirty && draft.id && <p className="mt-2 text-xs">Save the new terms and obtain fresh artist approval before activation.</p>}
    <div className="mt-4 flex flex-wrap gap-2"><button type="button" className="house-action" disabled={loading} onClick={() => submit('save')}>Save draft <ArrowUpRight size={15}/></button>{draft.id && <button type="button" className="house-action" disabled={loading || dirty || checkoutMissing.length > 0} onClick={() => submit('activate')}>Activate accepted offer <ArrowUpRight size={15}/></button>}{draft.id && <button type="button" className="house-action" disabled={loading} onClick={() => submit('stop')}>Stop offer <ArrowUpRight size={15}/></button>}</div>
    <h3 className="mt-8 font-display text-2xl">Saved offers</h3>
    {!offers.length && <p className="mt-2 text-sm">Your saved drafts will appear here.</p>}
    <div className="mt-3 space-y-2">{offers.map((offer) => <div key={offer.id} className="flex items-center justify-between gap-3 rounded-lg border bg-white p-3 text-xs"><span>{offer.name} · {offer.offer_type === 'buy_x_get_y' ? `Buy ${offer.buy_quantity} Get ${offer.reward_quantity}` : offer.discount_rupees > 0 ? `₹${offer.discount_rupees} off` : `${offer.discount_percent}% off`} · {offer.enabled ? 'ON' : 'OFF'}</span><button type="button" className="house-action" onClick={() => { setDirty(false); setDraft({ ...empty, ...offer, starts_at: localDate(offer.starts_at), ends_at: localDate(offer.ends_at) }); }}>Edit <ArrowUpRight size={15}/></button></div>)}</div>
  </section>;
}
