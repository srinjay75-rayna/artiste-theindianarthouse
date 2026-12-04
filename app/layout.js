import './globals.css';
import Script from 'next/script';
import PortalLayoutChrome from '@/components/PortalLayoutChrome';

export const metadata = {
  title: 'Artiste™ — The Indian Art House · Original Paintings & Fine-Art Photography',
  description: 'Artiste™ — The Indian Art House · Where Indian Heritage Meets Modern Walls. Every painting & photograph carries a human heartbeat, curated from independent studios and delivered with love.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <PortalLayoutChrome>{children}</PortalLayoutChrome>
        <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}
