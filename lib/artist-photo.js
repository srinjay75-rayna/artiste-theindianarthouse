function storageObjectPath(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const match = url.pathname.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/artist-profiles\/(.+)$/i);
    if (match) return decodeURIComponent(match[1]).replace(/^\/+/, '');
  } catch {
    // A storage object key may be stored directly rather than as a URL.
  }
  const normalized = raw.replace(/^\/+/, '').replace(/^artist-profiles\//i, '');
  return /^[a-f0-9-]{20,64}\/[a-f0-9-]{20,64}\.(?:jpg|jpeg|png|webp|avif)$/i.test(normalized)
    ? normalized
    : '';
}

function withCacheVersion(value, revision) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (revision) url.searchParams.set('artiste-profile-v', String(revision));
    return url.toString();
  } catch {
    return raw;
  }
}

/** Resolve the saved profile_photo_url first, refreshing Supabase storage URLs
 * when possible and retaining a safe public/external URL fallback. */
export async function resolveArtistProfilePhotoUrl(supabase, artist) {
  const savedValue = String(artist?.profile_photo_url || artist?.avatar_url || '').trim();
  if (!savedValue) return '';
  const revision = artist?.updated_at || artist?.created_at || '';
  const path = storageObjectPath(savedValue);

  if (path && supabase?.storage) {
    try {
      const { data, error } = await supabase.storage
        .from('artist-profiles')
        .createSignedUrl(path, 60 * 60 * 24 * 30);
      if (!error && data?.signedUrl) return withCacheVersion(data.signedUrl, revision || path);
    } catch (error) {
      console.warn('Could not refresh the Artist profile photo signed URL:', error?.message || error);
    }
    try {
      const publicUrl = supabase.storage.from('artist-profiles').getPublicUrl(path)?.data?.publicUrl;
      if (publicUrl) return withCacheVersion(publicUrl, revision || path);
    } catch (error) {
      console.warn('Could not resolve the public Artist profile photo URL:', error?.message || error);
    }
  }

  return withCacheVersion(savedValue, revision);
}
