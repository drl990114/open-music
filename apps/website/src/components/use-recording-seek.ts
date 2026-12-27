'use client';

import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { formatDemoTime } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';

const seekSeconds: Record<string, number> = {
  ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -10, PageUp: 10,
};

interface SeekOptions {
  audio: () => HTMLAudioElement | null;
  locale: SiteLocale;
  title?: string;
  currentTime: number;
  duration: number;
  enabled?: boolean;
  onTime: (time: number) => void;
}

export function useRecordingSeek({ audio, currentTime, duration, enabled = true, locale, title, onTime }: SeekOptions) {
  const drag = useRef<{ pointerId: number; media: HTMLAudioElement; duration: number; input: HTMLInputElement } | null>(null);
  const canceledPointer = useRef<number | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [seekFailed, setSeekFailed] = useState(false);
  const seekError = seekFailed ? (locale === 'zh-CN' ? '定位失败，请重试' : 'Couldn’t seek. Try again.') : null;
  const dragging = preview !== null;
  const isDragging = useCallback(() => drag.current !== null, []);
  const valid = Number.isFinite(duration) && duration > 0;
  const canSeek = enabled && valid;
  const requested = preview ?? currentTime;
  const position = Number.isFinite(requested) ? Math.max(0, valid ? Math.min(requested, duration) : requested) : 0;
  const elapsed = formatDemoTime(position);
  const total = valid ? formatDemoTime(duration) : '--:--';
  const label = locale === 'zh-CN' ? '试听进度' : 'Playback position';

  const cancel = useCallback(() => {
    if (!drag.current) return;
    // The native thumb can keep emitting input between Escape and pointerup.
    canceledPointer.current = drag.current.pointerId;
    onTime(drag.current.media.currentTime);
    drag.current = null;
    setPreview(null);
  }, [onTime]);

  const updateDuration = useCallback((next: number) => {
    if (drag.current && drag.current.duration !== next) cancel();
  }, [cancel]);

  useEffect(() => {
    if (!dragging || !drag.current) return;
    // During native range drags WebKit may focus an ancestor (or the page).
    // Let the thumb keep tracking, but cancel if another control takes focus.
    const { input } = drag.current;
    function onFocus(event: FocusEvent) {
      if (event.target instanceof Node && !event.target.contains(input)) cancel();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !drag.current || event.defaultPrevented || event.isComposing ||
        event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!(event.target instanceof Node) || !event.target.contains(input)) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
    window.addEventListener('blur', cancel);
    window.addEventListener('focusin', onFocus);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('blur', cancel);
      window.removeEventListener('focusin', onFocus);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [cancel, dragging]);

  function seek(seconds: number) {
    const media = audio();
    if (!media || !canSeek || media.duration !== duration || !Number.isFinite(seconds)) return;
    try {
      media.currentTime = Math.min(duration, Math.max(0, seconds));
      setSeekFailed(false);
    } catch {
      setSeekFailed(true);
    }
    onTime(media.currentTime);
  }

  const input: ComponentProps<'input'> = {
    'aria-label': title ? `${label} · ${title}` : label,
    'aria-valuetext': locale === 'zh-CN' ? `${elapsed}，共 ${total}` : `${elapsed} of ${total}`,
    type: 'range', min: 0, max: valid ? duration : 1, step: 'any',
    value: valid ? position : 0, disabled: !canSeek,
    onPointerDown(event) {
      const media = audio();
      if (!canSeek || !media || !event.isPrimary || event.button !== 0 || drag.current) return;
      canceledPointer.current = null;
      // Native thumb capture keeps subsequent pointer movement working in WebKit.
      drag.current = { pointerId: event.pointerId, media, duration, input: event.currentTarget };
      setPreview(media.currentTime);
    },
    onPointerUp(event) {
      if (event.pointerId === canceledPointer.current) canceledPointer.current = null;
      const active = drag.current;
      if (!active || active.pointerId !== event.pointerId) return;
      if (active.media !== audio() || active.duration !== active.media.duration) return cancel();
      drag.current = null;
      setPreview(null);
      seek(event.currentTarget.valueAsNumber);
    },
    onPointerCancel: endDrag,
    onLostPointerCapture: endDrag,
    onFocus() { if (!drag.current) canceledPointer.current = null; },
    onKeyDown(event) {
      if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const { key } = event;
      const seconds = seekSeconds[key];
      if (key !== 'Home' && key !== 'End' && seconds === undefined) return;
      event.preventDefault();
      if (!drag.current) seek(key === 'Home' ? 0 : key === 'End' ? duration : (audio()?.currentTime ?? currentTime) + seconds);
    },
    onChange(event) {
      if (canceledPointer.current !== null) return;
      if (drag.current) setPreview(event.currentTarget.valueAsNumber);
      else seek(event.currentTarget.valueAsNumber);
    },
  };
  function endDrag(event: { pointerId: number }) {
    if (drag.current?.pointerId === event.pointerId) cancel();
    if (event.pointerId === canceledPointer.current) canceledPointer.current = null;
  }
  return { input, isDragging, preview, position, elapsed, total, cancel, updateDuration, seekError };
}
