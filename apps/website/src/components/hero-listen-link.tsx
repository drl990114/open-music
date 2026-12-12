'use client';

import type { MouseEvent } from 'react';
import { Headphones } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { bassBreak, cueRange, demo, formatDemoTime } from '../lib/demo';
import { useSampleRecording } from './sample-player';
import { isRecordingActivation } from './use-recording-link';

const bassStart = cueRange(bassBreak).start;
const timestamp = formatDemoTime(bassStart);

export function HeroListenLink({ bassCue }: { bassCue?: boolean }) {
  const { locale, audioRef, playFrom, playLabel, playIcon, statusId, buffering } = useSampleRecording();

  function prepareRecording() {
    const audio = audioRef.current;
    if (audio?.paused && audio.preload !== 'auto') audio.preload = 'auto';
  }

  function startListening(event: MouseEvent<HTMLAnchorElement>) {
    if (!isRecordingActivation(event) || !audioRef.current?.hasAttribute('data-sample-ready')) return;
    event.preventDefault();
    void playFrom(bassCue ? bassStart : undefined);
  }

  const events = { onFocus: prepareRecording, onPointerEnter: prepareRecording, onClick: startListening };
  if (bassCue) return (
    <a {...events} className="record-audition" href={`${demo.audioUrl}#t=${bassStart.toFixed(3)}`}
      aria-label={locale === 'en' ? `Play bass from ${timestamp} · ${demo.titles.en}` : `${demo.titles[locale]} · 从 ${timestamp} 听贝斯`}>
      <Headphones size={15} aria-hidden="true" />
      <span>{locale === 'en' ? `Bass · ${timestamp}` : `${timestamp} 听贝斯`}</span>
    </a>
  );

  return (
    <Button asChild variant="ghost" className="site-cta-listen">
      <a {...events} href={demo.audioUrl} data-recording-for="sample-play-control"
        aria-label={`${playLabel} · ${demo.titles[locale]}`} aria-describedby={statusId} aria-busy={buffering}>
        {playIcon}
      </a>
    </Button>
  );
}
