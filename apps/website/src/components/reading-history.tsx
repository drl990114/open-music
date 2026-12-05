'use client';

import { useLayoutEffect } from 'react';
import { usePathname } from 'next/navigation';

// Keep the open score and study with their own Back/Forward entry.
export function ReadingHistory() {
  const path = usePathname();
  useLayoutEffect(() => {
    const disclosures = Array.from(document.querySelectorAll<HTMLDetailsElement>('details[data-reading-section]'));
    if (!disclosures.length) return;

    const saved = history.state?.openMusicReading;
    if (saved?.path === path && Array.isArray(saved.open)) {
      for (const section of disclosures) section.open = saved.open.includes(section.id);
      if (document.activeElement === document.body && typeof saved.focus === 'string') {
        document.getElementById(saved.focus)?.focus({ preventScroll: true });
      }
    }

    function save(focus: string | null) {
      if (location.pathname !== path) return;
      history.replaceState({
        ...history.state,
        openMusicReading: { path, open: disclosures.filter(section => section.open).map(section => section.id), focus },
      }, '');
    }

    function rememberLink(event: MouseEvent) {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.target === '_blank' || link.hasAttribute('download') || link.origin !== location.origin || link.pathname === path) return;
      save(link.id || null);
    }

    // Traversing with the browser Back button does not click a link on this page.
    function rememberDisclosure(event: Event) {
      if (event.target instanceof HTMLDetailsElement && event.target.hasAttribute('data-reading-section')) {
        save(history.state?.openMusicReading?.focus ?? null);
      }
    }
    document.addEventListener('click', rememberLink, true);
    document.addEventListener('toggle', rememberDisclosure, true);
    return () => {
      document.removeEventListener('click', rememberLink, true);
      document.removeEventListener('toggle', rememberDisclosure, true);
    };
  }, [path]);
  return null;
}
