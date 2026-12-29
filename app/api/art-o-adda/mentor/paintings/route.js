import { NextResponse } from 'next/server';
import { isPranabRoyAuthenticated } from '@/lib/pranab-roy-session';
import { publishArtwork } from '@/lib/publish-artwork';

export function POST(request) {
  if (!isPranabRoyAuthenticated(request)) return NextResponse.json({ error: 'Mentor login required.' }, { status: 401 });
  return publishArtwork(request, { mentorPortal: true });
}
