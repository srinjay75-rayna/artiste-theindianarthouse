import { MessageCircle, Phone } from 'lucide-react';
import siteConfig from '@/lib/siteConfig';

const whatsappHref = `https://wa.me/${siteConfig.whatsappNumber}`;

export default function ContactBar({ supportPhones = [] }) {
  const phones = (supportPhones.length ? supportPhones : [siteConfig.phoneNumber]).filter(Boolean);
  const phoneHrefFor = (phone) => `tel:${String(phone).replace(/[^+\d]/g, '')}`;
  return (
    <div className="site-chrome site-contact-bar relative z-30 border-b border-[#2F4239] bg-[#2F4239] text-[#F7F2E7]">
      <div className="mx-auto flex min-h-9 max-w-7xl items-center justify-end gap-5 px-5 py-1.5 text-[9px] font-semibold uppercase tracking-[.16em] md:px-10">
        <span className="mr-auto hidden text-[8px] tracking-[.2em] text-[#F7F2E7] sm:block">A considered Indian art house</span>
        <span aria-hidden="true" className="hidden text-[#F7F2E7] sm:inline">·</span>
        {phones.map((phone, index) => <a key={`${phone}-${index}`} href={phoneHrefFor(phone)} className="inline-flex items-center gap-1.5 transition hover:text-white" aria-label={`Call Artiste™ Support at ${phone}`}>
          {index === 0 && <Phone size={12} strokeWidth={1.8} />} <span>{index === 0 ? 'Call Us' : 'Support'} · {phone}</span>
        </a>)}
        <span aria-hidden="true" className="text-[#F7F2E7]">·</span>
        <a href={whatsappHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 transition hover:text-white" aria-label="WhatsApp Artiste™ Support">
          <MessageCircle size={13} strokeWidth={1.8} /> <span>WhatsApp Support</span>
        </a>
      </div>
    </div>
  );
}
