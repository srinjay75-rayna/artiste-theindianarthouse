// Coalesce cards mounted together without retaining prices across discount windows.
const pending = new Map();
let timer;
export function paintingPriceForCard(id) {
  if (!pending.has(id)) {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    pending.set(id, { resolve, promise });
    timer ??= setTimeout(flushPrices, 10);
  }
  return pending.get(id).promise;
}

async function flushPrices() {
  timer = undefined;
  const entries = [...pending];
  pending.clear();
  const batches = [];
  while (entries.length) batches.push(entries.splice(0, 10));
  async function worker() {
    while (batches.length) {
      const group = batches.shift();
      let prices = {};
      try {
        const ids = group.map(([id]) => encodeURIComponent(id)).join(',');
        const response = await fetch('/api/artwork-prices?ids=' + ids, { cache: 'no-store' });
        if (response.ok) prices = (await response.json()).prices || {};
      } catch { /* A missing price must never fall back to the artist's base price. */ }
      for (const [id, request] of group) request.resolve(prices[id] || null);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
}

export function photographyStartingPrice(data) {
  const formats = (data.master_matrix || []).flatMap(substrate => (substrate.sizes || [])
    .flatMap(size => (size.formats || []).filter(format => format.available)));
  const prices = (data.shipping_included
    ? formats.flatMap(format => Object.values(format.delivered_prices || {}))
    : (formats.length ? formats : data.prices || []).map(format => format.collector_price))
    .map(Number).filter(value => Number.isFinite(value) && value > 0);
  return prices.length ? Math.min(...prices) : null;
}
