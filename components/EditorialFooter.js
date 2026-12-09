import Link from 'next/link';
import { ArrowUpRight, Instagram, Mail, MapPin, MessageCircle, Phone, ShieldCheck } from 'lucide-react';
import siteConfig from '@/lib/siteConfig';
import ArtisteLogo from '@/components/ArtisteLogo';

const whatsappHref = `https://wa.me/${siteConfig.whatsappNumber}`;

export default function EditorialFooter({ supportPhones = [] }) {
  const phones = (supportPhones.length ? supportPhones : [siteConfig.phoneNumber]).filter(Boolean);
  const phoneHrefFor = (phone) => `tel:${String(phone).replace(/[^+\d]/g, '')}`;
  return (
    <footer className="site-chrome site-footer relative overflow-hidden border-t border-[#D5C5AA] bg-[#F9F4EA] text-[#18221D]">
      <div className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full border border-[#c8b39a]/35" />
      <div className="mx-auto grid w-[92vw] max-w-none gap-10 px-[max(12px,2vw)] py-12 md:grid-cols-[1.15fr_.85fr_1fr] md:py-16">
        <div>
<ArtisteLogo size={48} subtitle="THE INDIAN ART HOUSE" />
          <p className="mt-5 max-w-sm text-sm leading-7 text-[#74695e]">Artiste™ — The Indian Art House · Where Indian Heritage Meets Modern Walls. Every painting &amp; photograph carries a human heartbeat — curated from independent studios and delivered with love.</p>
          <a href={siteConfig.instagramUrl} target="_blank" rel="noreferrer" aria-label="Visit Artiste™ on Instagram" className="mt-5 inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#cbbdae] text-[#8c4a37] transition hover:-translate-y-0.5 hover:bg-[#F9F4EA]"><Instagram size={17} strokeWidth={1.7} /></a>
        </div>

        <div>
          <p className="eyebrow">Explore Artiste™</p>
          <nav className="mt-5 grid gap-3 text-sm text-[#62584e]">
            <Link href="/#gallery" className="w-fit transition hover:text-[#A6722E]">Gallery <ArrowUpRight className="ml-1 inline" size={12} /></Link>
            <Link href="/artists" className="w-fit transition hover:text-[#A6722E]">Our Artists</Link>
            <Link href="/photography" className="w-fit transition hover:text-[#A6722E]">Fine-Art Photography</Link>
            <Link href="/#journal" className="w-fit transition hover:text-[#A6722E]">Journal · Indian Art &amp; Decor</Link>
            <Link href="/account" className="w-fit transition hover:text-[#A6722E]">For Cuṣtomers</Link>
            <Link href="/shipping-returns" className="w-fit transition hover:text-[#A6722E]">Shipping &amp; Returns</Link>
          </nav>
        </div>

        <div>
          <p className="eyebrow">Customer Support &amp; Contact Us</p>
          <p className="mt-5 text-sm leading-6 text-[#74695e]">Questions about an artwork, delivery or an order? We would be glad to help.</p>
          <div className="mt-4 grid gap-3 text-sm text-[#62584e]">
            <a href={`mailto:${siteConfig.supportEmail}`} className="inline-flex w-fit items-center gap-2 transition hover:text-[#A6722E]"><Mail size={15} /> {siteConfig.supportEmail}</a>
            {phones.map((phone, index) => <a key={`${phone}-${index}`} href={phoneHrefFor(phone)} className="inline-flex w-fit items-center gap-2 transition hover:text-[#A6722E]"><Phone size={15} /> {phone}</a>)}
            <a href={whatsappHref} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-2 transition hover:text-[#A6722E]"><MessageCircle size={15} /> WhatsApp Support</a>
          </div>
          <Link href="/shipping-returns" className="mt-5 inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.14em] text-[#A6722E] hover:underline"><ShieldCheck size={14} /> Read our delivery promise <ArrowUpRight size={13} /></Link>
        </div>
      </div>

      <div className="border-t border-[#dcd1c3] px-5 py-5 md:px-10">
        <div className="mx-auto flex w-[92vw] max-w-none flex-col gap-2 px-[max(12px,2vw)] text-[.58rem] uppercase tracking-[.14em] text-[#887c70] sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} Artiste™. All rights reserved.</span>
          <span className="font-medium normal-case tracking-[.08em] text-[#76695c]">{siteConfig.foundersCredit}</span>
        </div>
      </div>
    </footer>
  );
}
