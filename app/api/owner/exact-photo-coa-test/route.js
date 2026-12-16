import { POST as handleExactPhotoCoaTest } from '../honeycomb-dispatch-test/route';

// Explicit versioned endpoint for the exact selected-artwork COA test.
// Keep route config local so Next.js can statically analyse it.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  return handleExactPhotoCoaTest(request);
}
