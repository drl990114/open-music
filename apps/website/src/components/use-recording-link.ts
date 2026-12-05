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
    } catch (error) {
      if (audioRef.current === audio && ticket === request.current && !(error instanceof DOMException && error.name === 'AbortError')) setPlayback('failed');
    }
  }

  const audioEvents = {
    onPlay(event: SyntheticEvent<HTMLAudioElement>) {
      const current = event.currentTarget;
      if (current.paused) return;
      current.ownerDocument.querySelectorAll<HTMLMediaElement>('audio,video').forEach(other => {
        if (other !== current && !other.paused) other.pause();
      });
    },
    onWaiting(event: SyntheticEvent<HTMLAudioElement>) {
      if (!event.currentTarget.paused) setPlayback('loading');
    },
    onPlaying() { setPlayback('playing'); },
    onPause(event: SyntheticEvent<HTMLAudioElement>) {
      if (event.currentTarget.paused && !event.currentTarget.error) setPlayback('idle');
    },
    onEnded() { setPlayback('idle'); },
    onError() { setPlayback('failed'); },
  };

  return { audioRef, audioEvents, listen, playback };
}
