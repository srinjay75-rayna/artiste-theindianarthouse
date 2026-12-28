'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import ArtisteGreeter from '@/components/ArtisteGreeter';

const targets = 'h1, h2, h3, form legend, form > label, footer nav, nav[aria-label="Mobile navigation"], .artwork-stage-motion, .department-grid > a, .art-card, .portrait-card, [data-exhibit-motion]';

export default function SiteMotion() {
  const pathname = usePathname();
  const spark = useRef(null);
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let animation;
    function activate(event) {
      const link = event.target.closest?.('a[href], [role="link"]');
      if (!link || !spark.current?.animate || (reduced.matches && !document.querySelector('.site-navbar[data-play-reduced="true"]')) ||
        document.querySelector('.site-navbar[data-paused="true"]')) return;
      const rect = link.getBoundingClientRect();
      const x = event.detail ? event.clientX : rect.left + rect.width / 2;
      const y = event.detail ? event.clientY : rect.top + rect.height / 2;
      animation?.cancel();
      spark.current.style.left = x + 'px';
      spark.current.style.top = y + 'px';
      animation = spark.current.animate([
        { opacity: 1, transform: 'scale(.5)' },
        { opacity: 0, transform: 'translateY(-9px) scale(1.55)' }
      ], { duration: 420, easing: 'ease-out' });
    }
    document.addEventListener('click', activate, true);
    return () => document.removeEventListener('click', activate, true);
  }, []);
  useEffect(() => {
    if (!window.IntersectionObserver || !Element.prototype.animate) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const seen = new WeakSet();
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        seen.add(target);
        if ((reduced.matches && !document.querySelector('.site-navbar[data-play-reduced="true"]')) || document.querySelector('.site-navbar[data-paused="true"]')) continue;
        const heading = target.matches('h1,h2,h3,legend,label');
        target.animate(
          [{ opacity: .4, ...(heading ? { translate: '0 19px', rotate: 'x -18deg' } : { scale: .975, rotate: "y -4deg" }) }, { opacity: 1, ...(heading ? { translate: '0 0', rotate: 'x 0deg' } : {}) }],
          { duration: 650, easing: 'cubic-bezier(.2,.72,.22,1)' },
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
  return <>
    <span ref={spark} className="link-dots" aria-hidden="true" />
    <div key={pathname} className="artiste-route-light" aria-hidden="true" />
    <ArtisteGreeter />
  </>;
}
