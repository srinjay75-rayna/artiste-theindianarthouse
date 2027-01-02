import { POST as checkout } from '@/app/api/create-order/route';
import { inclusiveCheckoutConfig } from '@/lib/inclusive-checkout-config';
import { fasterDelivery } from '@/lib/faster-delivery.mjs';

export async function POST(request) {
  const body = await request.clone().json().catch(() => null);
  if (!inclusiveCheckoutConfig().active || body?.destinationCountry !== 'IN' ||
      body.offerId || body.deliveredQuoteId) {
    return Response.json({ error: 'Express delivery is unavailable for this order.' }, { status: 409 });
  }
  return fasterDelivery.run([], () => checkout(request));
}
