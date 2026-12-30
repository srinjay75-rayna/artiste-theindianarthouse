'use client';

import { useEffect, useState } from 'react';

const requests = new Map();
export default function LocalCurrencyEstimate({ rupees, country = '' }) {
  const [quote, setQuote] = useState(null);
  useEffect(() => {
    let active = true;
    if (!requests.has(country)) requests.set(country,
      fetch('/api/public/display-currency?country=' + encodeURIComponent(country))
        .then(response => response.ok ? response.json() : null).catch(() => null));
    requests.get(country).then(data => { if (active) setQuote(data); });
    return () => { active = false; };
  }, [country]);
  if (!quote || quote.currency === 'INR' || !(rupees > 0)) return null;
  const formatted = new Intl.NumberFormat(undefined, { style: 'currency', currency: quote.currency }).format(rupees * quote.rate);
  return <small className="block text-xs font-normal text-muted">About {formatted} at the {quote.date} reference rate. Payment in INR.</small>;
}
