"use client";
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';

export default function OccasionPrivilegeBanner() {
  const [banner, setBanner] = useState(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/occasion-banner', { cache: 'no-store' })
      .then(async (response) => response.ok ? response.json() : { active: false })
      .then((data) => { if (active && data.active && data.message) setBanner(data.message); })
      .catch(() => { if (active) setBanner(null); });
    return () => { active = false; };
  }, []);

  if (!banner || dismissed) return null;
  return <aside className="occasion-privilege-banner" role="status" aria-label="Occasion privilege announcement">
    <span className="occasion-privilege-viewport">
      <span className="occasion-privilege-track">
        <span className="occasion-privilege-copy">{banner}</span>
        <span className="occasion-privilege-copy" aria-hidden="true">{banner}</span>
      </span>
    </span>
    <button type="button" className="occasion-privilege-dismiss" onClick={() => setDismissed(true)} aria-label="Dismiss occasion banner"><X size={13}/></button>
  </aside>;
}
