'use client';

import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import ArtworkProtectionOverlay from '@/components/ArtworkProtectionOverlay';

const artworkHref = (work) => `/collection?tab=all&artwork=${encodeURIComponent(work.id)}`;

/** The whole artwork, never cropped, on a museum mat. */
function MattedArtwork({ work, className = '', eager = false }) {
  const [failed, setFailed] = useState(false);
  return (
    <ArtworkProtectionOverlay className={`bg-[#EDE6D8] ${className}`}>
      <div className="flex h-full w-full items-center justify-center p-[7%]">
        {failed
          ? <span className="px-3 text-center font-display text-xl text-[#75634B]">{work.title}</span>
          : <img src={work.image_url} alt={`${work.title} by ${work.artist_name}`} loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} onError={() => setFailed(true)} className="max-h-full max-w-full select-none object-contain shadow-[0_12px_24px_-8px_rgba(49,39,27,.45)]" />}
      </div>
    </ArtworkProtectionOverlay>
  );
}

function WorkTile({ work }) {
  return (
    <a href={artworkHref(work)} className="group block min-w-0">
      <MattedArtwork work={work} className="aspect-[4/5] rounded-xl" />
      <h4 className="mt-3 font-display text-2xl leading-tight text-[#18221D] group-hover:text-[#A6722E]">{work.title}</h4>
      <p className="mt-1 text-sm text-[#5C5A50]">{work.artist_name}</p>
      <p className="mt-0.5 text-[13px] text-[#756F64]">{[work.medium, work.dimensions].filter(Boolean).join(' · ')}</p>
    </a>
  );
}

function WorkGroup({ title, note, works }) {
  if (!works?.length) return null;
  return (
    <section className="border-t border-[#D5C5AA] pt-8">
      <h3 className="font-display text-3xl text-[#18221D] md:text-4xl">{title}</h3>
      {note && <p className="mt-1 max-w-2xl text-sm leading-6 text-[#5C5A50]">{note}</p>}
      <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 md:gap-x-7 xl:grid-cols-4">
        {works.map((work) => <WorkTile key={work.id} work={work} />)}
      </div>
    </section>
  );
}

function Lead({ issue, as: Heading, eager, children }) {
  const { lead } = issue;
  return (
    <div className="grid items-center gap-7 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] md:gap-12">
      {lead && <a href={artworkHref(lead)} aria-label={`View ${lead.title}`}><MattedArtwork work={lead} eager={eager} className="aspect-[5/4] rounded-2xl md:aspect-[6/5]" /></a>}
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-[#8A672E]">Weekly Artiste™ Journal, No. {issue.number} · Week of {issue.week_label}</p>
        <Heading className="mt-3 text-balance break-words font-display text-4xl leading-[1.08] text-[#18221D] md:text-5xl">{issue.headline}</Heading>
        {issue.intro && <p className="mt-4 max-w-prose text-[15px] leading-7 text-[#4F5C53]">{issue.intro}</p>}
        {issue.host_note && <blockquote className="mt-5 whitespace-pre-line border-l-2 border-[#C69249] pl-4 font-display text-xl italic leading-8 text-[#4B4338]">{issue.host_note}</blockquote>}
        {lead && <p className="mt-5 text-sm text-[#5C5A50]"><b className="font-semibold text-[#18221D]">{lead.title}</b>, {lead.artist_name}{lead.medium ? ` · ${lead.medium}` : ''}</p>}
        {children}
      </div>
    </div>
  );
}

/** Full issue, used on /journal. */
export function WeeklyJournalIssue({ issue }) {
  return (
    <article className="space-y-14">
      <Lead issue={issue} as="h1" eager>
        {issue.lead && <a href={artworkHref(issue.lead)} className="btn-primary mt-6">View this work <ArrowRight size={15} aria-hidden="true" /></a>}
      </Lead>

      <WorkGroup title="New on the walls" works={issue.new_works} />
      <WorkGroup title="From the collection" note="Works already in the house that are worth a second look." works={issue.collection_works} />

      {issue.artists.length > 0 && (
        <section className="border-t border-[#D5C5AA] pt-8">
          <h3 className="font-display text-3xl text-[#18221D] md:text-4xl">New to the house</h3>
          <div className="mt-6 grid gap-x-10 gap-y-7 md:grid-cols-2">
            {issue.artists.map((artist) => (
              <a key={artist.id} href={`/artists/${artist.id}`} className="group flex min-w-0 gap-4">
                <span className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border-4 border-[#EFE3D1] bg-[#EADBCA] font-display text-3xl text-[#A6722E]">
                  {artist.avatar_url ? <img src={artist.avatar_url} alt="" loading="lazy" className="h-full w-full object-cover" /> : artist.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0">
                  <b className="block font-display text-2xl font-semibold leading-tight text-[#18221D] group-hover:text-[#A6722E]">{artist.name}</b>
                  <span className="mt-0.5 block text-[13px] text-[#756F64]">{[artist.role, artist.place, artist.from_art_o_adda ? 'Presented by Art O Adda' : ''].filter(Boolean).join(' · ')}</span>
                  {artist.bio && <span className="mt-2 line-clamp-3 text-sm leading-6 text-[#5C5A50]">{artist.bio}</span>}
                </span>
              </a>
            ))}
          </div>
        </section>
      )}

      <WorkGroup title="From Art O Adda, Kolkata" note="The studio collective founded and mentored by Sri Pranab Roy." works={issue.art_o_adda_works} />

      {issue.notes.length > 0 && (
        <section className="border-t border-[#D5C5AA] pt-8">
          <h3 className="font-display text-3xl text-[#18221D] md:text-4xl">Collecting notes</h3>
          <div className="mt-5 grid gap-x-12 gap-y-7 md:grid-cols-2">
            {issue.notes.map((note) => (
              <div key={note.key}>
                <h4 className="font-display text-2xl text-[#18221D]">{note.title}</h4>
                <p className="mt-2 max-w-prose text-[15px] leading-7 text-[#4F5C53]">{note.body}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}

/** Homepage feature. It stays hidden until there is an issue to show. */
export default function WeeklyJournalSection() {
  const [issue, setIssue] = useState(null);

  useEffect(() => {
    let active = true;
    fetch('/api/journal/weekly')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (active && data?.issue?.lead) setIssue(data.issue); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  if (!issue) return null;
  const more = [...issue.new_works, ...issue.collection_works, ...issue.art_o_adda_works].slice(0, 4);

  return (
    <section id="weekly-journal" aria-label="Weekly Artiste™ Journal" className="mx-auto w-[92vw] max-w-none scroll-mt-28 px-[max(12px,2vw)] pb-16 pt-4">
      <div className="rounded-[26px] border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-10">
        <Lead issue={issue} as="h2">
          <a href="/journal" className="btn-primary mt-6">Read this week’s issue <ArrowRight size={15} aria-hidden="true" /></a>
        </Lead>
        {more.length > 1 && (
          <div className="mt-9 grid grid-cols-2 gap-4 border-t border-[#D5C5AA] pt-7 md:grid-cols-4 md:gap-6">
            {more.map((work) => <WorkTile key={work.id} work={work} />)}
          </div>
        )}
      </div>
    </section>
  );
}
