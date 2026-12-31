"use client";

import { usePathname } from 'next/navigation';
import OccasionPrivilegeBanner from '@/components/OccasionPrivilegeBanner';

export default function StorefrontRibbon() {
  const pathname = usePathname();
  if (pathname?.startsWith('/studio-vault-owner') || pathname?.startsWith('/admin')) return null;
  return (
    <div className="w-full">
      <div className="bg-[#2F4239] px-4 py-2 text-center text-[.62rem] font-semibold uppercase tracking-[.22em] text-[#F7F2E7]">Original works · Carefully packed · Free shipping across India</div>
      <OccasionPrivilegeBanner />
    </div>
  );
}
