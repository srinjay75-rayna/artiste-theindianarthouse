import GalleryClient from '@/components/GalleryClient';
import { getPublicGalleryData } from '@/lib/public-gallery-data';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'The Collection Viewing Room | Artiste™',
  description: 'Explore original paintings and signed archival fine-art photography from independent Indian creators.',
};

export default async function CollectionPage({ searchParams }) {
  const params = await searchParams;
  const requestedTab = String(params?.tab || 'all').toLowerCase();
  const initialCategory = ['paintings', 'photography', 'all'].includes(requestedTab) ? requestedTab : 'all';
  const { paintings, artists, galleryError } = await getPublicGalleryData();

  return (
    <GalleryClient
      paintings={paintings}
      artists={artists}
      galleryError={galleryError}
      pageMode="viewing-room"
      initialCategory={initialCategory}
    />
  );
}
