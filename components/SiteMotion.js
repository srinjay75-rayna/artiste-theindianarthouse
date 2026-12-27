'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Hand, Palette, PenTool } from 'lucide-react';
import { getPortalSession, subscribePortalSession } from '@/lib/client-auth';

const targets = 'h1, h2, h3, form legend, form > label, footer nav, .artwork-stage-motion, .department-grid > a, .art-card, .portrait-card, [data-exhibit-motion]';

export default function SiteMotion() {
  const pathname = usePathname();
  const welcomed = useRef('');
  const [greeting, setGreeting] = useState('');
  useEffect(() => {
    let timer;
    function greet() {
      const session = getPortalSession();
      const role = session?.accountType || session?.user?.user_metadata?.account_type;
      const kind = role;
      const key = kind && (session?.user?.id || kind);
      if (!key) { welcomed.current = ''; setGreeting(''); return; }
      if (key === welcomed.current || !['mentor', 'artist', 'customer'].includes(kind)) return;
      welcomed.current = key;
      setGreeting(kind);
      clearTimeout(timer);
      timer = setTimeout(() => setGreeting(''), 3400);
    }
    greet();
    const unsubscribe = subscribePortalSession(greet);
    function greetMentor() {
      clearTimeout(timer);
      setGreeting('mentor');
      timer = setTimeout(() => setGreeting(''), 3400);
    }
    window.addEventListener('artiste:mentor-sign-in', greetMentor);
    return () => {
      unsubscribe();
      window.removeEventListener('artiste:mentor-sign-in', greetMentor);
      clearTimeout(timer);
      setGreeting('');
    };
  }, [pathname]);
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
        const heading = target.matches('h1,h2,h3,legend,label');
        target.animate(
          [{ opacity: .4, ...(heading ? { translate: '0 19px' } : {}) }, { opacity: 1, ...(heading ? { translate: '0 0' } : {}) }],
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
  const Icon = greeting === 'mentor' ? PenTool : greeting === 'artist' ? Palette : Hand;
  return <>
    <div key={pathname} className="artiste-route-light" aria-hidden="true" />
    {greeting && <div className="artiste-welcome" data-portal={greeting} role="status">
      <Icon size={24} aria-hidden="true" />
      <span>{greeting === 'mentor' ? 'Welcome, Pranab Roy' : greeting === 'artist' ? 'Welcome to your studio' : 'Hello, welcome back to Artiste'}</span>
    </div>}
  </>;
}
