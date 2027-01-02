import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { enforceRateLimit, readJsonBody } from '@/lib/request-guard';
import { writers, prepareStorage, entry, saveProfile, publish, latestPosts, portrait } from '@/lib/journal-store';

const ttl = 43200;
const cookie = 'artiste_journal';
const headers = { 'Cache-Control':'private, no-store' };
const json = (body, status = 200) => NextResponse.json(body, { status, headers });
const fail = (error, status) => json({ error }, status);
const same = (a,b) => timingSafeEqual(...[a,b].map(s => createHash('sha256').update(s).digest()));
function token(slug, time) {
  return time + '.' + createHmac('sha256',process.env.SUPABASE_SERVICE_ROLE_KEY)
    .update(JSON.stringify(['journal', slug, time, writers[slug].passcode()])).digest('hex');
}
function authorized(request, slug) {
  const value = request.cookies.get(cookie)?.value || '';
  const time = value.split('.')[0];
  const age = Date.now() - Number(time);
  return Boolean(writers[slug].passcode() && age >= 0 && age < ttl * 1000 && same(value,token(slug,time)));
}
function session(slug) {
  const response = json({ok:true});
  response.cookies.set(cookie, slug ? token(slug,String(Date.now())) : '', {
    path:'/api/journal/writer', httpOnly:true, sameSite:'strict', secure:process.env.NODE_ENV === 'production', maxAge:slug ? ttl : 0,
  });
  return response;
}

export async function GET(request) {
  const params = request.nextUrl.searchParams;
  try {
    if (params.has('latest')) return json(await latestPosts(0,3));
    if (params.has('portrait')) {
      const image = await portrait(params.get('portrait'));
      return image ? new Response(image, { headers:{'Content-Type':image.type,'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'",'Cache-Control':'public,max-age=86400'} }) : new Response(null,{status:404});
    }
    const slug = params.get('slug');
    if (!Object.hasOwn(writers,slug)) return fail('Unknown writer.',404);
    const owner = authorized(request,slug);
    if (!params.has('id')) return json({owner});
    if (!owner) return fail('Please sign in again.',401);
    const post = await entry(params.get('id'));
    return post?.slug === slug ? json(post) : fail('Journal not found.',404);
  } catch { return fail('Journal unavailable.',503); }
}

export async function POST(request) {
  if (request.headers.get('x-journal') !== 'writer') return fail('Invalid request.',403);
  try {
    const slug = request.nextUrl.searchParams.get('slug');
    if (!Object.hasOwn(writers,slug)) return fail('Unknown writer.',404);
    const action = request.nextUrl.searchParams.get('action');
    if (action === 'logout') return session(null);
    if (action === 'login') {
      const expected = writers[slug].passcode();
      if (!expected) return fail('Journal sign-in is awaiting activation.',503);
      const rate = await enforceRateLimit(request,{scope:'journal-login',limit:8,windowSeconds:600});
      if (!rate.allowed) return fail('Please try signing in later.',rate.unavailable ? 503 : 429);
      const {passcode} = await readJsonBody(request,4096);
      if (typeof passcode !== 'string' || !same(passcode,expected)) return fail('Incorrect journal passcode.',401);
      await prepareStorage();
      return session(slug);
    }
    if (!authorized(request,slug)) return fail('Please sign in again.',401);
    if (action === 'profile' || action === 'portrait') {
      if (Number(request.headers.get('content-length')) > 2200000) return fail('Photo too large.',413);
      const fields = await request.formData();
      const file = fields.get('portrait');
      if (action === 'portrait' && !file?.size) return fail('Choose a photo.',400);
      if (file?.size && (file.size > 2097152 || !['image/jpeg','image/png','image/webp'].includes(file.type))) return fail('Choose a JPEG, PNG or WebP up to 2 MB.',400);
      if (action === 'portrait') {
        await saveProfile(slug,{},file);
        return json({ok:true});
      }
      const name = String(fields.get('name') || '').trim();
      const description = String(fields.get('description') || '').trim();
      const bio = String(fields.get('bio') || '').trim();
      if (!name || name.length > 100 || description.length > 150 || bio.length > 3000) return fail('Check your profile fields.',400);
      await saveProfile(slug,{name,description,bio},file);
    } else if (action === 'publish') {
      const {id,title,body} = await readJsonBody(request,400000);
      if (typeof title !== 'string' || !title.trim() || title.length > 180 || typeof body !== 'string' || !body.trim() || body.length > 60000) return fail('Check your title and journal text.',400);
      if (!await publish(slug,id,{title:title.trim(),body:body.trim()})) return fail('Journal not found.',404);
    } else return fail('Unknown action.',400);
    return json({ok:true});
  } catch (error) {
    console.error('Journal write failed',error?.message);
    return fail('Could not complete your request. Please try again.',503);
  }
}
