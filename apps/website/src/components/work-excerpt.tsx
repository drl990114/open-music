'use client';

import type { ReactNode } from 'react';
import { LoaderCircle, Pause, Play } from 'lucide-react';
import { formatDemoTime } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';
import { useRecordingLink } from './use-recording-link';
import styles from './collection-shelf.module.css';

const labels = {
  'zh-CN': { idle: '试听 12 秒', resume: '继续试听', loading: '取消加载', playing: '暂停片段', failed: '重试试听', direct: '打开 MP3 试听片段' },
  en: { idle: 'Play 12 seconds', resume: 'Resume excerpt', loading: 'Cancel loading', playing: 'Pause excerpt', failed: 'Try again', direct: 'Open the MP3 excerpt' },
};

export function WorkExcerpt({ src, title, locale, children }: { src: string; title: string; locale: SiteLocale; children: ReactNode }) {
  const { audioRef, audioEvents, listen, playback, position, duration } = useRecordingLink();
  const text = labels[locale];
  const action = playback === 'idle' && position > 0 ? text.resume : text[playback];
  const Icon = playback === 'loading' ? LoaderCircle : playback === 'playing' ? Pause : Play;
  return (
    <div className={styles.preview}>
      <a className={styles.art} href={src} onClick={event => void listen(event)} aria-label={`${action} · ${title}`}>
        {children}
        <span className={styles.action}>
          <Icon size={14} fill={playback === 'loading' ? 'none' : 'currentColor'} aria-hidden="true" />
          {action}
          {position > 0 && duration > 0 && <span className={styles.clock}>{formatDemoTime(position)} / {formatDemoTime(duration)}</span>}
        </span>
        {duration > 0 && position > 0 && <span className={styles.progress} aria-hidden="true"
          style={{ transform: `scaleX(${Math.min(1, position / duration)})` }} />}
      </a>
      <audio ref={audioRef} preload="none" src={src} {...audioEvents} />
      {playback === 'failed' && <p role="status"><a className={styles.direct} href={src}>{text.direct}</a></p>}
    </div>
  );
}
