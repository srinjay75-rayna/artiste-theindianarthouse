"use client";

import { getBrowserSupabase } from '@/lib/supabase-browser';

/** Shared fetch for every request made by the private Host Command Center. */
export async function hostFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  try {
    const { data } = await getBrowserSupabase().auth.getSession();
    const accessToken = data?.session?.access_token;
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  } catch {
    // The existing signed Host cookie remains a valid fallback credential.
  }

  return fetch(url, {
    ...options,
    headers,
    credentials: 'include',
    cache: options.cache || 'no-store',
  });
}
