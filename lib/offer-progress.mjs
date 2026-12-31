// An item in both lists may fill either role, never both in one purchase.
export function offerProgress(offer, items) {
  const buy = new Set(offer.qualifying_artwork_ids);
  const gift = new Set(offer.reward_artwork_ids);
  let paid = 0, rewards = 0, shared = 0, unrelated = 0;
  for (const item of items) {
    const quantity = Number(item.quantity ?? 1);
    if (buy.has(item.id) && gift.has(item.id)) shared += quantity;
    else if (buy.has(item.id)) paid += quantity;
    else if (gift.has(item.id)) rewards += quantity;
    else unrelated += quantity;
  }
  const x = Number(offer.buy_quantity), y = Number(offer.reward_quantity);
  const cycles = Math.min(Math.floor((paid + shared) / x), Math.floor((rewards + shared) / y),
    Math.floor((paid + rewards + shared) / (x + y)));
  const bought = Math.min(x, paid + shared);
  const earned = Math.min(y, rewards + shared - Math.max(0, bought - paid));
  return { cycles, bought, earned, unrelated };
}
