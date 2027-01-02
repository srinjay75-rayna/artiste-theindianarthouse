'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Feather, LockKeyhole, PencilLine } from 'lucide-react';
import { ArtisteLogoMark } from '@/components/ArtisteLogo';
import PasswordInput from '@/components/PasswordInput';
import { Portrait } from '@/components/JournalPosts';
import { journalDate } from '@/lib/journal-posts';
import styles from './desk.module.css';
import OpenJournal from './OpenJournal';

function Manuscript() {
  return <svg aria-hidden="true" viewBox="0 0 220 148" className="mx-auto w-48 md:w-60">
    <g transform="rotate(-6 110 80)">
      <rect x="26" y="26" width="154" height="108" rx="7" fill="#14241d"/>
      <rect x="30" y="21" width="149" height="106" rx="5" fill="#c49a54"/>
      <rect x="33" y="17" width="146" height="106" rx="5" fill="#fcf6e9"/>
      <path stroke="#d5c5aa" d="M54 17v106M65 44h94M65 57h79M65 70h88M65 83h75M65 103h94"/>
      <path className={styles.ink} pathLength="100" stroke="#324d40" strokeWidth="2" fill="none" d="M66 99q13 -20 9 -5t13 -1t8 0t12 2t10 0t8 0l12 4"/>
      <g className={styles.pen}>
        <path fill="#b78433" d="M66 99l6 -21 12 10z"/>
        <path stroke="#20372e" strokeWidth="2" d="M66 99l11 -14"/>
        <path fill="#20372e" stroke="#dab472" strokeWidth="2" d="M71 79l63 -66q13 -7 12 9L84 89z"/>
        <path stroke="#dab472" strokeWidth="3" d="M80 70l12 10m19 -32 24 -25"/>
      </g>
    </g>
  </svg>;
}

const empty = { title: '', body: '' };

export default function WriterDesk({ author, posts }) {
  const router = useRouter();
  const [owner, setOwner] = useState(false);
  const [panel, setPanel] = useState('list');
  const [entry, setEntry] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const endpoint = '/api/journal/writer?slug=' + encodeURIComponent(author.slug);
  useEffect(() => {
    let active = true;
    fetch(endpoint).then(r => r.json()).then(data => {
      if (active && data.owner) setOwner(true);
    }).catch(() => {});
    return () => { active = false; };
  }, [endpoint]);

  async function request(action, payload) {
    const options = payload ? {
      method:'POST', headers:{'X-Journal':'writer'},
      body: payload instanceof FormData ? payload : JSON.stringify(payload),
    } : {};
    const response = await fetch(endpoint + '&' + action, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  }

  function open(next) {
    setNotice('');
    setPanel(next);
  }

  async function run(action) {
    setBusy(true);
    setNotice('');
    try { await action(); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Unable to save. Check your connection and sign-in, then try again.'); }
    finally { setBusy(false); }
  }

  function edit(id) {
    run(async () => {
      setEntry(await request('id=' + encodeURIComponent(id)));
      open('write');
      window.scrollTo(0,0);
    });
  }

  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    run(async () => {
      if (panel === 'login') {
        await request('action=login', {passcode: fields.get('passcode')});
        setOwner(true);
        open('list');
        return;
      }
      if (panel === 'profile') {
        await request('action=profile', fields);
        open('list');
        setNotice('Your public profile has been updated.');
      } else {
        await request('action=publish', entry);
        setEntry(empty);
        open('list');
        setNotice(entry.id ? 'Your changes are live.' : 'Your journal is live.');
      }
      router.refresh();
    });
  }

  return <main className="paper-grain min-h-screen text-[#21362d]">
    <div className="mx-auto max-w-6xl px-5 pb-20">
      <header className="flex flex-wrap items-center justify-between gap-2 py-7">
        <a className="flex items-center gap-1 font-display text-xl sm:gap-3 sm:text-3xl" href="/"><ArtisteLogoMark size={42}/> Artiste™</a>
        <a className="btn-primary" href="/journal">The Journal ↗</a>
      </header>
      <div className="grid items-start gap-9 md:grid-cols-[320px_minmax(0,1fr)] lg:gap-16">
        <aside className={styles.cover + ' rounded-2xl p-8 text-center text-[#FCF6EA]'}>
          <Manuscript/>
          <div className="my-5 flex justify-center"><Portrait author={author} large/></div>
          <h1 className="break-words font-display text-4xl">{author.name}</h1>
          <p className="my-3 break-words font-display text-xl italic text-[#E7C993]">{author.description}</p>
          <p className="whitespace-pre-wrap break-words text-sm leading-7">{author.bio}</p>
          <button disabled={busy} className="btn-secondary mt-6" onClick={() => owner ? run(async () => {
            await request('action=logout', {});
            setOwner(false);
            setEntry(empty);
            open('list');
          }) : open('login')}><LockKeyhole size={14}/>{owner ? 'Sign out' : 'Journal Super Admin'}</button>
        </aside>
        <section className="min-w-0 py-4">
          <p className="eyebrow flex items-center gap-2"><Feather size={15}/>{owner ? 'Journal Super Admin' : 'The Artiste™ Journal'}</p>
          <h2 className="mb-6 mt-3 font-display text-5xl">{{list: owner ? 'My journals' : 'Published journals', login:'Writer sign-in', profile:'Public profile', write:entry.id ? 'Edit journal' : 'New journal'}[panel]}</h2>
          {notice && <p role="status" className="mb-5 rounded-xl bg-[#EEE4CF] p-4 text-sm">{notice}</p>}
          {panel === 'list' ? <>
            {owner && <div className="mb-7 flex flex-wrap items-center gap-6">
              <button className="btn-primary" disabled={busy} onClick={() => { setEntry(empty); open('write'); }}><PencilLine size={16}/> Write a journal</button>
              <button disabled={busy} className="btn-secondary" onClick={() => open('profile')}>Edit profile</button>
            </div>}
            {!posts.length && <p className="text-muted">{owner ? 'Your first journal will appear here when you post it.' : 'The first entry is yet to come.'}</p>}
            {posts.map(post => <div key={post.id} className="flex items-center justify-between gap-4 border-t border-[#D5C5AA] py-6">
              <a className="min-w-0 break-words hover:underline" href={`/journal/read/${post.id}`}><time className="eyebrow">{journalDate(post.published_at)}</time><h3 className="mt-2 font-display text-3xl">{post.title}</h3></a>
              {owner && <button disabled={busy} className="btn-secondary" onClick={() => edit(post.id)}>Edit</button>}
            </div>)}
          </> : <form key={panel} onSubmit={submit}>
            <fieldset disabled={busy} className="grid min-w-0 gap-5 disabled:opacity-60">
              {panel === 'login' ? <>
                <label>Journal passcode<PasswordInput name="passcode" autoComplete="current-password" required/></label>
              </> : panel === 'profile' ? <>
                <label>Profile photo · JPEG, PNG or WebP up to 2 MB<input className="field mt-2" type="file" accept="image/jpeg,image/png,image/webp" name="portrait"/></label>
                <label>Byline<input className="field mt-2" name="name" defaultValue={author.name} maxLength={100} required/></label>
                <label>Short introduction<input className="field mt-2" name="description" defaultValue={author.description} maxLength={150} placeholder="Writer based in Kolkata"/></label>
                <label>About me<textarea className="field mt-2" name="bio" defaultValue={author.bio} rows={7} maxLength={3000}/></label>
              </> : <>
                <label>Title<input className="field mt-2" required maxLength={180} value={entry.title} onChange={e => setEntry({...entry,title:e.target.value})}/></label>
                <label>Journal text<textarea className="field mt-2" style={{fontFamily:'Georgia,serif',fontSize:18,lineHeight:1.8}} required rows={12} maxLength={60000} value={entry.body} onChange={e => setEntry({...entry,body:e.target.value})}/></label>
                <p className="text-sm text-muted">Written by {author.name} · Changes appear publicly as soon as you {entry.id ? 'save' : 'post'}.</p>
              </>}
              <div className="flex flex-wrap items-center gap-4">
                <button className="btn-primary">{busy ? 'Please wait…' : panel === 'login' ? 'Sign in' : panel === 'profile' ? 'Save profile' : entry.id ? 'Save changes' : 'Post'}</button>
                <button type="button" className="btn-secondary" onClick={() => open('list')}>Cancel</button>
              </div>
            </fieldset>
          </form>}
          {(panel === 'list' || panel === 'login') && <OpenJournal/>}
        </section>
      </div>
    </div>
  </main>;
}
