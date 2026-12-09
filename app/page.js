import GalleryClient from '@/components/GalleryClient';
import { getPublicGalleryData } from '@/lib/public-gallery-data';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const { paintings, artists, galleryError } = await getPublicGalleryData();
  return <GalleryClient paintings={paintings} artists={artists} galleryError={galleryError} />;
}
