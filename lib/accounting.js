const roundMoney = (value) => Math.round(Number(value || 0) * 100) / 100;
const paise = (value) => Math.round(Number(value || 0) * 100);

async function postInclusivePaidOrderAccounting(supabase, order) {
  const { data: snapshot, error: snapshotError } = await supabase.from('inclusive_order_snapshots').select('*').eq('order_id', order.id).single();
  if (snapshotError) throw snapshotError;
  const codes = ['1000', '2000', '2010', '2030', '2040', '2051', '2060', '3050', '4200'];
  const { data: ledgers, error: ledgerError } = await supabase.from('accounting_ledgers').select('id,ledger_code').in('ledger_code', codes).eq('active', true);
  if (ledgerError) throw ledgerError;
  const byCode = new Map((ledgers || []).map((ledger) => [ledger.ledger_code, ledger.id]));
  if (codes.some((code) => !byCode.has(code))) throw new Error('Inclusive accounting ledgers are missing. Apply the draft migration before activation.');
  const captured = paise(snapshot.customer_total_rupees);
  const artist = paise(snapshot.artist_payout_rupees);
  const packing = paise(snapshot.artist_packing_rupees);
  const lab = paise(snapshot.photography_lab_rupees);
  const mentor = paise(snapshot.mentor_payout_rupees);
  const courier = paise(snapshot.courier_quote_rupees);
  const gateway = paise(snapshot.gateway_provision_rupees);
  const other = paise(snapshot.other_direct_costs_rupees);
  const reserve = paise(snapshot.logistics_reserve_rupees);
  const host = paise(snapshot.host_profit_rupees);
  const ordinary = host - reserve;
  if (captured !== Number(order.amount_paise) || captured !== paise(order.total_amount) || [artist, packing, lab, mentor, courier, gateway, other, host].some((value) => !Number.isSafeInteger(value) || value < 0)
    || captured !== artist + packing + lab + mentor + courier + gateway + other + host) {
    throw new Error('Inclusive paid-order accounting does not reconcile to the captured paisa.');
  }
  const lines = [{ ledger_id: byCode.get('1000'), debit: captured / 100, credit: 0, description: 'Captured inclusive customer payment in Razorpay clearing' }];
  const credit = (code, value, description) => { if (value > 0) lines.push({ ledger_id: byCode.get(code), debit: 0, credit: value / 100, description }); };
  const signed = (code, value, description) => { if (value > 0) credit(code, value, description); else if (value < 0) lines.push({ ledger_id: byCode.get(code), debit: -value / 100, credit: 0, description }); };
  credit('2000', artist + packing, 'Artist artwork and separate self-packing payable');
  credit('2030', lab, 'Photography lab payable');
  credit('2040', mentor, 'Art O Adda mentor payable');
  credit('2010', courier, 'Private insured courier cost payable');
  credit('2051', gateway, 'Razorpay fee provision payable');
  credit('2060', other, 'Other approved direct costs payable');
  signed('3050', reserve, 'Host logistics reserve from national allowance');
  signed('4200', ordinary, 'Inclusive Host margin after reserve');
  return postAccountingVoucher(supabase, { description: `Inclusive paid artwork order · ${order.merchant_order_ref || order.id}`, voucherType: 'sale', reference: order.merchant_order_ref || order.id, postingKey: `paid-order:${order.id}`, lines });
}

export async function postAccountingVoucher(supabase, {
  description,
  voucherType,
  reference = '',
  postingKey = null,
  lines,
  voucherDate = new Date().toISOString().slice(0, 10),
}) {
  const { data, error } = await supabase.rpc('artiste_post_accounting_voucher', {
    p_description: description,
    p_voucher_date: voucherDate,
    p_voucher_type: voucherType || 'journal',
    p_reference: reference,
    p_posting_key: postingKey,
    p_lines: lines,
  });
  if (error) throw error;
  return data;
}

export async function postPaidOrderAccounting(supabase, order, items) {
  if (order.shipping_included === true) return postInclusivePaidOrderAccounting(supabase, order);
  const ledgerCodes = ['1010', '2000', '2010', '2020', '2030', '2040', '4000', '4100', '5000'];
  const { data: ledgers, error: ledgerError } = await supabase
    .from('accounting_ledgers')
    .select('id,ledger_code')
    .in('ledger_code', ledgerCodes);
  if (ledgerError) throw ledgerError;
  const byCode = new Map((ledgers || []).map((ledger) => [ledger.ledger_code, ledger.id]));
  if (ledgerCodes.some((code) => !byCode.get(code))) throw new Error('Default sales accounting ledgers are missing. Run database/schema.sql.');

  const artworkGross = roundMoney(items.reduce((sum, item) => sum + Number(item.price || 0), 0));
  const printLabPayable = roundMoney(items.reduce((sum, item) => sum + Number(item.photography_lab_cost || 0) + (item.commission_version === 61 ? Number(item.photography_packing_cost || 0) : 0), 0));
  const artistPayable = roundMoney(items.reduce((sum, item) => {
    const price = Number(item.price || 0);
    const rate = Number(item.commission_rate ?? (item.is_founding_artist ? 0.20 : 0.25));
    const platformFee = Number(item.platform_fee ?? roundMoney(price * rate));
    return sum + Number(item.artist_payout ?? roundMoney(price - platformFee));
  }, 0));
  const organizationPayable = roundMoney(items.reduce((sum, item) => sum + (String(item.organization_name || '') === 'Art O Adda' ? Number(item.organization_fee || 0) : 0), 0));
  const platformCommission = roundMoney(items.reduce((sum, item) => {
    const price = Number(item.price || 0);
    const rate = Number(item.commission_rate ?? (item.is_founding_artist ? 0.20 : 0.25));
    const standardCommission = Number(item.platform_fee ?? roundMoney(price * rate));
    // The new commission already includes the platform share before lab expenses.
    if (item.commission_version === 61) return sum + standardCommission - Number(item.photography_lab_cost || 0);
    // Photography has a separately recorded host contribution; include it in
    // Artiste revenue so the internal sales voucher balances with artist and lab payables.
    return sum + standardCommission + Number(item.photography_host_profit || 0);
  }, 0));
  const shippingRecovery = roundMoney(order.shipping_amount ?? order.shipping_price ?? 0);
  const packingPayable = roundMoney(order.insured_packing_amount || 0);
  const courierCost = roundMoney(order.courier_cost ?? shippingRecovery);
  const collected = roundMoney(artworkGross + shippingRecovery + packingPayable);
  const debits = roundMoney(collected + courierCost + Math.max(0,-platformCommission));
  const credits = roundMoney(artistPayable + printLabPayable + organizationPayable + Math.max(0,platformCommission) + shippingRecovery + packingPayable + courierCost);
  if (Math.abs(debits - credits) > 0.02 || collected <= 0) {
    throw new Error('The paid order allocation did not balance; owner review is required.');
  }
  return postAccountingVoucher(supabase, {
    description: `Paid artwork order · ${order.merchant_order_ref || order.id}`,
    voucherType: 'sale',
    reference: order.merchant_order_ref || order.id,
    postingKey: `paid-order:${order.id}`,
    lines: [
      { ledger_id: byCode.get('1010'), debit: collected, credit: 0, description: 'Customer receipt in Bank / UPI through Razorpay' },
      ...(courierCost > 0 ? [{ ledger_id: byCode.get('5000'), debit: courierCost, credit: 0, description: 'Shiprocket quoted dispatch cost accrued' }] : []),
      ...(artistPayable > 0 ? [{ ledger_id: byCode.get('2000'), debit: 0, credit: artistPayable, description: 'Artist net payout payable' }] : []),
      ...(printLabPayable > 0 ? [{ ledger_id: byCode.get('2030'), debit: 0, credit: printLabPayable, description: 'Fine-Art Photography print lab and framing payable' }] : []),
      ...(courierCost > 0 ? [{ ledger_id: byCode.get('2010'), debit: 0, credit: courierCost, description: 'Shiprocket courier cost payable' }] : []),
      ...(organizationPayable > 0 ? [{ ledger_id: byCode.get('2040'), debit: 0, credit: organizationPayable, description: 'Art O Adda partner organization payable' }] : []),
      ...(platformCommission < 0 ? [{ ledger_id: byCode.get('4000'), debit: -platformCommission, credit: 0, description: 'Photography lab cost above platform share' }] : []),
      ...(platformCommission > 0 ? [{ ledger_id: byCode.get('4000'), debit: 0, credit: platformCommission, description: 'Artiste commission and fine-art photography host margin revenue' }] : []),
      ...(shippingRecovery > 0 ? [{ ledger_id: byCode.get('4100'), debit: 0, credit: shippingRecovery, description: 'Customer shipping recovery' }] : []),
      ...(packingPayable > 0 ? [{ ledger_id: byCode.get('2020'), debit: 0, credit: packingPayable, description: 'Ganesh Packers and Movers payable' }] : []),
    ],
  });
}
