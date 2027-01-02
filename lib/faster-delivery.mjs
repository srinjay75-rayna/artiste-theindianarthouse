import { AsyncLocalStorage } from 'node:async_hooks';
import { isSurfaceCourier } from './painting-freight.mjs';

// Scope the upgrade and its signed courier details to one checkout request.
export const fasterDelivery = new AsyncLocalStorage();

// Cap the optional upgrade per artwork and across the whole basket.
export function affordableExpress(extra, artworkPrice) {
  const amount = Math.round(extra * 100);
  return amount >= 0 && amount <= Math.min(50000, Math.floor(Math.round(artworkPrice * 100) / 10));
}

// A carrier brand containing "Express", an air flag or a high price alone
// does not establish that the carrier is offering an Express service.
export function expressOnly(rows) {
  return rows.length > 0 && rows.every(row => {
    const name = String(row.courier_name || '').replace(/[_-]+/g, ' ');
    if (isSurfaceCourier(row) || /\b(standard|economy|surface|ground|road)\b/i.test(name)) return false;
    return /^express$/i.test(name.trim()) ||
      /\b(air express|express air|express delivery|express service|priority express)\b/i.test(name);
  });
}

export function days(row) {
  const match = /^(\d{1,2})(?:\s*days?)?$/i.exec(String(row.estimated_delivery_days || row.etd || '').trim());
  return Number(match?.[1]) || null;
}

export function upgradeOption(rows, standard, reserve, rounding) {
  const baseline = days(standard);
  if (!baseline) return null;
  const courier = rows.filter(row => row.delivery_mode === 'shiprocket' &&
    Number.isInteger(row.courier_company_id) && row.courier_company_id > 0 &&
    row.courier_company_id !== standard.courier_company_id &&
    Number.isFinite(row.rate) && row.rate > 0 && days(row) && days(row) < baseline)
    .sort((a, b) => a.rate - b.rate || days(a) - days(b) || a.courier_company_id - b.courier_company_id)[0];
  if (!courier) return null;
  const paise = amount => Math.round(Number(amount) * 100);
  const extra = Math.max(0, paise(courier.rate) - paise(reserve) - paise(rounding));
  return { courier, extra: extra / 100, days: days(courier) };
}
