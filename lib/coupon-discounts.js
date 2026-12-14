export function couponIsActive(coupon, now = new Date()) {
  if (!coupon || coupon.enabled !== true) return false;
  const time = now.getTime();
  const start = coupon.starts_at ? new Date(coupon.starts_at).getTime() : -Infinity;
  const end = coupon.ends_at ? new Date(coupon.ends_at).getTime() : Infinity;
  return Number.isFinite(time) && time >= start && time <= end;
}

export function couponMatchesItem(coupon, item) {
  const ids = Array.isArray(coupon?.artwork_ids) ? coupon.artwork_ids.map(String) : [];
  const category = String(coupon?.category || 'all');
  if (ids.length && !ids.includes(String(item?.id || ''))) return false;
  if (category !== 'all' && category !== String(item?.category || '')) return false;
  return true;
}

export function applyHostCoupon(items = [], coupon = null, now = new Date()) {
  if (!couponIsActive(coupon, now)) throw new Error('This coupon code is not active or has expired.');
  const percent = Number(coupon.discount_percent || 0);
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw new Error('This coupon code has an invalid discount.');
  let eligibleCount = 0;
  let totalDiscount = 0;
  const nextItems = items.map((item) => {
    if (!couponMatchesItem(coupon, item)) return item;
    eligibleCount += 1;
    const price = Number(item.price || 0);
    const photographyProfit = Number(item.photographyPricing?.host_profit ?? item.photographyPricing?.host_profit_before_discount ?? 0);
    const paintingProfit = Number(item.paintingPricing?.platform_fee ?? item.paintingPricing?.host_profit ?? 0);
    const availableHostProfit = Math.max(0, item.category === 'Photography' ? photographyProfit : paintingProfit);
    const requested = Math.round(price * percent / 100);
    const discount = Math.min(requested, availableHostProfit, price);
    totalDiscount += discount;
    const finalPrice = Math.max(0, price - discount);
    const next = { ...item, price: finalPrice, couponDiscountAmount: discount, couponDiscountPercent: price > 0 ? discount / price * 100 : 0, couponCode: coupon.code };
    if (item.category === 'Photography' && item.photographyPricing) {
      next.photographyPricing = { ...item.photographyPricing, collector_price: finalPrice, host_profit: Math.max(0, availableHostProfit - discount), discount_amount: Number(item.photographyPricing.discount_amount || 0) + discount };
    } else if (item.paintingPricing) {
      next.paintingPricing = { ...item.paintingPricing, collector_price: finalPrice, platform_fee: Math.max(0, availableHostProfit - discount), discount_amount: Number(item.paintingPricing.discount_amount || 0) + discount };
    }
    return next;
  });
  if (!eligibleCount) throw new Error('This coupon code does not apply to any items in your cart.');
  if (totalDiscount <= 0) throw new Error('This coupon cannot be applied because no Host-funded discount is available on the selected items.');
  return { items: nextItems, discount: totalDiscount, eligible_count: eligibleCount, code: coupon.code };
}
