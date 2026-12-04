"use client";

import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';

function messageHash(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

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

  const message = useMemo(() => String(banner?.message || '').trim(), [banner]);
  const dismissKey = message ? `artiste_banner_dismissed_${messageHash(message)}` : '';
  const [dismissedKey, setDismissedKey] = useState('');
  useEffect(() => {
    if (!dismissKey) { setDismissedKey(''); return; }
    try { setDismissedKey(window.localStorage.getItem(dismissKey) === '1' ? dismissKey : ''); }
    catch { setDismissedKey(''); }
  }, [dismissKey]);

  if (!isWithinWindow(banner, now) || !message || dismissedKey === dismissKey) return null;
  const dismiss = () => {
    try { window.localStorage.setItem(dismissKey, '1'); } catch { /* Dismissal is optional when storage is unavailable. */ }
    setDismissedKey(dismissKey);
  };

  return (
    <aside className="occasion-privilege-banner" style={{ "--artiste-banner-duration": `${banner?.scroll_duration_seconds || 14}s` }} role="status" aria-label="Artiste™ announcement">
      <div className="occasion-privilege-track" aria-live="polite">
        <span>{message}</span>
        <span aria-hidden="true">{message}</span>
      </div>
      <button type="button" onClick={dismiss} className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full p-1 text-[#1F1B18] hover:bg-black/5" aria-label="Dismiss announcement"><X size={13}/></button>
    </aside>
  );
}
