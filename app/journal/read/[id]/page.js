import { notFound } from 'next/navigation';
import { entry, profile } from '@/lib/journal-store';
import { journalDate } from '@/lib/journal-posts';
import { Portrait } from '@/components/JournalPosts';

export const dynamic = 'force-dynamic';

export default async function ReadJournal({ params }) {
  const { id } = await params;
  const post = await entry(id);
  if (!post) notFound();
  const author = await profile(post.slug);
  return <main className="paper-grain min-h-screen">
    <article className="mx-auto max-w-3xl break-words px-6 py-14">
      <a href="/journal" className="eyebrow">← The Artiste™ Journal</a>
      <h1 className="my-7 font-display text-5xl leading-tight md:text-6xl">{post.title}</h1>
      <a href={`/journal/${author.slug}`} className="inline-flex max-w-full items-center gap-4 hover:underline">
        <Portrait author={author}/><span className="min-w-0">Written by <strong>{author.name}</strong><small className="block text-muted">{journalDate(post.published_at)}</small></span>
      </a>
      <div className="my-10 whitespace-pre-wrap border-t border-[#D5C5AA] pt-8 font-serif text-xl leading-9">{post.body}</div>
      <aside className="rounded-2xl bg-[#EFE6D6] p-7">
        <p className="eyebrow">About the writer</p>
        <h2 className="mt-3 font-display text-3xl">{author.name}</h2>
        <p className="text-sm italic">{author.description}</p>
        <p className="my-4 whitespace-pre-wrap text-sm leading-7">{author.bio}</p>
        <a className="underline" href={`/journal/${author.slug}`}>More from {author.name} →</a>
      </aside>
    </article>
  </main>;
}
