import { createClient } from '@supabase/supabase-js';

const BASE_URL = 'https://artiste-theindianarthouse.vercel.app';

function toArtistSlug(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export default async function sitemap() {
  const staticEntries = [
    {
      url: BASE_URL,
      changeFrequency: 'weekly',
      priority: 1.0,
    },
    {
      url: `${BASE_URL}/artists`,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: `${BASE_URL}/journal`,
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/shipping-returns`,
      changeFrequency: 'monthly',
      priority: 0.5,
    },
  ];

  let artistEntries = [];

  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    // Skip the Supabase query when environment variables are unavailable.
    if (supabaseUrl && supabaseAnonKey) {
      const supabase = createClient(supabaseUrl, supabaseAnonKey);

      const { data, error } = await supabase
        .from('artists')
        .select('id,artist_name')
        .eq('is_approved', true)
        .eq('is_suspended', false);

      if (!error && Array.isArray(data)) {
        artistEntries = data
          .filter((artist) => artist?.id !== null && artist?.id !== undefined)
          .map((artist) => ({
            url: `${BASE_URL}/artists/${toArtistSlug(artist.artist_name) || artist.id}`,
            changeFrequency: 'weekly',
            priority: 0.7,
          }));
      }
    }
  } catch (error) {
    // Sitemap generation must never fail because of a Supabase query.
    console.error('Sitemap artist query failed:', error);
  }

  return [...staticEntries, ...artistEntries];
}
