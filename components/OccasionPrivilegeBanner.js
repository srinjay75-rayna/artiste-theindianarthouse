"use client";

import { useEffect, useState } from 'react';

function isWithinWindow(banner, now = Date.now()) {
  if (!banner?.enabled || !String(banner.message || '').trim()) return false;
  const start = banner.start_at ? new Date(banner.start_at).getTime() : null;
  const end = banner.end_at ? new Date(banner.end_at).getTime() : null;
  if (start !== null && (!Number.isFinite(start) || now < start)) return false;
  if (end !== null && (!Number.isFinite(end) || now > end)) return false;
  return true;
}

export default function OccasionPrivilegeBanner() {
  const [banner, setBanner] = useState(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch('/api/public/announcement-banner', { cache: 'no-store', credentials: 'same-origin' });
        if (!response.ok) return; // Preserve the last known good banner on failed refresh.
        const data = await response.json();
        if (!active || !data || typeof data.enabled !== 'boolean') return;
        setBanner({ enabled: data.enabled, message: String(data.message || '').trim(), start_at: data.start_at || null, end_at: data.end_at || null, scroll_duration_seconds: [24, 14, 11, 7].includes(Number(data.scroll_duration_seconds)) ? Number(data.scroll_duration_seconds) : 14 });
      } catch {
        // A network failure must never clear an already-visible banner.
      }
    };
    load();
    const refreshTimer = window.setInterval(load, 15000);
    const clockTimer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => { active = false; window.clearInterval(refreshTimer); window.clearInterval(clockTimer); };
  }, []);

  const message = String(banner?.message || '').trim();
  if (!isWithinWindow(banner, now) || !message) return null;

  return (
    <aside className="occasion-privilege-banner" style={{ "--artiste-banner-duration": `${banner?.scroll_duration_seconds || 14}s` }} role="status" aria-label="Artiste™ announcement">
      <div className="occasion-privilege-track" aria-live="polite">
        <span>{'\u2728'} {message} {'\u2728'}</span>
        <span aria-hidden="true">{'\u2728'} {message} {'\u2728'}</span>
      </div>
    </aside>
  );
}
