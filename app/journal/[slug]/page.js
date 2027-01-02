import { notFound } from 'next/navigation';
import { profile, authorPosts } from '@/lib/journal-store';
import WriterDesk from './WriterDesk';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'The Artiste™ Journal | Writer’s desk' };

export default async function WriterPage({ params }) {
  const { slug } = await params;
  const author = await profile(slug);
  if (!author) notFound();
  const posts = await authorPosts(slug);
  return <WriterDesk key={slug} author={author} posts={posts} />;
}
