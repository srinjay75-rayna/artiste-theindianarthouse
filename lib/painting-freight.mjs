export const isSurfaceCourier = row => row?.is_surface === true ||
  (row?.is_surface !== false && /\b(surface|ground|road)\b/i.test(String(row?.courier_name || '')));

// Pricing only. No order or shipment should ever inherit these addresses.
export const paintingRoute = Object.freeze({ pickup: '629702', delivery: '190001' });

export function createPaintingFreightQuote(getRatesForGroup) {
  const cache = new Map();
  const pending = new Map();
  return async function quote(parcel) {
    const { weight, length_cm, breadth_cm, height_cm, declaredValue } = parcel;
    const packed = { weight, length_cm, breadth_cm, height_cm, declaredValue };
    if (!Object.values(packed).every(n => Number.isFinite(n) && n > 0)) {
      throw new Error('Missing packed measurements or declared value.');
    }
    const key = JSON.stringify(packed);
    const cached = cache.get(key);
    if (cached?.expires > Date.now()) return cached.rate;
    if (pending.has(key)) return pending.get(key);
    const request = (async () => {
      const rates = await getRatesForGroup({
        pickupPincode: paintingRoute.pickup, package: packed,
      }, paintingRoute.delivery);
      const rate = rates.reduce((lowest, row) =>
        isSurfaceCourier(row) && Number.isInteger(row.courier_company_id) && row.courier_company_id > 0 &&
        Number.isFinite(row.rate) && row.rate > 0 ? Math.min(lowest, row.rate) : lowest, Infinity);
      if (!Number.isFinite(rate)) return null;
      if (cache.size >= 512) cache.delete(cache.keys().next().value);
      cache.set(key, { rate, expires: Date.now() + 15 * 60_000 });
      return rate;
    })();
    pending.set(key, request);
    try { return await request; } finally { pending.delete(key); }
  };
}
