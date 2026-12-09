import 'server-only';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

export function isBundleRuleActive(rule, now = new Date()) {
  if (!rule?.enabled) return false;
  const instant = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const start = rule.starts_at ? new Date(rule.starts_at).getTime() : null;
  const end = rule.ends_at ? new Date(rule.ends_at).getTime() : null;
  return Number.isFinite(instant)
    && (start === null || (Number.isFinite(start) && instant >= start))
    && (end === null || (Number.isFinite(end) && instant <= end));
}

/**
 * Applies one best matching offer per category. Every discount is capped at
 * the remaining Host margin, leaving the creator's guaranteed payout intact.
 * A live bundle_only rule also prevents one of its works from being purchased
 * outside a qualifying group.
 */
export function applyCuratedBundleDiscounts(items, rules = [], now = new Date()) {
  const result = (Array.isArray(items) ? items : []).map((item) => ({ ...item }));
  const allRules = Array.isArray(rules) ? rules : [];
  const activeRules = allRules.filter((rule) => isBundleRuleActive(rule, now));

  for (const category of ['Photography', 'Painting']) {
    const categoryItems = result.filter((item) => category === 'Photography'
      ? item.category === 'Photography' && item.creator_role === 'Photographer'
      : item.category !== 'Photography' && item.creator_role !== 'Photographer');
    if (!categoryItems.length) continue;

    const categoryRules = activeRules.filter((rule) => String(rule.category) === category);
    const candidates = categoryRules.map((rule) => {
      const ids = Array.isArray(rule.artwork_ids) ? rule.artwork_ids.map(String) : [];
      const eligible = categoryItems.filter((item) => !ids.length || ids.includes(String(item.id)));
      return { rule, eligible };
    });

    for (const candidate of candidates.filter(({ rule }) => rule.availability_mode === 'bundle_only')) {
      const minimum = Number(candidate.rule.minimum_quantity || 2);
      if (candidate.eligible.length > 0 && candidate.eligible.length < minimum) {
        const title = candidate.eligible[0]?.title || 'A selected artwork';
        throw new Error(`“${title}” is available only through the “${String(candidate.rule.name || 'Curated Bundle')}” offer. Add at least ${minimum} eligible works to continue.`);
      }
    }

    const qualified = candidates.filter(({ rule, eligible }) => eligible.length >= Number(rule.minimum_quantity || 2));
    const best = qualified.sort((a, b) => Number(b.rule.discount_percent || 0) - Number(a.rule.discount_percent || 0))[0];
    if (!best) continue;

    const percent = Math.max(0, Math.min(100, Number(best.rule.discount_percent || 0)));
    for (const item of best.eligible) {
      const selfPackingCost = category === 'Painting' ? money(item.self_packing_cost || 0) : 0;
      const currentPrice = category === 'Painting'
        ? money(item.paintingPricing?.collector_price ?? (Number(item.price) - selfPackingCost))
        : money(item.price);
      const availableHostMargin = category === 'Photography'
        ? money(item.photographyPricing?.host_profit)
        : money(item.paintingPricing?.platform_fee);
      if (currentPrice <= 0 || availableHostMargin <= 0) continue;
      const amount = Math.min(money(currentPrice * percent / 100), availableHostMargin);
      if (amount <= 0) continue;
      const finalPrice = money(currentPrice - amount);
      item.price = category === 'Painting' ? money(finalPrice + selfPackingCost) : finalPrice;
      item.bundleDiscountAmount = amount;
      item.bundleDiscountPercent = money(currentPrice > 0 ? amount / currentPrice * 100 : 0);
      item.bundleDiscountRuleId = best.rule.id;
      item.bundleDiscountName = String(best.rule.name || 'Curated bundle');
      if (category === 'Photography' && item.photographyPricing) {
        const pricing = item.photographyPricing;
        item.photographyPricing = {
          ...pricing,
          collector_price: finalPrice,
          host_profit: money(availableHostMargin - amount),
          discount_amount: money(Number(pricing.discount_amount || 0) + amount),
        };
      } else if (item.paintingPricing) {
        const pricing = item.paintingPricing;
        item.paintingPricing = {
          ...pricing,
          collector_price: finalPrice,
          platform_fee: money(availableHostMargin - amount),
          discount_amount: money(Number(pricing.discount_amount || 0) + amount),
        };
      }
    }
  }

  return result;
}
