import { randomUUID } from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';

const bucket = 'artiste-writer-journals';
export const writers = {
  'arundhati-basu': { name: 'Arundhati Basu', passcode: () => process.env.ARUNDHATI_BASU_PASSCODE },
};

function files() {
  return requireServiceRole().storage.from(bucket);
}

function missing(error) {
  return Number(error?.statusCode) === 404 || /not found|does not exist/i.test(error?.message);
}

export async function prepareStorage() {
  const storage = requireServiceRole().storage;
  const current = await storage.getBucket(bucket);
  if (current.data?.public === false) return;
  if (!missing(current.error)) throw current.error || new Error('Expected private journal storage');
  const { error } = await storage.createBucket(bucket, { public: false, fileSizeLimit: 2097152 });
  if (error && (await storage.getBucket(bucket)).data?.public !== false) throw error;
}

async function download(path) {
  const { data, error } = await files().download(path);
  if (missing(error)) return null;
  if (error) throw error;
  return data;
}

async function read(path) {
  const file = await download(path);
  return file ? JSON.parse(await file.text()) : null;
}

async function write(path, data, upsert) {
  const { error } = await files().upload(path, Buffer.from(JSON.stringify(data)), {
    upsert, contentType: 'application/json', cacheControl: '0',
  });
  if (error) throw error;
}

export async function profile(slug) {
  if (!Object.hasOwn(writers, slug)) return null;
  return { slug, name: writers[slug].name, description: '', bio: '', ...await read('profiles/' + slug + '.json') };
}

export async function saveProfile(slug, values, file) {
  const previous = await profile(slug);
  if (file?.size) {
    const id = randomUUID();
    const { error } = await files().upload('portraits/' + id, file, { contentType: file.type });
    if (error) throw error;
    values.portrait = id;
  }
  await write('profiles/' + slug + '.json', { ...previous, ...values }, true);
}

export function portrait(id) {
  return /^[a-f0-9-]{36}$/.test(id) ? download('portraits/' + id) : null;
}

function postPath(id) {
  return 'entries/' + id + '.json';
}

export async function entry(id) {
  if (!/^\d{13}-[a-f0-9-]{36}$/.test(id)) return null;
  return read(postPath(id));
}

export async function publish(slug, id, values) {
  const previous = id ? await entry(id) : null;
  if (id && previous?.slug !== slug) return false;
  const post = previous || { slug, id: Date.now() + '-' + randomUUID(), published_at: new Date().toISOString() };
  await write(postPath(post.id), { ...post, ...values }, Boolean(id));
  return true;
}

export async function latestPosts(offset, limit) {
  const { data, error } = await files().list('entries', { offset, limit, sortBy: { column: 'name', order: 'desc' } });
  if (missing(error)) return [];
  if (error) throw error;
  const authors = new Map();
  const posts = await Promise.all(data.map(async file => {
    const post = await entry(file.name.replace(/\.json$/, ''));
    if (!post) return null;
    const { id, title, published_at, body, slug } = post;
    if (!authors.has(slug)) authors.set(slug, profile(slug));
    return { id, title, published_at, excerpt: body.slice(0,220), author: await authors.get(slug) };
  }));
  return posts.filter(Boolean);
}

export async function authorPosts(slug) {
  const result = [];
  for (let start = 0; ; start += 20) {
    const posts = await latestPosts(start, 20);
    for (const post of posts) {
      if (post.author.slug === slug) result.push({ id:post.id, title:post.title, published_at:post.published_at });
    }
    if (posts.length < 20) return result;
  }
}
