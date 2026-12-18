import Image from 'next/image';
import { memo, useEffect, useRef } from 'react';
import { demo } from '../lib/demo';
import './hero-recording.css';

// Keep the hit target still. Only the turntable and its reflection follow the pointer.
function followPointer(art: HTMLSpanElement, target: HTMLElement) {
  const motion = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  let frame: number | undefined;
  let x = 0;
  let y = 0;

  function move(event: PointerEvent) {
    if (event.pointerType === 'touch' || !motion.matches) return;
    x = event.clientX;
    y = event.clientY;
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dx = (x - rect.left) / rect.width - .5;
      const dy = (y - rect.top) / rect.height - .5;
      art.style.setProperty('--tilt-x', `${-dy * 11}deg`);
      art.style.setProperty('--tilt-y', `${dx * 14}deg`);
    });
  }
  function reset() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    for (const property of ['--tilt-x', '--tilt-y']) art.style.removeProperty(property);
  }
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerleave', reset);
  target.addEventListener('pointercancel', reset);
  motion.addEventListener('change', reset);
  return () => {
    reset();
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerleave', reset);
    target.removeEventListener('pointercancel', reset);
    motion.removeEventListener('change', reset);
  };
}

export const HeroRecording = memo(function HeroRecording({ speed = 1 }: { speed?: number }) {
  const artRef = useRef<HTMLSpanElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    // Changing the CSS duration mid-song would jump to a different rotation.
    const label = labelRef.current;
    if (!label?.getAnimations) return;
    const updateRate = () => {
      for (const animation of label.getAnimations()) animation.updatePlaybackRate(speed);
    };
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    updateRate();
    motion.addEventListener('change', updateRate);
    return () => motion.removeEventListener('change', updateRate);
  }, [speed]);

  useEffect(() => {
    const art = artRef.current;
    const target = art?.parentElement;
    if (art && target && typeof window.matchMedia === 'function') return followPointer(art, target);
  }, []);

  return (
    <span ref={artRef} className="record-art" aria-hidden="true" lang="en">
      <span className="record-disc">
        <span className="record-vinyl">
          <Image src="/art/vinyl-label.webp" alt="" width={1254} height={1254} unoptimized loading="eager" />
          <span ref={labelRef} className="record-label daybreak-print">
            <Image src={demo.sleeveUrl} alt="" width={1254} height={1254} loading="eager" fetchPriority="high" unoptimized />
            <strong>{demo.titles.en}</strong>
            <small>OpenMusic</small>
            <span className="record-catalog">OM–001 · STEREO</span>
          </span>
          <span className="record-pin" />
        </span>
      </span>
      <span className="arm-base" />
      <span className="tonearm" />
    </span>
  );
});
