const roundMoney = (value) => Math.round(Number(value || 0) * 100) / 100;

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
