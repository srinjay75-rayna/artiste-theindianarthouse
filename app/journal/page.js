import Link from 'next/link';
import JournalPosts from '@/components/JournalPosts';
import { latestPosts } from '@/lib/journal-store';
import { WeeklyJournalIssue } from '@/components/WeeklyJournalSection';
import { getWeeklyJournal, parseJournalWeek } from '@/lib/weekly-journal';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Weekly Journal | Artiste™ — The Indian Art House',
  description: 'New paintings and photographs, newly joined artists, highlights from Art O Adda in Kolkata and practical collecting notes, every Monday.',
};

export default async function JournalPage({ searchParams }) {
  const params = await searchParams;
  const page = Math.max(1, parseInt(params?.page, 10) || 1);
  const start = (page - 1) * 12;
  let posts = [];
  try {
    posts = await latestPosts(start, 13);
  } catch (error) {
    console.error('Journal posts unavailable', error.message);
  }
  let journal = { issue: null, archive: [] };
  try {
    journal = await getWeeklyJournal({ week: parseJournalWeek(params?.week) });
  } catch (error) {
    console.error('Weekly Journal page failed:', error?.message || error);
  }
  const { issue, archive } = journal;

  return (
    <main className="paper-grain min-h-screen">
      <div className="mx-auto max-w-6xl px-5 pb-20 pt-10 md:px-10 md:pt-14">
        {!params?.week && <JournalPosts posts={posts.slice(0,12)} />}
        {!params?.week && <div className="flex gap-6 text-sm underline">
          {page > 1 && <Link href={`/journal?page=${page-1}`}>← Newer entries</Link>}
          {posts.length > 12 && <Link href={`/journal?page=${page+1}`}>Older entries →</Link>}
        </div>}
        {params?.week && <Link href="/journal" className="mb-6 inline-block underline">All journal entries</Link>}
        {issue ? <WeeklyJournalIssue issue={issue} /> : (
          <div className="py-20 text-center">
            <h1 className="font-display text-4xl text-[#18221D]">The next issue is on its way</h1>
            <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-muted">A new issue appears every Monday. In the meantime, the collection is open.</p>
            <Link href="/collection?tab=all" className="btn-primary mt-6">See the collection</Link>
          </div>
        )}

        <nav aria-label="Journal issues" className="mt-16 border-t border-[#D5C5AA] pt-7">
          {archive.length > 1 && (
            <>
              <h2 className="font-display text-2xl text-[#18221D]">Earlier issues</h2>
              <ul className="mt-3 flex flex-wrap gap-2">
                {archive.map((entry) => (
                  <li key={entry.week}>
                    <Link href={`/journal?week=${entry.week}`} aria-current={entry.week === issue?.week ? 'page' : undefined} className="inline-flex min-h-11 items-center rounded-full border border-[#D5C5AA] bg-[#FFFCF7] px-4 text-[13px] text-[#51483F] hover:border-[#B88746] aria-[current=page]:border-[#2F4239] aria-[current=page]:bg-[#2F4239] aria-[current=page]:text-[#F7F1E3]">
                      No. {entry.number}, {entry.week_label}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-5 text-sm text-muted">Looking for longer reads? <Link href="/#journal" className="font-semibold text-clay underline">Essays on Indian art and living with it</Link></p>
        </nav>
      </div>
    </main>
  );
}
