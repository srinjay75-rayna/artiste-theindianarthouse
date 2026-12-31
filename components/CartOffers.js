'use client';

import { useState } from 'react';
import { offerProgress } from '@/lib/offer-progress.mjs';

export default function CartOffers({ offers, cart, paintings, selectedId, select, open, applied }) {
  const [expanded, setExpanded] = useState('');
  return offers.map(offer => {
    const buy = offer.qualifying_artwork_ids;
    const rewards = offer.reward_artwork_ids;
    const anchor = cart.find(item => buy.includes(item.id));
    if (!anchor) return null;
    const selected = selectedId === offer.id;
    const bundle = offer.offer_type === 'buy_x_get_y';
    const progress = bundle && offerProgress(offer, cart);
    const eligible = paintings.filter(item => !item.is_unavailable && !item.is_sold && Number(item.stock_quantity ?? 1) > 0
      && (!offer.same_artist_and_pickup_only || !bundle || item.artist_id === anchor.artist_id)
      && !cart.some(row => row.id === item.id)
      && (buy.includes(item.id) || (bundle && rewards.includes(item.id))));
    return <section key={offer.id} className="mb-3 rounded-xl border border-[#B88746]/45 bg-[#F9F4EA] p-3 text-xs text-[#2F4239]">
      <h4 className="font-semibold">{offer.name}</h4>
      <p className="mt-1">{bundle ? `Buy ${offer.buy_quantity}, get ${offer.reward_quantity} free`
        : offer.discount_rupees > 0 ? `₹${offer.discount_rupees} off` : `${offer.discount_percent}% off`}</p>
      {bundle && <p className="my-2" aria-live="polite">
        Purchases {progress.bought}/{offer.buy_quantity} · Rewards {progress.earned}/{offer.reward_quantity}
        {progress.unrelated > 0 ? ' · Check out unrelated products separately.'
          : progress.cycles > 0 && selected && applied ? ` · Applied to ${progress.cycles * offer.reward_quantity} reward(s)` : ''}
      </p>}
      <div className="mt-2 flex flex-wrap gap-3">
        <button type="button" className="btn-secondary" aria-expanded={expanded === offer.id}
          onClick={() => {
            if (expanded === offer.id) { setExpanded(''); return; }
            setExpanded(offer.id);
            if (bundle) select(offer.id);
          }}>{expanded === offer.id ? 'Hide eligible products' : 'Select eligible products'}</button>
        {selected ? <button type="button" className="underline" onClick={() => { select(''); setExpanded(''); }}>Remove offer</button>
          : (!bundle || progress.cycles > 0) && <button type="button" className="underline" onClick={() => select(offer.id)}>Apply offer</button>}
      </div>
      {expanded === offer.id && <div className="mt-2 max-h-64 overflow-y-auto">
        {bundle && <p className="mb-2">Choose each work and add it to your cart. The lowest-priced eligible rewards are free. Each copy counts once.</p>}
        {eligible.map(item => <button type="button" key={item.id} onClick={() => open(item)}
          className="flex w-full items-center justify-between gap-2 border-t border-[#D5C5AA] py-3 text-left">
          <span>{item.title}<small className="block">{item.artist_name}</small></span>
          <b>{!bundle ? 'Eligible' : !buy.includes(item.id) ? 'Reward' : rewards.includes(item.id) ? 'Buy or reward' : 'Buy'}</b>
        </button>)}
        {!eligible.length && <p>All available eligible works are in your cart. You can adjust quantities where stock permits.</p>}
      </div>}
    </section>;
  });
}
