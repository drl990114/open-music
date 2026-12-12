'use client';

import { useEffect, useRef, type KeyboardEventHandler, type ReactNode } from 'react';

// Keep the native disclosure usable before hydration, including keyboard activation.
export function FloatingDetails({ className, children, onKeyDown }: {
  className: string;
  children: ReactNode;
  onKeyDown?: KeyboardEventHandler<HTMLDetailsElement>;
}) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    function dismissOutside(event: PointerEvent) {
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) details.open = false;
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, []);

  return <details className={className} ref={ref}
    onClick={event => {
      if (event.target instanceof Element && event.target.closest('a[href]')) event.currentTarget.open = false;
    }}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}
    onKeyDown={event => {
      const details = event.currentTarget;
      if (event.key === 'Escape' && details.open) {
        event.preventDefault();
        event.stopPropagation();
        details.open = false;
        details.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
      } else onKeyDown?.(event);
    }}>
    {children}
  </details>;
}
