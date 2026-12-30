import { GlobalArtMotionLayer } from '@/components/ArtHouse3DStage';
import SiteMotion from '@/components/SiteMotion';
import AppRegistration from '@/components/AppRegistration';
import './globals.css';
import Script from 'next/script';
import PortalLayoutChrome from '@/components/PortalLayoutChrome';

const websiteJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'Artiste™ — The Indian Art House',
  alternateName: ['Artiste', 'Artiste The Indian Art House'],
  url: 'https://artiste-theindianarthouse.vercel.app/',
};

export const metadata = {
  title: 'Artiste™ — The Indian Art House · Original Paintings & Fine-Art Photography',
  description: 'Artiste™ — The Indian Art House · Where Indian Heritage Meets Modern Walls. Every painting & photograph carries a human heartbeat, curated from independent studios and delivered with love.',
  applicationName: 'Artiste™ — The Indian Art House',
  manifest: '/manifest.json',
  appleWebApp: { capable: true, title: 'Artiste', statusBarStyle: 'default' },
  icons: {
    icon: [
      { url: '/artiste-48.png?v=2', type: 'image/png', sizes: '48x48' },
      { url: '/artiste-192.png?v=2', type: 'image/png', sizes: '192x192' },
    ],
    apple: [{ url: '/apple-touch-icon.png?v=2', type: 'image/png', sizes: '180x180' }],
  },
  openGraph: {
    title: 'Artiste™ — The Indian Art House · Original Paintings & Fine-Art Photography',
    description: 'Artiste™ — The Indian Art House · Where Indian Heritage Meets Modern Walls. Every painting & photograph carries a human heartbeat, curated from independent studios and delivered with love.',
    siteName: 'Artiste™ — The Indian Art House',
    url: 'https://artiste-theindianarthouse.vercel.app/',
    type: 'website',
  },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#2F4239',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600;700&family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500;1,600&family=Montserrat:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
        />
      </head>
      <body>
        <PortalLayoutChrome>{children}</PortalLayoutChrome>
        <GlobalArtMotionLayer />
        <SiteMotion />
        <AppRegistration />
        <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}
