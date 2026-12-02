"use client";
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

export default function OccasionPrivilegeBanner() {
  const pathname = usePathname();
  const [banner, setBanner] = useState('');
  const [host, setHost] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/session', { cache: 'no-store', credentials: 'include' })
      .then((response) => response.json().catch(() => ({})))
      .then((data) => { if (active) setHost(Boolean(data.authenticated)); })
      .catch(() => { if (active) setHost(false); });
    return () => { active = false; };
  }, [pathname]);

  useEffect(() => {
    let active = true;
    const load = () => fetch('/api/occasion-banner', { cache: 'no-store' })
      .then(async (response) => response.ok ? response.json() : { active: false })
      .then((data) => { if (active) setBanner(data.active && data.message ? String(data.message).trim() : ''); })
      .catch(() => { if (active) setBanner(''); });
    load();
    const timer = window.setInterval(load, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const hostRoute = pathname?.startsWith('/studio-vault-owner') || pathname?.startsWith('/admin');
  if (!banner || host || hostRoute) return null;
  return <aside className="occasion-privilege-banner" role="status" aria-label="Artiste announcement">
    <span className="occasion-privilege-label">A note from the Host</span>
    <span className="occasion-privilege-message">{banner}</span>
  </aside>;
}
