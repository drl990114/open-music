'use client';

import type { MouseEvent } from 'react';
import { Play } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { bassBreak, cueRange, demo, formatDemoTime } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';
import { isRecordingActivation } from './use-recording-link';

const bassStart = cueRange(bassBreak).start;

function prepareRecording() {
  const audio = document.querySelector<HTMLAudioElement>('#sample-player audio[data-sample-ready]');
  if (audio?.paused && audio.preload !== 'auto') audio.preload = 'auto';
}

export function HeroListenLink({ locale = 'zh-CN', bassCue }: { locale?: SiteLocale; bassCue?: boolean }) {
  function startListening(event: MouseEvent<HTMLAnchorElement>) {
    if (!isRecordingActivation(event)) return;
    const player = document.getElementById('sample-player');
    const playback = player?.querySelector<HTMLButtonElement>('[data-sample-toggle]');
    if (!player || !playback || !player.querySelector('audio[data-sample-ready]')) return;
    if (bassCue) {
      const bass = player.querySelector<HTMLButtonElement>('[data-sample-cue="bass"]');
      if (!bass) return;
      bass.click();
    } else if (playback.dataset.samplePlaying === 'false') {
      playback.click();
    }
    event.preventDefault();
    if (window.location.hash === '#sample-player') player.scrollIntoView();
    else window.location.hash = player.id;
    if (event.detail === 0) requestAnimationFrame(() => playback.focus({ preventScroll: true }));
  }

  if (bassCue) return (
    <a href={`${demo.audioUrl}#t=${bassStart.toFixed(3)}`} onFocus={prepareRecording} onPointerEnter={prepareRecording} onClick={startListening} className="record-audition">
      <span className="record-preview-icon"><Play size={16} fill="currentColor" aria-hidden="true" /></span>
      <span className="record-take">
        <strong className="record-title">{demo.titles[locale]}</strong>
        <span className="record-preview">
          {locale === 'en' ? 'Play bass from' : '从'}{' '}
          <time className="record-preview-time">{formatDemoTime(bassStart)}</time>
          {locale === 'zh-CN' && ' 听贝斯'}
        </span>
      </span>
    </a>
  );

  return (
    <Button asChild variant="ghost" className="site-cta site-cta-listen">
      <a href={demo.audioUrl} onFocus={prepareRecording} onPointerEnter={prepareRecording} onClick={startListening}>
        <Play size={15} fill="currentColor" aria-hidden="true" />
        {locale === 'en' ? 'Play demo' : '试听示范曲'}
      </a>
    </Button>
  );
}
