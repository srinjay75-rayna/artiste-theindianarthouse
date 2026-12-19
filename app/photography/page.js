import GalleryClient from '@/components/GalleryClient';
import { getPublicGalleryData } from '@/lib/public-gallery-data';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Fine-Art Photography | Artiste™',
  description: 'Explore original fine-art photography by independent Indian creators on Artiste™.',
};

export default async function PhotographyPage() {
  const { paintings, artists, galleryError } = await getPublicGalleryData();
  return <GalleryClient paintings={paintings.filter((painting) => painting.category === 'Photography')} artists={artists} galleryError={galleryError} pageMode="photography" initialCategory="Photography" />;
}
