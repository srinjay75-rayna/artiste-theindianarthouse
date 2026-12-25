import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ArtistStudioWorkspace } from '@/app/artist/page';
import { ART_O_ADDA_COOKIE, verifyArtOAddaSession } from '@/lib/art-o-adda-session';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Art O Adda Artist Studio · Kolkata | Artiste™',
  description: 'Private Art O Adda artist studio on Artiste™.',
};

async function hasValidArtOAddaSession() {
  const cookieStore = await cookies();
  return verifyArtOAddaSession(cookieStore.get(ART_O_ADDA_COOKIE)?.value || '');
}

export default async function ArtOAddaArtistPage() {
  if (!(await hasValidArtOAddaSession())) redirect('/art-o-adda');
  return <ArtistStudioWorkspace embeddedOrganization="Art O Adda" />;
}
