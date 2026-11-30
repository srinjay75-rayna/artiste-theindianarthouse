import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const authenticated = await isAdminRequest(request);
  return NextResponse.json({ authenticated }, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
