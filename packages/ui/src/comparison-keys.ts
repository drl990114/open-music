import type { KeyboardEvent } from 'react';

/** A nearby audition button can share the version controls without a global listener. */
export function handleComparisonKey(event: KeyboardEvent<HTMLElement>, {
  group = event.currentTarget, onLoop,
}: { group?: HTMLElement | null; onLoop?(): void } = {}) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
    event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (onLoop && !event.repeat && event.key.toLowerCase() === 'l') {
    event.preventDefault();
    onLoop();
    return;
  }
  const original = event.key === 'ArrowLeft' || event.key === 'Home';
  if (!group || (!original && event.key !== 'ArrowRight' && event.key !== 'End')) return;
  const target = group.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')[original ? 0 : 1];
  if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
  event.preventDefault();
  target.focus({ preventScroll: true });
  if (target.getAttribute('aria-pressed') !== 'true') target.click();
}
