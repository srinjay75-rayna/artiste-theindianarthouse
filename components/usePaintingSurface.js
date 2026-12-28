'use client';

import { useEffect, useState } from 'react';
import { nativeSurface, stripPaths } from '@/lib/painting-surface';

// The viewing room, zoom and 3D stage can all display the same large crop.
const active = new Map();

export default function usePaintingSurface(src, inspect) {
  const [surface, setSurface] = useState(null);
  useEffect(() => {
    if (!inspect || !stripPaths(src).length) return;
    let entry = active.get(src);
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, users: 0 };
      active.set(src, entry);
      entry.ready = nativeSurface(src, controller.signal).then(blob => {
        if (!blob || controller.signal.aborted) return;
        entry.url = URL.createObjectURL(blob);
        return entry.url;
      }).catch(error => {
        if (!controller.signal.aborted) console.warn('Using gallery preview:', error.message);
      });
    }
    entry.users++;
    let mounted = true;
    entry.ready.then(url => {
      if (mounted && url) setSurface({src, url});
    });
    return () => {
      mounted = false;
      if (--entry.users === 0) {
        active.delete(src);
        entry.controller.abort();
        if (entry.url) URL.revokeObjectURL(entry.url);
      }
      setSurface(null);
    };
  }, [src, inspect]);
  return inspect && surface?.src === src && surface?.url || src;
}
