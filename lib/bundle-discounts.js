import 'server-only';
import { splitPaintingNetPrice } from '@/lib/painting-commerce';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

export function isBundleRuleActive(rule, now = new Date()) {
  if (rule?.enabled !== true) return false;
  const instant = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const start = rule.starts_at ? new Date(rule.starts_at).getTime() : null;
  const end = rule.ends_at ? new Date(rule.ends_at).getTime() : null;
  return Number.isFinite(instant)
    && (start === null || (Number.isFinite(start) && instant >= start))
    && (end === null || (Number.isFinite(end) && instant <= end));
}

export function isBundleArtworkEligible(item, rule) {
  if (!item || !rule) return false;
  const photography = String(rule.category) === 'Photography';
  const itemIsPhotography = item.category === 'Photography' && item.creator_role === 'Photographer';
  const itemIsPainting = item.category !== 'Photography' && item.creator_role !== 'Photographer';
  if (photography ? !itemIsPhotography : !itemIsPainting) return false;
  const ids = Array.isArray(rule.artwork_ids) ? rule.artwork_ids.map(String) : [];
  return ids.length === 0 || ids.includes(String(item.id));
}

export function serializeActiveBundleOffer(rule) {
  if (!rule) return null;
  return {
    id: String(rule.id || ''),
    name: String(rule.name || 'Curatorial Bundle'),
    category: rule.category === 'Photography' ? 'Photography' : 'Painting',
    minimum_quantity: Math.max(2, Number(rule.minimum_quantity || 2)),
    discount_percent: Math.max(0, Math.min(100, Number(rule.discount_percent || 0))),
    starts_at: rule.starts_at || null,
    ends_at: rule.ends_at || null,
    artwork_ids: Array.isArray(rule.artwork_ids) ? rule.artwork_ids.map(String) : [],
    availability_mode: rule.availability_mode === 'bundle_only' ? 'bundle_only' : 'individual_and_bundle',
  };
}

export function getBundleOfferProgress(items = [], rules = [], now = new Date()) {
  const cartItems = Array.isArray(items) ? items : [];
  return (Array.isArray(rules) ? rules : [])
    .filter((rule) => isBundleRuleActive(rule, now))
    .map((rule) => {
      const eligible = cartItems.filter((item) => isBundleArtworkEligible(item, rule));
      const minimum = Math.max(2, Number(rule.minimum_quantity || 2));
      const current = eligible.length;
      return {
        ...serializeActiveBundleOffer(rule),
        current_quantity: current,
        remaining_quantity: Math.max(0, minimum - current),
        applied: current >= minimum,
      };
    });
}

/**
 * Applies one best matching offer per category. Painting bundle discounts
 * reduce the artwork price before the agreed Artist / Platform split is
 * recalculated. Photography retains its existing fixed-payout / Host-margin
 * handling. A live bundle_only rule still enforces its qualifying group.
 */
export function applyCuratedBundleDiscounts(items, rules = [], now = new Date(), options = {}) {
  const result = (Array.isArray(items) ? items : []).map((item) => ({ ...item }));
  if (options.hostOffer && options.hostOffer.offer_type !== 'buy_x_get_y' && !options.hostOffer.allow_stacking && !rules.some(rule => rule.availability_mode === 'bundle_only' && isBundleRuleActive(rule, now) && items.some(item => isBundleArtworkEligible(item, rule)))) return result;
  const allRules = Array.isArray(rules) ? rules : [];
  const activeRules = allRules.filter((rule) => isBundleRuleActive(rule, now));
  const enforceBundleOnly = options.enforceBundleOnly !== false;

  for (const category of ['Photography', 'Painting']) {
    const categoryItems = result.filter((item) => category === 'Photography'
      ? item.category === 'Photography' && item.creator_role === 'Photographer'
      : item.category !== 'Photography' && item.creator_role !== 'Photographer');
    if (!categoryItems.length) continue;

    const categoryRules = activeRules.filter((rule) => String(rule.category) === category);
    const candidates = categoryRules.map((rule) => ({
      rule,
      eligible: categoryItems.filter((item) => isBundleArtworkEligible(item, rule)),
    }));

    for (const candidate of candidates.filter(({ rule }) => enforceBundleOnly && rule.availability_mode === 'bundle_only')) {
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
      const currentPrice = money(item.price);
      const availableHostMargin = category === 'Photography'
        ? money(item.photographyPricing?.host_profit)
        : null;
      if (currentPrice <= 0 || (category === 'Photography' && availableHostMargin <= 0)) continue;
      const requestedAmount = money(currentPrice * percent / 100);
      const amount = category === 'Photography'
        ? Math.min(requestedAmount, availableHostMargin, currentPrice)
        : Math.min(requestedAmount, currentPrice);
      if (amount <= 0) continue;
      const finalPrice = Math.max(0, money(currentPrice - amount));
      item.price = finalPrice;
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
        const split = splitPaintingNetPrice(
          finalPrice,
          pricing.commission_rate ?? item.commission_rate ?? (item.is_founding_artist ? 0.20 : 0.25),
        );
        item.paintingPricing = {
          ...pricing,
          collector_price: finalPrice,
          artist_payout: split.artist_payout,
          platform_fee: split.platform_fee,
          discount_amount: money(Number(pricing.discount_amount || 0) + amount),
        };
      }
    }
  }

  return result;
}
