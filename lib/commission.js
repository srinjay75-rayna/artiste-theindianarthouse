// Use integer paise throughout. The artist receives the remainder after
// rounding the combined commission, so the three payments always reconcile.
export function commissionTerms(creator = {}) {
  const photo = creator.creator_role === 'Photographer' || creator.print_lab_managed === true;
  const organization = String(creator.organization_name || '').trim();
  const collective = !photo && organization === 'Art O Adda';
  const founder = !photo && !organization && creator.is_founding_artist === true;
  return {photo, collective, founder, rate:collective ? .30 : founder ? .20 : .25};
}

const paise = n => Math.max(0,Math.round((Number(n)||0)*100));
export function splitSale(creator, artworkPrice, selfPacking = 0) {
  const {rate,collective,photo} = commissionTerms(creator);
  const base = paise(artworkPrice);
  const fee = Math.round(base * Math.round(rate*100) / 100);
  const mentor = collective ? Math.round(fee/2) : 0;
  return {
    commission_rate:rate,
    artist_payout:(base-fee+(photo ? 0 : paise(selfPacking)))/100,
    organization_fee:mentor/100,
    platform_fee:(fee-mentor)/100,
  };
}

export function settleSale(item) {
  if (!item.artist_id || item.commission_version === 61) return item;
  const {photo,collective} = commissionTerms(item);
  const gross = paise(item.price);
  const lab = photo ? paise(item.photography_lab_cost) : 0;
  // V26 stores packing separately in retail, but the order snapshot records
  // only lab, grade fee and host margin. Recover the unallocated difference.
  const residual = ['artiste_v26_size_rate_card','host_locked_retail_rate_card'].includes(item.photography_pricing_mode)
    && item.photography_artist_fee != null && item.photography_host_profit != null
    ? Math.max(0,gross-lab-paise(item.photography_artist_fee)-paise(item.photography_host_profit)) : 0;
  const packing = Math.min(gross,photo
    ? paise(item.photography_packing_cost ?? item.packing_cost ?? residual/100)
    : paise(item.self_packing_cost));
  const split = splitSale(item,(gross-packing)/100,packing/100);
  return {
    ...item, ...split, commission_version:61,
    creator_role:photo ? 'Photographer' : 'Painter',
    organization_name:collective ? 'Art O Adda' : '',
    organization_commission_rate:collective ? .15 : 0,
    ...(photo ? {
      photography_packing_cost:packing/100,
      photography_grade_fee_snapshot:item.photography_artist_fee,
      photography_artist_fee:split.artist_payout,
      photography_host_profit:(paise(split.platform_fee)-lab)/100,
    } : {}),
  };
}

export function commissionAgreement(photo, collective) {
  const terms = photo
    ? 'I receive 75% of the edition sale excluding packing, and Artiste receives 25%.'
    : (collective
      ? 'I receive 70% of the artwork sale. Mentor Sri Pranab Roy and Artiste receive 15% each.'
      : 'The first ten approved independent painters receive 80% and Artiste receives 20%. Later independent painters receive 75% and Artiste receives 25%.')
      + ' I receive my full self-packing charge separately.';
  return terms + ' Payout becomes eligible 72 hours after confirmed delivery.';
}
