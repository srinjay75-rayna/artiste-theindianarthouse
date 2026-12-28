import { GlobalArtMotionLayer } from '@/components/ArtHouse3DStage';
import SiteMotion from '@/components/SiteMotion';
import './globals.css';
import Script from 'next/script';
import PortalLayoutChrome from '@/components/PortalLayoutChrome';

// 144×144 PNG rendition of the existing Artiste™ crest mark.
// Embedded directly to avoid referencing a potentially missing public asset.
const artisteFavicon = 'data:image/png;base64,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';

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
  icons: {
    icon: [{ url: artisteFavicon, type: 'image/png', sizes: '144x144' }],
    apple: [{ url: artisteFavicon, type: 'image/png', sizes: '144x144' }],
  },
  openGraph: {
    title: 'Artiste™ — The Indian Art House · Original Paintings & Fine-Art Photography',
    description: 'Artiste™ — The Indian Art House · Where Indian Heritage Meets Modern Walls. Every painting & photograph carries a human heartbeat, curated from independent studios and delivered with love.',
    siteName: 'Artiste™ — The Indian Art House',
    url: 'https://artiste-theindianarthouse.vercel.app/',
    type: 'website',
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="apple-touch-icon" href="/artiste-192.png" />
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#2F4239" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
        />
      </head>
      <body>
        <PortalLayoutChrome>{children}</PortalLayoutChrome>
        <GlobalArtMotionLayer />
        <SiteMotion />
        <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}
