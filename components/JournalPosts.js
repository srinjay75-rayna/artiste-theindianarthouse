import { journalDate } from '@/lib/journal-posts';

export function Portrait({ author, large = false }) {
  const style = (large ? 'h-24 w-24 text-4xl' : 'h-11 w-11 text-xl') + ' shrink-0 rounded-full object-cover bg-[#EDE2CD] font-display text-[#775426]';
  return author.portrait
    ? <img className={style} alt={author.name} src={`/api/journal/writer?portrait=${author.portrait}`} />
    : <span aria-hidden="true" className={style + ' grid place-items-center'}>{author.name[0]}</span>;
}

export default function JournalPosts({ posts, home = false }) {
  if (!posts.length) return null;
  return <section className="mb-10 border-y border-[#D5C5AA] py-7">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-display text-3xl text-[#18221D]">From our writers</h2>
      {home && <a className="text-sm underline underline-offset-4" href="/journal">All journal entries →</a>}
    </div>
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {posts.map(post => <a key={post.id} href={`/journal/read/${post.id}`} className="group flex min-w-0 flex-col rounded-2xl border border-[#D5C5AA] bg-[#FFFCF7] p-6 transition hover:border-[#A6722E] hover:shadow-md">
        <time className="eyebrow">{journalDate(post.published_at)}</time>
        <h3 className="my-3 break-words font-display text-3xl leading-tight group-hover:text-[#A6722E]">{post.title}</h3>
        <p className="line-clamp-3 break-words text-sm leading-6 text-muted">{post.excerpt}</p>
        <div className="mt-auto flex items-center gap-3 pt-6 text-sm"><Portrait author={post.author}/><span className="min-w-0 break-words">Written by <b>{post.author.name}</b></span></div>
      </a>)}
    </div>
  </section>;
}
