'use client';

import { useEffect } from 'react';

const targets = 'main h1, main h2, main h3, footer h2, footer h3, [role="dialog"] h2, form legend, .artwork-stage-motion, .department-grid > a, .art-card, .portrait-card';

export default function SiteMotion() {
  useEffect(() => {
    if (!window.IntersectionObserver || !Element.prototype.animate) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const seen = new WeakSet();
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        seen.add(target);
        if (reduced.matches || document.querySelector('.site-navbar[data-paused="true"]')) continue;
        const heading = target.matches('h1,h2,h3,legend');
        target.animate(
          [{ opacity: .62, ...(heading ? { translate: '0 12px' } : {}) }, { opacity: 1, ...(heading ? { translate: '0 0' } : {}) }],
          { duration: 520, easing: 'cubic-bezier(.2,.72,.22,1)' },
        );
      }
    }, { threshold: .08 });
    function observe(root) {
      if (!(root instanceof Element)) return;
      if (root.matches(targets) && !seen.has(root)) observer.observe(root);
      root.querySelectorAll(targets).forEach((element) => {
        if (!seen.has(element)) observer.observe(element);
      });
    }
    observe(document.body);
    const mutations = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach(observe);
        record.removedNodes.forEach((node) => {
          if (!(node instanceof Element) || node.isConnected) return;
          observer.unobserve(node);
          node.querySelectorAll(targets).forEach((element) => observer.unobserve(element));
        });
      }
    });
    mutations.observe(document.body, { childList: true, subtree: true });
    return () => { observer.disconnect(); mutations.disconnect(); };
  }, []);
  return null;
}
