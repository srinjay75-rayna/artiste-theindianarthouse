import { MessageCircle, Phone } from 'lucide-react';
import siteConfig from '@/lib/siteConfig';

const whatsappHref = `https://wa.me/${siteConfig.whatsappNumber}`;

export default function ContactBar({ supportPhones = [] }) {
  const phones = (supportPhones.length ? supportPhones : [siteConfig.phoneNumber]).filter(Boolean);
  const phoneHrefFor = (phone) => `tel:${String(phone).replace(/[^+\d]/g, '')}`;
  return (
    <div className="site-chrome site-contact-bar relative z-30 border-b border-[#2F4239] bg-[#2F4239] text-[#F7F2E7]">
      <div className="mx-auto flex min-h-9 w-[92vw] max-w-none flex-wrap items-center justify-center gap-x-3 gap-y-1 px-[max(8px,1.2vw)] py-2 text-[.5rem] font-semibold uppercase tracking-[.10em] sm:justify-end sm:gap-x-5 sm:py-1.5 sm:text-[.56rem] sm:tracking-[.16em]">
        <span className="mr-auto hidden whitespace-nowrap text-[.5rem] tracking-[.2em] text-[#F7F2E7] sm:block">A considered Indian art house</span>
        <span aria-hidden="true" className="hidden text-[#F7F2E7] sm:inline">·</span>
        {phones.map((phone, index) => <a key={`${phone}-${index}`} href={phoneHrefFor(phone)} className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap transition hover:text-white" aria-label={`Call Artiste™ Support at ${phone}`}>
          {index === 0 && <Phone className="h-[.7rem] w-[.7rem]" strokeWidth={1.8} />} <span>{index === 0 ? 'Call Us' : 'Support'} · {phone}</span>
        </a>)}
        <span aria-hidden="true" className="hidden text-[#F7F2E7] sm:inline">·</span>
        <a href={whatsappHref} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap transition hover:text-white" aria-label="WhatsApp Artiste™ Support">
          <MessageCircle className="h-[.75rem] w-[.75rem]" strokeWidth={1.8} /> <span>WhatsApp Support</span>
        </a>
      </div>
    </div>
  );
}
