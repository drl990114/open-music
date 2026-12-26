'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { playback } from '../lib/media-coordinator';
import type { LoopBar, SynchronizedLoop } from '../lib/synchronized-loop';

type LoopOptions<Part extends string> = {
  part: Part;
  bar?: LoopBar;
  create: () => SynchronizedLoop<Part>;
  disposeOnStop?: boolean;
  onError?: () => void;
};

export function useLoopAudition<Part extends string>({ part, bar, create, disposeOnStop, onError }: LoopOptions<Part>) {
  const ownership = useRef<(() => void) | undefined>(undefined);
  const player = useRef<SynchronizedLoop<Part> | null>(null);
  const pending = useRef(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'failed'>('idle');

  const release = useCallback(() => {
    ownership.current?.();
    ownership.current = undefined;
  }, []);

  const dispose = useCallback(() => {
    release();
    player.current?.dispose();
    player.current = null;
    pending.current = false;
  }, [release]);

  useEffect(() => dispose, [dispose]);
  useEffect(() => {
    const current = player.current;
    if (!current) return;
    try {
      current.select(part);
      current.focusBar(bar);
    } catch {
      // Finish synchronizing the transport before reporting a failed switch.
      // A simultaneous close or replacement owns its own status.
      queueMicrotask(() => {
        if (player.current !== current) return;
        dispose();
        setStatus('failed');
        onError?.();
      });
    }
  }, [part, bar, dispose, onError]);

  const stop = useCallback((unload = false) => {
    if (!player.current) return;
    if (unload || disposeOnStop || pending.current) {
      dispose();
    } else {
      release();
      player.current.pause();
    }
    setStatus('idle');
  }, [dispose, disposeOnStop, release]);

  async function toggle() {
    if (pending.current || status === 'playing') { stop(); return; }
    let current: SynchronizedLoop<Part> | null = null;
    try {
      current = player.current ??= create();
      current.select(part);
      current.focusBar(bar);
      pending.current = true;
      ownership.current = playback.beginAudition(stop);
      setStatus('loading');
      const buffers = await current.prepare();
      // An intervening stop, another player or an unmount invalidates the attempt.
      if (player.current !== current) return;
      current.start(buffers);
      pending.current = false;
      setStatus('playing');
    } catch {
      if (player.current !== current) return;
      dispose();
      setStatus('failed');
      onError?.();
    }
  }

  return { status, toggle, stop, player };
}

export function useAuditionVisibility(
  anchor: RefObject<HTMLElement | null>,
  selector: 'details' | '[role="tabpanel"]',
  stop: (unload?: boolean) => void,
) {
  useEffect(() => {
    const region = anchor.current?.closest(selector) ?? anchor.current;
    const close = () => { if (region instanceof HTMLDetailsElement && !region.open) stop(true); };
    const hide = () => { if (document.hidden) stop(); };
    const visibility = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      if (!entries[entries.length - 1]?.isIntersecting) stop();
    }) : undefined;
    if (region) visibility?.observe(region);
    region?.addEventListener('toggle', close);
    document.addEventListener('visibilitychange', hide);
    return () => {
      visibility?.disconnect();
      region?.removeEventListener('toggle', close);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [anchor, selector, stop]);
}
