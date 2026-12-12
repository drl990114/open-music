'use client';

import { useCallback, useEffect, useRef } from 'react';
import { playback } from '../lib/media-coordinator';

export function useAudition() {
  const ownership = useRef<(() => void) | undefined>(undefined);
  const release = useCallback(() => {
    ownership.current?.();
    ownership.current = undefined;
  }, []);
  useEffect(() => release, [release]);
  return {
    begin: (stop: () => void) => { ownership.current = playback.beginAudition(stop); },
    release,
  };
}
