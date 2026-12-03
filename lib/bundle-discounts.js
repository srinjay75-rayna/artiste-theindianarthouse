import 'server-only';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

export function isBundleRuleActive(rule, now = new Date()) {
  if (!rule?.enabled) return false;
  const instant = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const start = rule.starts_at ? new Date(rule.starts_at).getTime() : null;
  const end = rule.ends_at ? new Date(rule.ends_at).getTime() : null;
  return Number.isFinite(instant) && (start === null || (Number.isFinite(start) && instant >= start)) && (end === null || (Number.isFinite(end) && instant <= end));
}

/** Applies one best matching offer per work category and caps every reduction at the remaining Host margin. */
export function applyCuratedBundleDiscounts(items, rules = [], now = new Date()) {
  const result = (Array.isArray(items) ? items : []).map((item) => ({ ...item }));
  const activeRules = (Array.isArray(rules) ? rules : []).filter((rule) => isBundleRuleActive(rule, now));
  for (const category of ['Photography', 'Painting']) {
    const categoryItems = result.filter((item) => category === 'Photography'
      ? item.category === 'Photography' && item.creator_role === 'Photographer'
      : item.category !== 'Photography' && item.creator_role !== 'Photographer');
    const candidates = activeRules.filter((rule) => String(rule.category) === category).map((rule) => {
      const ids = Array.isArray(rule.artwork_ids) ? rule.artwork_ids.map(String) : [];
      const eligible = categoryItems.filter((item) => !ids.length || ids.includes(String(item.id)));
      return { rule, eligible };
    }).filter(({ rule, eligible }) => eligible.length >= Number(rule.minimum_quantity || 2))
      .sort((a, b) => Number(b.rule.discount_percent || 0) - Number(a.rule.discount_percent || 0));
    const best = candidates[0];
    if (!best) continue;
    const percent = Math.max(0, Math.min(100, Number(best.rule.discount_percent || 0)));
    for (const item of best.eligible) {
      const currentPrice = money(item.price);
      const availableHostMargin = category === 'Photography'
        ? money(item.photographyPricing?.host_profit)
        : money(item.paintingPricing?.platform_fee);
      if (currentPrice <= 0 || availableHostMargin <= 0) continue;
      const amount = Math.min(money(currentPrice * percent / 100), availableHostMargin);
      if (amount <= 0) continue;
      const finalPrice = money(currentPrice - amount);
      item.price = finalPrice;
      item.bundleDiscountAmount = amount;
      item.bundleDiscountPercent = money(currentPrice > 0 ? amount / currentPrice * 100 : 0);
      item.bundleDiscountRuleId = best.rule.id;
      item.bundleDiscountName = String(best.rule.name || 'Curated bundle');
      if (category === 'Photography' && item.photographyPricing) {
        const pricing = item.photographyPricing;
        item.photographyPricing = { ...pricing, collector_price: finalPrice, host_profit: money(availableHostMargin - amount), discount_amount: money(Number(pricing.discount_amount || 0) + amount) };
      } else if (item.paintingPricing) {
        const pricing = item.paintingPricing;
        item.paintingPricing = { ...pricing, collector_price: finalPrice, platform_fee: money(availableHostMargin - amount), discount_amount: money(Number(pricing.discount_amount || 0) + amount) };
      }
    }
  }
  return result;
}
