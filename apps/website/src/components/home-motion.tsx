'use client';

import { useEffect, useRef, type ReactNode } from 'react';

const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';
const interactive = 'a[href], button, summary, input, select, textarea, [tabindex], audio[controls]';

function selectLinkedModel(hash: string) {
  if (hash !== '#model-route-score' && hash !== '#model-route-song') return;
  const choice = document.getElementById(hash.slice(1));
  if (choice instanceof HTMLInputElement) choice.checked = true;
}

function reflectModelChoice(event: Event) {
  const choice = event.target;
  if (choice instanceof HTMLInputElement && choice.name === 'model-route') {
    // Keep the selected panel when sharing the page or switching language.
    window.history.replaceState(window.history.state, '', `#${choice.id}`);
  }
}

function observeNavigation(root: HTMLElement) {
  const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('.main-nav a[href^="#"]'));
  const initialLocations = links.map(link => link.getAttribute('aria-current'));
  const sections = Array.from(root.querySelectorAll<HTMLElement>('main > section[id]')).reverse();
  if (!sections.length) return;
  const header = root.querySelector<HTMLElement>('.site-header');
  const footer = root.querySelector<HTMLElement>('.site-footer');
  const inView = new Set<HTMLElement>();
  const footerThreshold = .9;
  let footerInView = false;
  let current: HTMLElement | undefined;
  let observer: IntersectionObserver;

  function select(active?: HTMLElement) {
    if (current === active) return;
    current?.removeAttribute('data-home-current-chapter');
    current = active;
    current?.setAttribute('data-home-current-chapter', '');
    for (const link of links) {
      if (current && link.hash === `#${current.id}`) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }

  function selectCurrent() {
    // The last chapter can be shorter than the viewport and never reach the reading line.
    select(footerInView ? sections[0] : sections.find(section => inView.has(section)));
  }

  const footerObserver = footer ? new IntersectionObserver(([entry]) => {
    footerInView = (entry?.intersectionRatio ?? 0) >= footerThreshold;
    selectCurrent();
  }, { threshold: footerThreshold }) : undefined;

  function watch() {
    observer?.disconnect();
    inView.clear();
    // A reading line below the sticky navigation changes chapter at a shared boundary.
    const height = window.innerHeight;
    const top = Math.max(0, Math.min(height - 2, Math.max((header?.offsetHeight ?? 0) + 24, Math.round(height * .34))));
    const bottom = Math.max(0, height - top - 2);
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const section = entry.target as HTMLElement;
        if (entry.isIntersecting) inView.add(section);
        else inView.delete(section);
      }
      // Adjacent sections can both touch the two-pixel band. The later one is entering.
      selectCurrent();
    }, { rootMargin: `-${top}px 0px -${bottom}px 0px` });
    sections.forEach(section => observer.observe(section));
  }

  watch();
  if (footer) footerObserver?.observe(footer);
  window.addEventListener('resize', watch);
  return () => {
    window.removeEventListener('resize', watch);
    observer.disconnect();
    footerObserver?.disconnect();
    current?.removeAttribute('data-home-current-chapter');
    links.forEach((link, index) => {
      const value = initialLocations[index];
      if (value === null) link.removeAttribute('aria-current');
      else link.setAttribute('aria-current', value);
    });
  };
}

function trackPageProgress(root: HTMLElement, header: HTMLElement) {
  // Browsers with scroll timelines paint the indicator directly from scroll position.
  if (typeof CSS !== 'undefined' && CSS.supports('animation-timeline: scroll(root block)')) return;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame: number | undefined;

  function render() {
    frame = undefined;
    const page = document.scrollingElement ?? document.documentElement;
    const range = page.scrollHeight - window.innerHeight;
    const progress = range > 0 ? Math.max(0, Math.min(1, page.scrollTop / range)) : 0;
    header.style.setProperty('--home-scroll-progress', String(progress));
  }

  function schedule() {
    if (reducedMotion.matches || frame !== undefined) return;
    frame = requestAnimationFrame(render);
  }

  function updatePreference() {
    if (reducedMotion.matches) {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      header.style.removeProperty('--home-scroll-progress');
    } else schedule();
  }

  const size = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined;
  size?.observe(root);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  reducedMotion.addEventListener('change', updatePreference);
  schedule();
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    header.style.removeProperty('--home-scroll-progress');
    size?.disconnect();
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    reducedMotion.removeEventListener('change', updatePreference);
  };
}

function observeReveals(root: HTMLElement, seen: WeakSet<HTMLElement>) {
  if (typeof Element.prototype.animate !== 'function') return;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const animations = new Map<HTMLElement, Animation>();
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const element = entry.target as HTMLElement;
      observer.unobserve(element);
      if (seen.has(element)) continue;
      seen.add(element);
      if (reducedMotion.matches || document.hidden || element.contains(document.activeElement)) continue;
      // Controls can fade in but their hit areas must stay fixed.
      const canMove = !element.matches(interactive) && !element.querySelector(interactive);
      const delay = Math.max(0, Math.min(Number(element.dataset.reveal) || 0, 120));
      const animation = element.animate(
        canMove
          ? [{ opacity: .58, transform: 'translateY(18px)' }, { opacity: 1, transform: 'translateY(0)' }]
          : [{ opacity: .72 }, { opacity: 1 }],
        { duration: canMove ? 480 : 360, delay, easing, fill: 'backwards' },
      );
      animations.set(element, animation);
      animation.onfinish = () => animations.delete(element);
    }
  }, { rootMargin: '0px 0px -42px 0px' });

  for (const element of root.querySelectorAll<HTMLElement>('[data-reveal]')) {
    // Preserve visible content on hydration, deep links and restored scroll positions.
    if (seen.has(element)) continue;
    if (element.getBoundingClientRect().top >= window.innerHeight) observer.observe(element);
    else seen.add(element);
  }

  function cancel(element: HTMLElement) {
    animations.get(element)?.cancel();
    animations.delete(element);
  }

  function onInteraction(event: Event) {
    if (!(event.target instanceof Element)) return;
    for (const element of animations.keys()) if (element.contains(event.target)) cancel(element);
  }

  function cancelWhenHiddenOrReduced() {
    if (reducedMotion.matches || document.hidden) animations.forEach((_animation, element) => cancel(element));
  }

  root.addEventListener('focusin', onInteraction);
  root.addEventListener('pointerdown', onInteraction, { passive: true });
  reducedMotion.addEventListener('change', cancelWhenHiddenOrReduced);
  document.addEventListener('visibilitychange', cancelWhenHiddenOrReduced);
  return () => {
    observer.disconnect();
    animations.forEach((_animation, element) => cancel(element));
    root.removeEventListener('focusin', onInteraction);
    root.removeEventListener('pointerdown', onInteraction);
    reducedMotion.removeEventListener('change', cancelWhenHiddenOrReduced);
    document.removeEventListener('visibilitychange', cancelWhenHiddenOrReduced);
  };
}

/** Enhance the readable server-rendered page with finite, viewport-led motion. */
export function HomeMotion({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const seen = useRef(new WeakSet<HTMLElement>());
  useEffect(() => {
    if (!rootRef.current) return;
    const root = rootRef.current;
    // Both links lead to the readable model chooser before JavaScript is ready.
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a[data-model-route]')) {
      link.setAttribute('href', `#${link.dataset.modelRoute}`);
    }
    const selectFromLocation = () => selectLinkedModel(window.location.hash);
    selectFromLocation();
    window.addEventListener('hashchange', selectFromLocation);
    root.addEventListener('change', reflectModelChoice);
    const header = root.querySelector<HTMLElement>('.site-header');
    const stopProgress = header ? trackPageProgress(root, header) : undefined;
    const canObserve = typeof IntersectionObserver === 'function';
    const stopNavigation = canObserve ? observeNavigation(root) : undefined;
    const stopReveals = canObserve ? observeReveals(root, seen.current) : undefined;
    return () => {
      window.removeEventListener('hashchange', selectFromLocation);
      root.removeEventListener('change', reflectModelChoice);
      stopProgress?.();
      stopNavigation?.();
      stopReveals?.();
    };
  }, [children]);

  return (
    <div
      ref={rootRef}
      className="homepage"
      id="top"
      onClick={event => {
        if (!(event.target instanceof Element) || event.defaultPrevented) return;
        const anchor = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
        if (!anchor || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // Clicking the current fragment again does not emit hashchange.
        selectLinkedModel(anchor.hash);
        // Initial fragment loads and keyboard navigation should land immediately.
        event.currentTarget.toggleAttribute('data-smooth-anchors', event.detail > 0);
      }}
    >{children}</div>
  );
}
