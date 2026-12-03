"use client";

import { usePathname } from 'next/navigation';
import OccasionPrivilegeBanner from '@/components/OccasionPrivilegeBanner';

export default function StorefrontRibbon() {
  const pathname = usePathname();
  if (pathname?.startsWith('/studio-vault-owner') || pathname?.startsWith('/admin')) return null;
  return (
    <div className="w-full">
      <div className="bg-[#18221D] px-4 py-2 text-center text-[10px] font-semibold uppercase tracking-[.22em] text-[#FAF3E3]">Original works · Carefully packed · Delivered across India</div>
      <OccasionPrivilegeBanner />
    </div>
  );
}
