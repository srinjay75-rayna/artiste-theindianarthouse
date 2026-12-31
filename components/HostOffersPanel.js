'use client';

import { useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';

const empty = { name: '', offer_type: 'discount', discount_percent: '', discount_rupees: '', buy_quantity: 1, reward_quantity: 1, qualifying_artwork_ids: [], reward_artwork_ids: [], same_artist_and_pickup_only: true, allow_stacking: false, minimum_artist_pool_rupees: 0, minimum_host_pool_rupees: 0, maximum_redemptions: '', starts_at: '', ends_at: '' };
const toggle = (values, id) => values.includes(id) ? values.filter((value) => value !== id) : [...values, id];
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
      ...(key === 'offer_type' ? { discount_percent: '', discount_rupees: '', reward_artwork_ids: [], allow_stacking: false, buy_quantity: 1, reward_quantity: 1 } : {}) }));
  };
  const submit = async (action = 'save') => {
    setLoading(true);
    setMessage('');
    try {
      const response = await hostFetch('/api/owner/offers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft, action, enabled: false }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not save the offer.');
      setDraft(empty); setDirty(false);
      await load();
      setMessage(action === 'activate' ? 'Offer activated.' : action === 'stop' ? 'Offer stopped.' : 'Offer saved OFF. Activation waits for verified costs, payout previews and artist opt-ins.');
    } catch (error) { setMessage(error.message); }
    finally { setLoading(false); }
  };
  const works = paintings.filter((painting) => painting.id && (painting.category === 'Photography' || painting.category === 'Painting' || !painting.category));
  return <section className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
    <h2 className="font-display text-xl">Offers</h2>
    <p className="mt-1 text-xs text-muted">Choose exact qualifying and free works, then set the Buy X Get Y quantities. Activation requires verified checkout costs and participating artist approvals.</p>
    {checkoutMissing.length > 0 && <p role="status" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">Offer activation is unavailable until the Host configures: {checkoutMissing.join(', ')}.</p>}
    {reserve !== null && <p className="mt-3 text-sm">Host logistics reserve ? INR {Number(reserve).toLocaleString('en-IN')}</p>}
    {message && <p role="status" className="mt-3 rounded-lg bg-white p-3 text-sm">{message}</p>}
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      <label className="text-xs">Offer name<input className="input mt-1 w-full" value={draft.name} onChange={(event) => patch('name', event.target.value)}/></label>
      <label className="text-xs">Offer type<select className="input mt-1 w-full" value={draft.offer_type} onChange={(event) => patch('offer_type', event.target.value)}><option value="discount">Ordinary discount</option><option value="buy_x_get_y">Buy X Get Y free</option></select></label>
      {draft.offer_type === 'discount' ? <><label className="text-xs">Percentage discount<input className="input mt-1 w-full" type="number" min="0" max="100" step="0.01" value={draft.discount_percent} onChange={(event) => patch('discount_percent', event.target.value)}/></label><label className="text-xs">Fixed rupee discount<input className="input mt-1 w-full" type="number" min="0" step="0.01" value={draft.discount_rupees} onChange={(event) => patch('discount_rupees', event.target.value)}/></label></> : <><label className="text-xs">Buy quantity<input className="input mt-1 w-full" type="number" min="1" max="20" value={draft.buy_quantity} onChange={(event) => patch('buy_quantity', Number(event.target.value))}/></label><label className="text-xs">Free reward quantity<input className="input mt-1 w-full" type="number" min="1" max="20" value={draft.reward_quantity} onChange={(event) => patch('reward_quantity', Number(event.target.value))}/></label></>}
      <label className="text-xs">Starts<input className="input mt-1 w-full" type="datetime-local" value={draft.starts_at} onChange={(event) => patch('starts_at', event.target.value)}/></label>
      <label className="text-xs">Ends<input className="input mt-1 w-full" type="datetime-local" value={draft.ends_at} onChange={(event) => patch('ends_at', event.target.value)}/></label>
      <label className="text-xs">Maximum redemptions<input className="input mt-1 w-full" type="number" min="1" value={draft.maximum_redemptions} onChange={(event) => patch('maximum_redemptions', event.target.value)}/></label>
      <label className="text-xs">Minimum artist net pool (₹)<input className="input mt-1 w-full" type="number" min="0" step="0.01" value={draft.minimum_artist_pool_rupees} onChange={(event) => patch('minimum_artist_pool_rupees', event.target.value)}/></label>
      <label className="text-xs">Minimum Host order pool (₹)<input className="input mt-1 w-full" type="number" min="0" step="0.01" value={draft.minimum_host_pool_rupees} onChange={(event) => patch('minimum_host_pool_rupees', event.target.value)}/></label>
    </div>
    <div className="mt-3 flex flex-wrap gap-4 text-xs">{draft.offer_type === 'buy_x_get_y' ? <p>Buy X Get Y applies to eligible works even when another discount is active.</p> : <label><input type="checkbox" checked={draft.allow_stacking} onChange={(event) => patch('allow_stacking', event.target.checked)}/> Apply on top of product discounts and other eligible offers</label>}<label><input type="checkbox" checked={draft.same_artist_and_pickup_only} onChange={(event) => patch('same_artist_and_pickup_only', event.target.checked)}/> Same artist and pickup only</label></div>
    {draft.offer_type === 'buy_x_get_y' && <p className="mt-3 text-xs">Buy and reward quantities can differ. Together they must fit within 20 items. Each copy counts once.</p>}
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      {['qualifying_artwork_ids', ...(draft.offer_type === 'buy_x_get_y' ? ['reward_artwork_ids'] : [])].map(key => {
        const available = works.filter(work => work.is_approved !== false && !work.is_sold && Number(work.stock_quantity ?? 1) > 0);
        return <fieldset key={key} className="max-h-64 overflow-y-auto rounded-lg border bg-white p-3">
          <legend className="text-xs font-bold">{key === 'qualifying_artwork_ids' ? 'Qualifying works' : 'Reward works'} ({draft[key].length})</legend>
          <div className="flex gap-4 pb-2 text-xs underline">
            <button type="button" onClick={() => patch(key, available.map(work => work.id))}>Select all available</button>
            <button type="button" onClick={() => patch(key, [])}>Clear selection</button>
          </div>
          {works.map(work => <label key={work.id} className="block py-1 text-xs">
            <input type="checkbox" disabled={!available.includes(work) && !draft[key].includes(work.id)} checked={draft[key].includes(work.id)}
              onChange={() => patch(key, toggle(draft[key], work.id))}/> {work.title} - {work.artist_name || work.category}
          </label>)}
        </fieldset>;
      })}
    </div>
    {dirty && draft.id && <p className="mt-2 text-xs">Save the new terms and obtain fresh artist approval before activation.</p>}
    <div className="mt-4 flex gap-2"><button type="button" className="btn-primary" disabled={loading} onClick={() => submit('save')}>Save OFF draft</button>{draft.id && <button type="button" className="btn-secondary" disabled={loading || dirty || checkoutMissing.length > 0} onClick={() => submit('activate')}>Activate accepted offer</button>}{draft.id && <button type="button" className="btn-secondary" disabled={loading} onClick={() => submit('stop')}>Stop offer</button>}</div>
    <div className="mt-5 space-y-2">{offers.map((offer) => <div key={offer.id} className="flex items-center justify-between gap-3 rounded-lg border bg-white p-3 text-xs"><span>{offer.name} · {offer.offer_type === 'buy_x_get_y' ? `Buy ${offer.buy_quantity} Get ${offer.reward_quantity}` : offer.discount_rupees > 0 ? `₹${offer.discount_rupees} off` : `${offer.discount_percent}% off`} · {offer.enabled ? 'ON' : 'OFF'}</span><button type="button" className="underline" onClick={() => { setDirty(false); setDraft({ ...empty, ...offer, starts_at: localDate(offer.starts_at), ends_at: localDate(offer.ends_at) }); }}>Edit</button></div>)}</div>
  </section>;
}
