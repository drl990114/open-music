'use client';

import { useEffect, useRef } from 'react';
import { defaultSpiritAngle, mountMusicSpirit } from './music-spirit/view';
import { cn } from './utils';

type MusicSpiritProps = { label: string; className?: string; headphones?: boolean };

export function MusicSpirit({ label, className, headphones = true }: MusicSpiritProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof mountMusicSpirit> | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    viewer.current = mountMusicSpirit(canvas, defaultSpiritAngle, angle => {
      canvas.setAttribute('aria-valuenow', String(angle));
    });
    return () => {
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, []);
  useEffect(() => viewer.current?.setHeadphones(headphones), [headphones]);

  return (
    <canvas ref={ref} width={320} height={320}
      className={cn('block aspect-square h-auto w-full cursor-grab touch-pan-y select-none active:cursor-grabbing', className)}
      role="slider" tabIndex={0} aria-label={label} aria-valuemin={-180} aria-valuemax={180}
      aria-valuenow={defaultSpiritAngle} />
  );
}
