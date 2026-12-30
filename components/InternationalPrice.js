'use client';

import { useEffect, useState } from 'react';
import LocalCurrencyEstimate from './LocalCurrencyEstimate';
import { Globe2 } from 'lucide-react';
import { INTERNATIONAL_USD_INR_RATE, INTERNATIONAL_ZONES, internationalExportPrice } from '@/lib/art-o-adda';

const rupees = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
const dollars = (value) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);

/** Price and air courier outside India, using the same rules as checkout. */
export default function InternationalPrice({ artworkPrice = 0, packing = 0, available = true }) {
  const [open, setOpen] = useState(false);
  const [rate, setRate] = useState(INTERNATIONAL_USD_INR_RATE);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    fetch('/api/public/exchange-rate').then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (active && Number(data?.usd_inr) > 0) setRate(Number(data.usd_inr)); }).catch(() => {});
    return () => { active = false; };
  }, [open]);

  if (!(Number(artworkPrice) > 0)) return null;
  const total = internationalExportPrice(artworkPrice).inr + Number(packing || 0);
  return (
    <div className="mt-3 rounded-xl border border-[#D5C5AA] bg-white/70">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-sm font-semibold text-[#2F4239]">
        <span className="inline-flex items-center gap-2"><Globe2 size={16} aria-hidden="true" /> Buying from outside India?</span>
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      <LocalCurrencyEstimate rupees={total} />
      {open && (available ? (
        <div className="border-t border-[#E7DCCB] px-4 pb-4 pt-3 text-sm">
          <p className="flex items-baseline justify-between gap-3"><span>International price</span><b className="text-right font-display text-2xl">{rupees(total)} <span className="font-sans text-[13px] font-normal text-[#5C5A50]">about {dollars(total / rate)}</span></b></p>
          <dl className="mt-3 grid gap-1.5 text-[13px]">
            {Object.values(INTERNATIONAL_ZONES).map((zone) => (
              <div key={zone.label} className="flex justify-between gap-3"><dt className="text-[#5C5A50]">Air courier to {zone.label}</dt><dd>{rupees(zone.rate)}</dd></div>
            ))}
          </dl>
          <p className="mt-3 text-[13px] leading-5 text-[#5C5A50]">Sent unframed in protective export packing. You pay in rupees; your bank sets the final exchange rate. Import duty, if any, is paid on arrival.</p>
        </div>
      ) : <p className="border-t border-[#E7DCCB] px-4 py-3 text-[13px] leading-5 text-[#5C5A50]">Framed works are delivered within India only. Choose the unframed presentation to order this painting abroad.</p>)}
    </div>
  );
}
