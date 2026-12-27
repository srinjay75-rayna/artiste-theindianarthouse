import { getPublicGalleryData } from '@/lib/public-gallery-data';
import { getPublicServerSupabaseClient, requireServiceRole } from '@/lib/supabase';
import { ART_O_ADDA_NAME } from '@/lib/art-o-adda';

/*
 * Weekly Artiste™ Journal.
 *
 * The first visit after Monday 00:00 IST curates that week's issue, so no cron
 * job or Host action is needed. Only artwork and artist IDs are stored; every
 * title, image and availability is read live, so a work that is sold, delisted
 * or removed also leaves the Journal.
 */

const TABLE = 'weekly_journal_issues';
const DAY = 24 * 60 * 60 * 1000;
const IST_OFFSET = 5.5 * 60 * 60 * 1000;
const NEW_WINDOW_DAYS = 45;
const COLUMNS = 'week_start,selection,host_headline,host_note,host_lead_painting_id,is_published,curated_at,host_edited_at';

export const COLLECTING_NOTES = [
  { key: 'paper-light', on: /paper|water\s?colou?r|gouache|ink|pastel|print|photograph/i, title: 'Keep paper out of the sun', body: 'Watercolour, ink and photographic prints fade with light, and fading cannot be reversed. Choose a wall that never takes direct sun, and frame behind UV-filtering glass if the room is bright.' },
  { key: 'hanging-height', title: 'Hang to the eye, not the ceiling', body: 'Set the centre of the work about 57 to 60 inches from the floor. Above a sofa or console, leave 6 to 8 inches between the furniture and the frame so the two read as one group.' },
  { key: 'wall-scale', title: 'Let the furniture set the size', body: 'A work, or a group of works, looks settled when it spans about two-thirds of the furniture beneath it. Tape the outline to the wall in newspaper for a day before you decide.' },
  { key: 'monsoon-air', title: 'Give the frame room to breathe', body: 'In the monsoon, damp collects between a frame and the wall. Two small felt or rubber bumpers on the lower corners let air through. Avoid walls shared with a bathroom, and look behind the work once the rains end.' },
  { key: 'dusting', on: /oil|acrylic|canvas|mixed/i, title: 'Dust dry, and lightly', body: 'Use a clean, soft, dry brush on a painted surface. Never use water, polish or a damp cloth. For a glazed work, spray the cleaner on the cloth, not on the glass, so nothing runs under the frame.' },
  { key: 'acid-free', on: /paper|water\s?colou?r|gouache|ink|pastel|print|photograph/i, title: 'Ask what the mat is made of', body: 'Ordinary board yellows and can leave a brown line on the paper it touches. Ask your framer for acid-free or cotton rag board, both behind the work and around it.' },
  { key: 'handling', on: /oil|acrylic|canvas|mixed/i, title: 'Carry a canvas by its sides', body: 'Hold the stretcher at both sides, never by the top bar, and keep your fingers off the back of the canvas. A small push from behind can show up on the painted side as cracks years later.' },
  { key: 'paperwork', title: 'Keep the certificate apart', body: 'Store the Certificate of Authenticity away from the work itself. Photograph the front, the back and the signature on the day it arrives. Insurers and future buyers will ask for all three.' },
  { key: 'editions', on: /photograph|print/i, title: 'How to read an edition number', body: 'A print marked 3/20 is the third in an edition of twenty. The number says how many exist, not how good the print is: number 20 is made to the same standard as number 1.' },
  { key: 'lighting', title: 'Light it warm, and from an angle', body: 'A warm-white LED, around 2700 to 3000 kelvin, set at roughly 30 degrees from the wall, brings out texture and keeps glare off the glass.' },
];

/** Monday of the current week in India, as YYYY-MM-DD. */
export function currentJournalWeek(now = Date.now()) {
  const india = new Date(now + IST_OFFSET);
  const sinceMonday = (india.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), india.getUTCDate() - sinceMonday)).toISOString().slice(0, 10);
}

/** Accepts only a real Monday. */
export function parseJournalWeek(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text && date.getUTCDay() === 1 ? text : '';
}

export function journalWeekLabel(week) {
  return new Date(`${week}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
}

const weekIndex = (week) => Math.round(new Date(`${week}T00:00:00Z`).getTime() / (7 * DAY));
const weekStartsAt = (week) => new Date(`${week}T00:00:00Z`).getTime() - IST_OFFSET;
const idList = (value) => (Array.isArray(value) ? value.map(String).filter(Boolean) : []);
const isMissingTable = (error) => /42P01|PGRST205/.test(String(error?.code || '')) || /weekly_journal_issues.*(does not exist|schema cache)|could not find the table/i.test(String(error?.message || ''));

function hash(value) {
  let result = 2166136261;
  for (const character of String(value)) result = Math.imul(result ^ character.charCodeAt(0), 16777619);
  return result >>> 0;
}

function publicWork(painting) {
  return {
    id: String(painting.id),
    title: painting.title || 'Untitled',
    medium: painting.medium || '',
    dimensions: painting.dimensions || '',
    image_url: painting.image_url || '',
    category: painting.category === 'Photography' ? 'Photography' : 'Painting',
    artist_id: painting.artist_id ? String(painting.artist_id) : '',
    artist_name: painting.artist_name || 'Artiste™ Studio',
    from_art_o_adda: String(painting.organization_name || '').trim() === ART_O_ADDA_NAME,
    created_at: painting.created_at || null,
  };
}

function publicArtist(artist, works) {
  return {
    id: String(artist.id),
    name: artist.artist_name || 'Artist',
    role: artist.creator_role === 'Photographer' ? 'Photographer' : 'Painter',
    place: [artist.city, artist.state].filter(Boolean).join(', '),
    bio: String(artist.bio || '').trim(),
    avatar_url: artist.avatar_url || '',
    from_art_o_adda: String(artist.organization_name || '').trim() === ART_O_ADDA_NAME,
    work_count: works.filter((work) => work.artist_id === String(artist.id)).length,
  };
}

async function loadLiveGallery() {
  const { paintings, artists, galleryError } = await getPublicGalleryData();
  if (galleryError) throw new Error(galleryError);
  const works = paintings.map(publicWork).filter((work) => work.image_url);
  const makers = artists.map((artist) => publicArtist(artist, works));
  try {
    const { data } = await getPublicServerSupabaseClient().from('artists').select('id,created_at').eq('is_approved', true);
    const joined = new Map((data || []).map((row) => [String(row.id), row.created_at]));
    makers.forEach((maker) => { maker.joined_at = joined.get(maker.id) || null; });
  } catch {}
  return { works, makers };
}

function withinWindow(value, week) {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) && time >= weekStartsAt(week) - NEW_WINDOW_DAYS * DAY;
}

/** Takes from the front of the list, at most `perArtist` works by one artist. */
function takeVaried(list, count, perArtist, taken = new Set()) {
  const seen = new Map();
  const chosen = [];
  for (const work of list) {
    if (chosen.length >= count) break;
    const key = work.artist_id || work.artist_name;
    if (taken.has(work.id) || (seen.get(key) || 0) >= perArtist) continue;
    seen.set(key, (seen.get(key) || 0) + 1);
    taken.add(work.id);
    chosen.push(work);
  }
  return chosen;
}

/**
 * Chooses the week's works and artists.
 * The database has no approval date, so "new" means recent and never featured
 * before. A work approved weeks after upload is still announced once.
 */
export function curateSelection({ works, makers, week, featuredWorks = new Set(), featuredArtists = new Set() }) {
  const taken = new Set();
  const newest = [...works].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const shuffled = [...works].sort((a, b) => hash(`${week}:${a.id}`) - hash(`${week}:${b.id}`));
  const unseenFirst = [...shuffled.filter((work) => !featuredWorks.has(work.id)), ...shuffled.filter((work) => featuredWorks.has(work.id))];

  const fresh = takeVaried(newest.filter((work) => !featuredWorks.has(work.id) && withinWindow(work.created_at, week)), 6, 2, taken);
  const artOAdda = takeVaried(unseenFirst.filter((work) => work.from_art_o_adda), 3, 1, taken);
  const collection = fresh.length < 3 ? takeVaried(unseenFirst, 4 - fresh.length, 1, taken) : [];
  const artists = makers
    .filter((maker) => !featuredArtists.has(maker.id) && withinWindow(maker.joined_at, week))
    .sort((a, b) => String(b.joined_at || '').localeCompare(String(a.joined_at || '')))
    .slice(0, 4);

  const mediums = [...fresh, ...collection].map((work) => `${work.medium} ${work.category}`).join(' ');
  const turn = weekIndex(week);
  const relevant = COLLECTING_NOTES.filter((note) => note.on?.test(mediums));
  const general = COLLECTING_NOTES.filter((note) => !note.on);
  const notes = [relevant[turn % Math.max(1, relevant.length)] || general[(turn + 1) % general.length], general[turn % general.length]];

  return {
    new_work_ids: fresh.map((work) => work.id),
    collection_ids: collection.map((work) => work.id),
    art_o_adda_ids: artOAdda.map((work) => work.id),
    artist_ids: artists.map((artist) => artist.id),
    note_keys: [...new Set(notes.map((note) => note.key))],
  };
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const countWord = (count) => NUMBER_WORDS[count] || String(count);
const sentenceCase = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const joinNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

function describeNew(works) {
  const photographs = works.filter((work) => work.category === 'Photography').length;
  const paintings = works.length - photographs;
  const parts = [];
  if (paintings) parts.push(`${countWord(paintings)} new painting${paintings === 1 ? '' : 's'}`);
  if (photographs) parts.push(`${countWord(photographs)} new photograph${photographs === 1 ? '' : 's'}`);
  return joinNames(parts);
}

function writeHeadline({ lead, fresh, artists, week }) {
  if (!lead) return 'Between hangings';
  const options = fresh.length
    ? [`${lead.title}, and what arrived with it`, `New this week: ${lead.title}`, `${lead.artist_name} opens the week`]
    : artists.length
      ? [`Meet ${joinNames(artists.slice(0, 2).map((artist) => artist.name))}`]
      : [`Another look at ${lead.title}`, `${lead.title}, seen slowly`];
  return options[weekIndex(week) % options.length];
}

function writeIntro({ fresh, collection, artists }) {
  const sentences = [];
  if (fresh.length) {
    const names = [...new Set(fresh.map((work) => work.artist_name))];
    const shown = names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${countWord(names.length - 2)} more` : joinNames(names);
    sentences.push(`${sentenceCase(describeNew(fresh))} ${fresh.length === 1 ? 'joins' : 'join'} the collection in this issue, by ${shown}.`);
  } else if (collection.length) {
    sentences.push('There are no new works in this issue, so we went back to the collection and chose a few that reward a second look.');
  }
  if (artists.length) {
    const names = joinNames(artists.map((artist) => `${artist.name}${artist.place ? ` (${artist.place})` : ''}`));
    sentences.push(`We also welcome ${names} to the house.`);
  }
  return sentences.join(' ');
}

/** Turns stored IDs into a complete issue using live data only. */
function composeIssue({ row, live, week, number, isCurrent }) {
  const workById = new Map(live.works.map((work) => [work.id, work]));
  const makerById = new Map(live.makers.map((maker) => [maker.id, maker]));
  const pick = (ids, map) => idList(ids).map((id) => map.get(id)).filter(Boolean);
  const selection = row.selection || {};

  const fresh = pick(selection.new_work_ids, workById);
  let collection = pick(selection.collection_ids, workById);
  const artOAdda = pick(selection.art_o_adda_ids, workById);
  const artists = pick(selection.artist_ids, makerById);

  // Works sell during the week. Keep the current issue full without rewriting it.
  if (isCurrent && fresh.length + collection.length < 3) {
    const shown = new Set([...fresh, ...collection, ...artOAdda].map((work) => work.id));
    const spare = live.works.filter((work) => !shown.has(work.id)).sort((a, b) => hash(`${week}:${a.id}`) - hash(`${week}:${b.id}`));
    collection = [...collection, ...takeVaried(spare, 3 - fresh.length - collection.length, 1)];
  }

  const hostLead = row.host_lead_painting_id ? workById.get(String(row.host_lead_painting_id)) : null;
  const lead = hostLead || fresh[0] || collection[0] || artOAdda[0] || null;
  const others = (list) => list.filter((work) => work.id !== lead?.id);
  const notes = idList(selection.note_keys).map((key) => COLLECTING_NOTES.find((note) => note.key === key)).filter(Boolean).map(({ key, title, body }) => ({ key, title, body }));

  return {
    week,
    week_label: journalWeekLabel(week),
    number,
    headline: String(row.host_headline || '').trim() || writeHeadline({ lead, fresh, artists, week }),
    intro: writeIntro({ fresh, collection, artists }),
    host_note: String(row.host_note || '').trim(),
    lead,
    lead_is_new: Boolean(lead && fresh.some((work) => work.id === lead.id)),
    new_works: others(fresh),
    collection_works: others(collection),
    art_o_adda_works: others(artOAdda),
    artists,
    notes,
  };
}

async function readIssues(supabase) {
  const { data, error } = await supabase.from(TABLE).select(COLUMNS).order('week_start', { ascending: false }).limit(104);
  if (error) throw error;
  return data || [];
}

function featuredBefore(rows, week) {
  const earlier = rows.filter((row) => String(row.week_start) < week);
  return {
    featuredWorks: new Set(earlier.flatMap((row) => idList(row.selection?.new_work_ids))),
    featuredArtists: new Set(earlier.flatMap((row) => idList(row.selection?.artist_ids))),
  };
}

/**
 * Loads a published issue and curates the current week when it is due.
 * `host` also returns the raw edit fields and ignores the published flag.
 */
export async function getWeeklyJournal({ week: requestedWeek = '', host = false } = {}) {
  const currentWeek = currentJournalWeek();
  const live = await loadLiveGallery();
  let rows = [];
  let archiveReady = true;

  try {
    const supabase = requireServiceRole();
    rows = await readIssues(supabase);
    if (!rows.some((row) => String(row.week_start) === currentWeek) && live.works.length) {
      const selection = curateSelection({ ...live, week: currentWeek, ...featuredBefore(rows, currentWeek) });
      // Two simultaneous first visits: the first insert wins, both then read it.
      const { error } = await supabase.from(TABLE).upsert({ week_start: currentWeek, selection }, { onConflict: 'week_start', ignoreDuplicates: true });
      if (error) throw error;
      rows = await readIssues(supabase);
    }
  } catch (error) {
    archiveReady = false;
    if (!isMissingTable(error)) console.error('Weekly Journal archive unavailable:', error?.message || error);
  }

  if (!rows.some((row) => String(row.week_start) === currentWeek)) {
    const selection = curateSelection({ ...live, week: currentWeek, ...featuredBefore(rows, currentWeek) });
    rows = [{ week_start: currentWeek, selection, is_published: true }, ...rows];
  }

  const ordered = [...rows].sort((a, b) => String(a.week_start).localeCompare(String(b.week_start)));
  const numbered = ordered.map((row, index) => ({ row, week: String(row.week_start), number: index + 1 })).reverse();
  const published = numbered.filter((entry) => entry.row.is_published !== false);
  const pool = host ? numbered : published;
  const chosen = pool.find((entry) => entry.week === requestedWeek)
    || (host ? numbered.find((entry) => entry.week === currentWeek) : null)
    || pool[0]
    || null;

  const issue = chosen && live.works.length
    ? composeIssue({ ...chosen, live, isCurrent: chosen.week === currentWeek })
    : null;
  const archive = published.slice(0, 26).map((entry) => ({ week: entry.week, week_label: journalWeekLabel(entry.week), number: entry.number }));

  return {
    issue,
    archive,
    ...(host ? {
      archive_ready: archiveReady,
      edit: chosen ? {
        week: chosen.week,
        host_headline: chosen.row.host_headline || '',
        host_note: chosen.row.host_note || '',
        host_lead_painting_id: chosen.row.host_lead_painting_id || '',
        is_published: chosen.row.is_published !== false,
        curated_at: chosen.row.curated_at || null,
        host_edited_at: chosen.row.host_edited_at || null,
      } : null,
    } : {}),
  };
}

function setupError(error) {
  if (!isMissingTable(error)) return error;
  const friendly = new Error('Run schema-v61-weekly-journal.sql in the Supabase SQL editor once to enable Host edits.');
  friendly.status = 409;
  return friendly;
}

/** Host: choose this week's works again from the live gallery. Host wording is kept. */
export async function recurateCurrentWeek() {
  const week = currentJournalWeek();
  const supabase = requireServiceRole();
  try {
    const [live, rows] = await Promise.all([loadLiveGallery(), readIssues(supabase)]);
    const selection = curateSelection({ ...live, week, ...featuredBefore(rows, week) });
    const { error } = await supabase.from(TABLE).upsert({ week_start: week, selection, curated_at: new Date().toISOString() }, { onConflict: 'week_start' });
    if (error) throw error;
  } catch (error) { throw setupError(error); }
}

/** Host: save optional wording, lead artwork and visibility for this week. */
export async function saveHostEdits({ headline = '', note = '', leadPaintingId = null, isPublished = true }) {
  const week = currentJournalWeek();
  const supabase = requireServiceRole();
  try {
    const { data, error } = await supabase.from(TABLE).update({
      host_headline: headline,
      host_note: note,
      host_lead_painting_id: leadPaintingId,
      is_published: isPublished,
      host_edited_at: new Date().toISOString(),
    }).eq('week_start', week).select('week_start');
    if (error) throw error;
    if (!data?.length) {
      const missing = new Error('This week’s issue has not been curated yet. Choose Curate again, then save.');
      missing.status = 409;
      throw missing;
    }
  } catch (error) { throw setupError(error); }
}
