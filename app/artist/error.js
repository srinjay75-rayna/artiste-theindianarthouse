'use client';

import { useEffect } from 'react';

export default function ArtistPortalError({ error, reset }) {
  useEffect(() => {
    console.error('[Artist Portal] Route-level render failure:', error);
  }, [error]);

  return (
    <main className="paper-grain flex min-h-screen items-center justify-center px-5 py-12">
      <section role="alert" className="w-full max-w-xl rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-7 shadow-soft md:p-9">
        <p className="eyebrow">ARTISTE™ · THE INDIAN ART HOUSE</p>
        <h1 className="mt-3 font-display text-3xl text-[#2F4239]">Your Artist Portal needs to reload.</h1>
        <p className="mt-3 text-sm leading-7 text-[#53615A]">
          The portal encountered an unexpected display error. Your saved artwork, orders and payment records have not been changed by this screen.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" onClick={() => reset()} className="rounded-full bg-[#2F4239] px-5 py-3 text-xs font-bold uppercase tracking-wider text-[#F7F1E3]">
            Reload Artist Portal
          </button>
          <a href="/" className="rounded-full border border-[#B88746] px-5 py-3 text-xs font-bold uppercase tracking-wider text-[#2F4239]">
            Return to Collection
          </a>
        </div>
      </section>
    </main>
  );
}
