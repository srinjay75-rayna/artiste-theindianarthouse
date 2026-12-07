import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function monthStart(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) throw new Error('Choose a valid month and year.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12) throw new Error('Choose a valid month and year.');
  return `${match[1]}-${match[2]}-01`;
}

export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401 });
  try {
    const month = monthStart(new URL(request.url).searchParams.get('month'));
    const supabase = requireServiceRole();
    const { data, error } = await supabase.from('photography_monthly_operating_expenses')
      .select('expense_month,white_gloves_expense,gold_foil_certificates_expense,total_expense,updated_at')
      .eq('expense_month', month).maybeSingle();
    if (error) throw error;
    return NextResponse.json({ expense: data || { expense_month: month, white_gloves_expense: 0, gold_foil_certificates_expense: 0, total_expense: 0 } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load monthly operating expenses.' }, { status: 400 });
  }
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    const month = monthStart(body.month);
    const gloves = Number(body.whiteGlovesExpense);
    const certificates = Number(body.goldFoilCertificatesExpense);
    for (const [label, value] of [['White Art-Handling Gloves Expense', gloves], ['Gold-Foil Certificates Expense', certificates]]) {
      if (!Number.isFinite(value) || value < 0 || value > 100000000) throw new Error(`${label} must be between ₹0 and ₹1,00,00,000.`);
    }
    const supabase = requireServiceRole();
    const { data, error } = await supabase.rpc('artiste_save_monthly_gloves_certificates_expense', {
      p_month: month,
      p_white_gloves_expense: Math.round(gloves * 100) / 100,
      p_gold_foil_certificates_expense: Math.round(certificates * 100) / 100,
    });
    if (error) throw error;
    return NextResponse.json({ ok: true, expense: data, message: 'Monthly gloves and certificates expense saved and posted to the Profit & Loss account.' });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not save monthly operating expenses.' }, { status: 400 });
  }
}
