import { getUserFromRequest } from '@/lib/auth-server';
import { aggregatePackage } from '@/lib/shiprocket';
import { quotePaintingFreight } from '@/lib/inclusive-slab-pricing';

export async function POST(request) {
  const user = await getUserFromRequest(request, { accountType: 'artist' }).catch(() => null);
  if (!user) return Response.json({ error: 'Sign in to preview delivery.' }, { status: 401 });
  const input = await request.json().catch(() => null);
  const limits = { length_cm: 300, breadth_cm: 300, height_cm: 300, weight_kg: 200, price: 1e9 };
  if (!Object.entries(limits).every(([key, max]) =>
    Number.isFinite(input?.[key]) && input[key] > 0 && input[key] <= max)) {
    return Response.json({ error: 'Check the packed measurements and price.' }, { status: 400 });
  }
  const rate = await quotePaintingFreight(aggregatePackage([input])).catch(() => null);
  return Response.json({ rate }, { status: rate == null ? 503 : 200, headers: { 'Cache-Control': 'no-store' } });
}
