import { allocateProRata } from './inclusive-order-economics.mjs';

const paise = value => Math.round(Number(value) * 100);

export function freezeParcelAccounts(shipments, items, snapshot) {
  const totals = shipments.map(shipment => shipment.items.reduce((sum, item) => sum + paise(item.price), 0));
  const fees = allocateProRata(snapshot.gateway_provision_rupees, totals);
  const other = allocateProRata(snapshot.other_direct_costs_rupees, totals);
  const accounts = shipments.map((shipment, index) => ({
    group_key: shipment.group_key, customer_allocation_rupees: totals[index] / 100,
    artist: 0, lab: 0, mentor: 0, courier: shipment.shipping_amount,
    gateway: fees[index], other: other[index], reserve: 0, artists: [],
  }));
  for (const item of items) {
    const entries = shipments.flatMap((shipment, index) => shipment.items.filter(row => row.id === item.id)
      .map(row => ({ index, price: row.price })));
    const weights = entries.map(entry => entry.price);
    const payouts = allocateProRata(item.artist_payout, weights);
    const mentors = allocateProRata(item.organization_fee, weights);
    const lab = allocateProRata(item.photography_lab_cost || 0, weights);
    entries.forEach(({ index }, i) => {
      const account = accounts[index];
      account.artist = (paise(account.artist) + paise(payouts[i])) / 100;
      account.lab = (paise(account.lab) + paise(lab[i])) / 100;
      account.mentor = (paise(account.mentor) + paise(mentors[i])) / 100;
      account.artists.push({ artist_id: item.artist_id, artist: payouts[i], mentor: mentors[i] });
    });
  }
  accounts.forEach((account, index) => {
    const parcel = snapshot.shipment_allocation[index];
    if (parcel?.allowance_rupees != null) account.reserve = (paise(parcel.allowance_rupees) - paise(account.courier)) / 100;
    account.host = (totals[index] - ['artist','mentor','lab','courier','other','gateway','reserve'].reduce((sum, key) => sum + paise(account[key]), 0)) / 100;
  });
  return accounts;
}

export function inclusiveRefundPaise(accounts, groupKeys) {
  const keys = new Set(groupKeys);
  const selected = accounts.filter(account => keys.has(account.group_key));
  if (selected.length !== keys.size || !keys.size) throw new Error('Missing frozen parcel refund allocation.');
  const total = selected.reduce((sum, account) => sum + paise(account.customer_allocation_rupees), 0);
  if (!Number.isSafeInteger(total) || total <= 0) throw new Error('Invalid frozen parcel refund allocation.');
  return total;
}
