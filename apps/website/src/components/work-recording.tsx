'use client';

import { useId, type ReactNode } from 'react';
import { LoaderCircle, Pause, Play, SkipForward } from 'lucide-react';
import { formatDemoTime } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';
import { useRecordingLink } from './use-recording-link';
import styles from './works-page.module.css';

const copy = {
  'zh-CN': { idle: '播放', resume: '继续播放', loading: '取消加载', playing: '暂停', failed: '重试播放', error: '未能播放这段录音。', direct: '打开 MP3' },
  en: { idle: 'Play', resume: 'Resume', loading: 'Cancel loading', playing: 'Pause', failed: 'Try again', error: 'Couldn’t play this recording.', direct: 'Open the MP3' },
};

export function WorkRecording({ title, source, cueSeconds, cue, cover, locale, duration, artwork }: {
  title: string; source: string; cueSeconds: number; cue: string; cover: ReactNode; locale: SiteLocale; duration: string; artwork: string;
}) {
  const { audioRef, audioEvents, listen, playback, position, duration: measured } = useRecordingLink();
  const length = measured ? formatDemoTime(measured) : duration;
  const text = copy[locale];
  const controlId = useId();
  const action = playback === 'idle' && position > 0 ? text.resume : text[playback];
  const Icon = playback === 'loading' ? LoaderCircle : playback === 'playing' ? Pause : Play;
  return (
    <>
      <a className={styles.cover} href={source} onClick={event => void listen(event)}
        data-recording-for={controlId} aria-label={`${action} · ${title} · ${length}`}>
        {cover}
        <span className={styles.duration}>{position > 0 && `${formatDemoTime(position)} / `}{length}</span>
        <span className={styles.playDisc}><Icon size={23} fill={playback === 'loading' ? 'none' : 'currentColor'} aria-hidden="true" /></span>
      </a>
      <div className={styles.transport}>
        <audio ref={audioRef} controls preload="none" src={source} aria-label={title} {...audioEvents}
          id={controlId} data-recording-control={controlId} data-recording-title={title} data-recording-artwork={artwork} />
        <a className={styles.cue} href={`${source}#t=${cueSeconds}`} onClick={event => void listen(event, cueSeconds)}>
          <SkipForward size={15} aria-hidden="true" />
          <time>{formatDemoTime(cueSeconds)}</time>
          {cue}
        </a>
        {playback === 'failed' && <p role="status">{text.error} <a href={source}>{text.direct}</a></p>}
      </div>
    </>
  );
}
