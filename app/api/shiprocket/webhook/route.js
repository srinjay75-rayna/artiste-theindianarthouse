import { handleShiprocketTrackingWebhook } from '@/lib/shiprocket-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  return handleShiprocketTrackingWebhook(request);
}
