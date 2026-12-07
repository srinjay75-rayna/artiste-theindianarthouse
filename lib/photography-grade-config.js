import 'server-only';
import { PHOTOGRAPHY_GRADES, PHOTOGRAPHY_SIZE_OPTIONS } from '@/lib/photography-pricing';
import { GRADE_V_DEFAULT_RATES, calculatePhotographySizePricing } from '@/lib/pricingEngine';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const text = (value, fallback = '') => String(value ?? fallback).trim();

export function defaultPhotographyGradeConfig() {
  return {
    version: 1,
    grades: PHOTOGRAPHY_GRADES.map((grade) => ({
      grade: grade.grade,
      key: grade.key,
      name: grade.name,
      label: grade.label,
      active: grade.grade !== 5,
      substrate: grade.substrate,
      framing: grade.framing,
      description: grade.copy,
      edition: grade.edition,
      sizes: grade.grade === 5
        ? grade.sizes.map((size) => ({
          key: size.key,
          size: size.size,
          width_inches: size.width_inches,
          height_inches: size.height_inches,
          retail_price: GRADE_V_DEFAULT_RATES[size.key]?.retailPrice || null,
        }))
        : PHOTOGRAPHY_SIZE_OPTIONS.map((size) => ({
          key: size.key,
          size: size.size,
          width_inches: size.width_inches,
          height_inches: size.height_inches,
          retail_price: money(calculatePhotographySizePricing(grade.grade, size.key, 1000).original_collector_price),
        })),
    })),
  };
}

export function sanitisePhotographyGradeConfig(value) {
  const fallback = defaultPhotographyGradeConfig();
  const sourceGrades = Array.isArray(value?.grades) ? value.grades : [];
  const grades = fallback.grades.map((base) => {
    const incoming = sourceGrades.find((row) => Number(row?.grade) === base.grade) || {};
    const sourceSizes = Array.isArray(incoming.sizes) ? incoming.sizes : [];
    const sizes = base.sizes.map((baseSize) => {
      const incomingSize = sourceSizes.find((row) => String(row?.key) === baseSize.key) || {};
      const rawPrice = incomingSize.retail_price ?? baseSize.retail_price;
      return {
        ...baseSize,
        size: text(incomingSize.size, baseSize.size).slice(0, 80),
        width_inches: Number(baseSize.width_inches),
        height_inches: Number(baseSize.height_inches),
        retail_price: rawPrice === null || rawPrice === '' ? null : money(rawPrice),
      };
    });
    return {
      ...base,
      name: text(incoming.name, base.name).slice(0, 100),
      label: text(incoming.label, base.label).slice(0, 120),
      active: base.grade === 5 ? Boolean(incoming.active) : incoming.active === undefined ? base.active : Boolean(incoming.active),
      substrate: text(incoming.substrate, base.substrate).slice(0, 2000),
      framing: text(incoming.framing, base.framing).slice(0, 2000),
      description: text(incoming.description, base.description).slice(0, 2000),
      sizes,
    };
  });
  return { version: 1, grades };
}

export function validatePhotographyGradeConfig(value) {
  const config = sanitisePhotographyGradeConfig(value);
  for (const grade of config.grades) {
    if (!grade.name || !grade.substrate || !grade.framing || !grade.description) {
      throw new Error(`Complete the display name, paper / framing specifications and description for Grade ${grade.grade}.`);
    }
    for (const size of grade.sizes) {
      if (!Number.isFinite(Number(size.retail_price)) || Number(size.retail_price) <= 0) {
        throw new Error(`Enter a positive retail price for Grade ${grade.grade} · ${size.size}.`);
      }
    }
  }
  return config;
}

export function findPhotographyGrade(config, gradeNumber) {
  const number = Number(gradeNumber);
  return (config?.grades || []).find((row) => Number(row.grade) === number) || null;
}

export function getPhotographyRetailRate(globalSettings = {}, artworkSettings = {}, gradeNumber, sizeKey) {
  const grade = Number(gradeNumber);
  const gradeKey = String(grade);
  const artworkOverride = artworkSettings?.grade_config_overrides?.[gradeKey]?.sizes?.[String(sizeKey)];
  if (artworkOverride !== null && artworkOverride !== undefined && artworkOverride !== '') return Number(artworkOverride);
  const globalGrade = findPhotographyGrade(globalSettings.photography_grade_config, grade);
  const globalSize = globalGrade?.sizes?.find((row) => String(row.key) === String(sizeKey));
  if (globalSize?.retail_price !== null && globalSize?.retail_price !== undefined && globalSize?.retail_price !== '') return Number(globalSize.retail_price);
  return null;
}

export function applyPhotographyRetailRate(pricing, globalSettings = {}, artworkSettings = {}, gradeNumber, sizeKey, discountPercent = 0) {
  const retail = getPhotographyRetailRate(globalSettings, artworkSettings, gradeNumber, sizeKey);
  if (retail === null) return pricing;
  if (!Number.isFinite(retail) || retail <= 0) throw new Error('The Host retail price for this photography size is invalid.');
  const payout = Number(pricing?.artist_payout || 0);
  const production = Number(pricing?.production_cost ?? pricing?.lab_cost ?? 0);
  const hostProfitBeforeDiscount = money(retail - payout - production);
  if (hostProfitBeforeDiscount < 0) throw new Error('The configured retail price must cover the fixed production cost and the Photographer’s locked payout.');
  const requestedPercent = Math.max(0, Math.min(100, Number(discountPercent || 0)));
  const discountAmount = Math.min(money(retail * requestedPercent / 100), hostProfitBeforeDiscount);
  const collectorPrice = money(retail - discountAmount);
  return {
    ...pricing,
    collector_price: collectorPrice,
    original_collector_price: money(retail),
    discount_amount: discountAmount,
    discount_percent: retail > 0 ? money(discountAmount / retail * 100) : 0,
    host_profit_before_discount: hostProfitBeforeDiscount,
    host_profit: money(hostProfitBeforeDiscount - discountAmount),
    pricing_mode: 'host_locked_retail_rate_card',
  };
}
