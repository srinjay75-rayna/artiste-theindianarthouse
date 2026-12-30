/** INR values are stored as numeric(12,2); database reads return decimal strings. */
export type RupeeAmount = string;
export type PricingMarket = 'domestic' | 'international';
export type ArtworkPricingKind = 'painting_unframed' | 'painting_framed' | 'photography';
export type PricingTierCode = 'small' | 'medium' | 'large' | string;

/** Host-owned schedule. IN is the domestic group; GLOBAL is the international fallback. */
export interface HostInclusivePricingSlab {
  id: string;
  market: PricingMarket;
  destination_group: string;
  artwork_kind: ArtworkPricingKind;
  tier_code: PricingTierCode;
  maximum_longest_side_cm: RupeeAmount;
  maximum_chargeable_kg: RupeeAmount;
  volumetric_safety_percent: RupeeAmount;
  packing_buffer_rupees: RupeeAmount;
  courier_buffer_rupees: RupeeAmount;
  export_handling_buffer_rupees: RupeeAmount;
  gateway_fee_percent: RupeeAmount;
  require_quote_if_exceeded: true;
  enabled: boolean;
  version: number;
  created_at: string;
  modified_at: string;
}

/** Append-only pricing evidence. Existing payout rules supply artist_payout_rupees. */
export interface ArtworkInclusivePriceRecord {
  price_key: string;
  painting_id: string;
  presentation_key: string;
  variant_key: string;
  market: PricingMarket;
  destination_group: string;
  currency: 'INR';
  slab_id: string;
  slab_version: number;
  artwork_base_rupees: RupeeAmount;
  artist_payout_rupees: RupeeAmount;
  artist_packing_payable_rupees: RupeeAmount;
  /** Photography lab and packing cost, already contained in artwork_base_rupees. */
  production_cost_in_base_rupees: RupeeAmount;
  packing_buffer_rupees: RupeeAmount;
  courier_buffer_rupees: RupeeAmount;
  export_handling_buffer_rupees: RupeeAmount;
  gateway_buffer_rupees: RupeeAmount;
  rounding_buffer_rupees: RupeeAmount;
  final_mrp_rupees: RupeeAmount;
  pricing_inputs: Record<string, unknown>;
  created_at: string;
}
