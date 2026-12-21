const BASE_URL = 'https://artiste-theindianarthouse.vercel.app';

export default function robots() {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/admin',
        '/account',
        '/artist',
        '/api',
      ],
    },
    sitemap: `${BASE_URL}/sitemap.xml`,
  };
}
