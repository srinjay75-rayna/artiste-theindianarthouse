import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';

export const runtime = 'nodejs';
export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401 });
  try {
    const form = await request.formData();
    const file = form.get('file');
    const frameId = String(form.get('frameId') || '').trim();
    if (!/^[a-z0-9_-]{1,60}$/i.test(frameId)) return NextResponse.json({ error: 'Invalid frame reference.' }, { status: 400 });
    if (!file || typeof file.arrayBuffer !== 'function') return NextResponse.json({ error: 'Choose a moulding / corner reference photo.' }, { status: 400 });
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size <= 0 || file.size > 5 * 1024 * 1024) return NextResponse.json({ error: 'Frame photos must be JPG, PNG or WebP and no larger than 5 MB.' }, { status: 400 });
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `art-o-adda/${frameId}-${Date.now()}.${ext}`;
    const supabase = requireServiceRole();
    const { error } = await supabase.storage.from('photography-frame-catalogue').upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: true, cacheControl: '31536000' });
    if (error) throw error;
    const { data } = supabase.storage.from('photography-frame-catalogue').getPublicUrl(path);
    if (!data?.publicUrl) throw new Error('Could not generate the uploaded frame photo URL.');
    return NextResponse.json({ ok: true, image_url: data.publicUrl, path });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not upload the Art O Adda frame photo.' }, { status: 500 });
  }
}
