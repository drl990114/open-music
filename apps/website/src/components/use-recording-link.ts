'use client';

import { useEffect, useRef, useState, type MouseEvent, type SyntheticEvent } from 'react';

import { preloadVisibleRecording } from '../lib/media-preload';

type Playback = 'idle' | 'loading' | 'playing' | 'failed';

export function isRecordingActivation(event: MouseEvent<HTMLAnchorElement>) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

// Keep each cover a real media link until a browser can play it in the page.
export function useRecordingLink() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const request = useRef(0);
  const [playback, setPlayback] = useState<Playback>('idle');
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const stopPreload = audio.controls ? preloadVisibleRecording(audio) : undefined;
    return () => {
      stopPreload?.();
      audio.pause();
    };
  }, []);

  async function listen(event: MouseEvent<HTMLAnchorElement>, at?: number) {
    const audio = audioRef.current;
    if (!audio || !isRecordingActivation(event)) return;
    event.preventDefault();
    const ticket = ++request.current;
    // WebKit and Firefox can leave paused false after a failed media request.
    if (at === undefined && !audio.paused && !audio.error && !audio.ended) {
      audio.pause();
      setPlayback('idle');
      return;
    }
    setPlayback('loading');
    try {
      if (audio.error) audio.load();
      if (at !== undefined) audio.currentTime = at;
      await audio.play();
      // Seeking in an already playing recording doesn't always fire 'playing'.
      if (audioRef.current === audio && ticket === request.current && !audio.paused && !audio.error && !audio.ended) {
        setPlayback('playing');
      }
    } catch (error) {
      if (audioRef.current !== audio || ticket !== request.current) return;
      setPlayback(error instanceof DOMException && error.name === 'AbortError' && !audio.error ? 'idle' : 'failed');
    }
  }

  const audioEvents = {
    onDurationChange(event: SyntheticEvent<HTMLAudioElement>) {
      const seconds = event.currentTarget.duration;
      setDuration(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
    },
    onTimeUpdate(event: SyntheticEvent<HTMLAudioElement>) {
      const audio = event.currentTarget;
      setPosition(audio.ended || audio.error ? 0 : audio.currentTime);
    },
    onWaiting(event: SyntheticEvent<HTMLAudioElement>) {
      if (!event.currentTarget.paused) setPlayback('loading');
    },
    onPlaying() { setPlayback('playing'); },
    onPause(event: SyntheticEvent<HTMLAudioElement>) {
      if (event.currentTarget.paused && !event.currentTarget.error) setPlayback('idle');
    },
    onEnded() { setPlayback('idle'); setPosition(0); },
    onError() { setPlayback('failed'); setPosition(0); },
  };

  return { audioRef, audioEvents, listen, playback, position, duration };
}
