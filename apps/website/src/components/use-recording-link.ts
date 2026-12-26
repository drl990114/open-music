'use client';

import { useEffect, useRef, useState, type MouseEvent, type SyntheticEvent } from 'react';

import { preloadVisibleRecording } from '../lib/media-preload';
import { playback as coordinator } from '../lib/media-coordinator';

type Playback = 'idle' | 'loading' | 'playing' | 'failed';

export function isRecordingActivation(event: MouseEvent<HTMLAnchorElement>) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

// Keep each cover a real media link until a browser can play it in the page.
export function useRecordingLink() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const request = useRef<{ id: symbol; source: string; waiting: boolean; cue?: number } | undefined>(undefined);
  const ownership = useRef<(() => void) | undefined>(undefined);
  const displayed = useRef(0);
  const [playback, setPlayback] = useState<Playback>('idle');
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);

  function release() {
    request.current = undefined;
    ownership.current?.();
    ownership.current = undefined;
  }

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const stopPreload = audio.controls ? preloadVisibleRecording(audio) : undefined;
    return () => {
      release();
      stopPreload?.();
      audio.pause();
    };
  }, []);

  function showTime(audio: HTMLAudioElement, seconds: number) {
    const time = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    // The full player's native slider already shows fractional time. The cover
    // only needs seconds, while a short excerpt also paints a progress bar.
    if (audio.controls && Math.floor(time) === Math.floor(displayed.current) && !!time === !!displayed.current) return;
    displayed.current = time;
    setPosition(time);
  }

  function seek(audio: HTMLAudioElement, seconds: number) {
    audio.currentTime = Math.max(0, Math.min(audio.duration, seconds));
    showTime(audio, audio.currentTime);
  }

  function metadata(event: SyntheticEvent<HTMLAudioElement>) {
    const audio = event.currentTarget;
    const seconds = audio.duration;
    const valid = Number.isFinite(seconds) && seconds > 0;
    setDuration(valid ? seconds : 0);
    const active = request.current;
    if (!valid || active?.cue === undefined || active.source !== audio.src) return;
    const target = active.cue;
    request.current = { ...active, cue: undefined };
    try { seek(audio, target); }
    catch {
      release();
      audio.pause();
      setPlayback('failed');
    }
  }

  async function listen(event: MouseEvent<HTMLAnchorElement>, at?: number) {
    const audio = audioRef.current;
    if (!audio || !isRecordingActivation(event)) return;
    event.preventDefault();
    // A play request can still be waiting for metadata with paused === true.
    const previous = request.current?.source === audio.src ? request.current : undefined;
    const active = (previous?.waiting || !audio.paused) && !audio.error && !audio.ended;
    if (at === undefined && active) {
      release();
      audio.pause();
      setPlayback('idle');
      return;
    }
    const ticket = active && previous ? previous : { id: Symbol(), source: audio.src, waiting: !active };
    const canSeek = !audio.error && Number.isFinite(audio.duration) && audio.duration > 0;
    request.current = { ...ticket, cue: canSeek ? undefined : at };
    const current = () => audioRef.current === audio && ticket.id === request.current?.id && ticket.source === audio.src;
    try {
      if (audio.error) audio.load();
      if (at !== undefined) {
        if (canSeek) seek(audio, at);
        if (active) return;
      }
      setPlayback('loading');
      ownership.current?.();
      ownership.current = coordinator.beginRecording(audio, () => {
        if (!current()) return;
        release();
        setPlayback('idle');
      });
      await audio.play();
      if (!current()) return;
      if (audio.paused || audio.error || audio.ended) release();
      else request.current = { ...request.current!, waiting: false };
      setPlayback(audio.error ? 'failed' : audio.paused || audio.ended ? 'idle' : 'playing');
    } catch (error) {
      if (!current()) return;
      release();
      if (!audio.paused) audio.pause();
      setPlayback(error instanceof DOMException && error.name === 'AbortError' && !audio.error ? 'idle' : 'failed');
    }
  }

  const audioEvents = {
    onLoadedMetadata: metadata,
    onDurationChange: metadata,
    onEmptied(event: SyntheticEvent<HTMLAudioElement>) {
      const audio = event.currentTarget;
      setDuration(0);
      showTime(audio, 0);
      // load() during a retry may empty the same source before metadata arrives.
      if (request.current?.waiting && request.current.source === audio.src) return;
      release();
      setPlayback('idle');
    },
    onTimeUpdate(event: SyntheticEvent<HTMLAudioElement>) {
      const audio = event.currentTarget;
      showTime(audio, audio.ended || audio.error ? 0 : audio.currentTime);
    },
    onWaiting(event: SyntheticEvent<HTMLAudioElement>) {
      if (!event.currentTarget.paused) setPlayback('loading');
    },
    onPlaying(event: SyntheticEvent<HTMLAudioElement>) {
      const audio = event.currentTarget;
      if (!audio.paused && !audio.error && !audio.ended) setPlayback('playing');
    },
    onPause(event: SyntheticEvent<HTMLAudioElement>) {
      const audio = event.currentTarget;
      if (!audio.paused || audio.error || audio.ended) return;
      release();
      showTime(audio, audio.currentTime);
      setPlayback(current => current === 'failed' ? current : 'idle');
    },
    onEnded(event: SyntheticEvent<HTMLAudioElement>) {
      release();
      setPlayback('idle');
      showTime(event.currentTarget, 0);
    },
    onError(event: SyntheticEvent<HTMLAudioElement>) {
      release();
      setPlayback('failed');
      showTime(event.currentTarget, 0);
    },
  };

  return { audioRef, audioEvents, listen, playback, position, duration };
}
