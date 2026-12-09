import siteConfig from '@/lib/siteConfig';

const whatsappHref = `https://wa.me/${siteConfig.whatsappNumber}`;

export default function ContactBar() {
  return (
    <div className="site-chrome site-contact-bar relative z-30 border-b border-[#2F4239] bg-[#2F4239] text-[#F7F2E7]">
      <div className="site-contact-bar-inner relative mx-auto flex min-h-9 w-[92vw] max-w-none items-center justify-center px-[max(8px,1.2vw)] py-2 font-semibold uppercase tracking-[.10em] sm:py-1.5 sm:tracking-[.16em]">
        <span className="max-w-[calc(100%-3.5rem)] whitespace-nowrap text-center text-[.75rem] tracking-[.14em] sm:text-[.8rem] sm:tracking-[.18em]">
          A CONSIDERED INDIAN ART HOUSE
        </span>

        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="WhatsApp Support"
          className="absolute right-4 top-1/2 inline-flex -translate-y-1/2 items-center justify-center rounded-full p-1.5 text-[#F7F2E7] transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F7F2E7] sm:right-8"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            className="h-5 w-5 sm:h-[1.35rem] sm:w-[1.35rem]"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M20.2 3.8A11.55 11.55 0 0 0 12 0C5.45 0 .12 5.33.12 11.88c0 2.09.55 4.13 1.59 5.94L0 24l6.34-1.66a11.84 11.84 0 0 0 5.66 1.44h.01c6.55 0 11.88-5.33 11.88-11.88 0-3.17-1.23-6.15-3.69-8.1ZM12 21.75h-.01a9.84 9.84 0 0 1-5.01-1.37l-.36-.21-3.76.99 1-3.66-.24-.38a9.84 9.84 0 0 1-1.51-5.24C2.11 6.5 6.62 2 12.01 2a9.81 9.81 0 0 1 6.99 2.9 9.81 9.81 0 0 1 2.89 6.99c0 5.44-4.45 9.86-9.89 9.86Z"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinejoin="round"
            />
            <path
              d="M17.16 14.1c-.28-.14-1.64-.81-1.9-.9-.25-.09-.44-.14-.62.14-.19.28-.72.9-.88 1.09-.16.19-.32.21-.6.07-.28-.14-1.18-.43-2.25-1.37-.83-.74-1.39-1.65-1.55-1.93-.16-.28-.02-.43.12-.57.13-.13.28-.32.42-.48.14-.16.19-.28.28-.46.09-.19.05-.35-.02-.49-.07-.14-.62-1.5-.85-2.05-.22-.53-.45-.46-.62-.47h-.53c-.19 0-.49.07-.74.35-.25.28-.97.95-.97 2.31s.99 2.68 1.13 2.86c.14.19 1.95 2.98 4.73 4.18.66.28 1.17.45 1.57.57.66.21 1.26.18 1.74.11.53-.08 1.64-.67 1.87-1.32.23-.65.23-1.21.16-1.32-.07-.12-.25-.19-.53-.33Z"
              fill="currentColor"
            />
          </svg>
        </a>
      </div>
    </div>
  );
}
