'use client';

import { useEffect, useState } from 'react';
import { nativeSurface, stripPaths } from '@/lib/painting-surface';

export default function usePaintingSurface(src, inspect) {
  const [surface, setSurface] = useState(null);
  useEffect(() => {
    if (!inspect || !stripPaths(src).length) return;
    const controller = new AbortController();
    let url;
    nativeSurface(src, controller.signal).then(blob => {
      if (!blob || controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setSurface({src, url});
    }).catch(error => {
      if (!controller.signal.aborted) console.warn('Using gallery preview:',error.message);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setSurface(null);
    };
  }, [src,inspect]);
  return inspect && surface?.src === src && surface?.url || src;
}
