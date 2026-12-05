'use client';

import type { ReactNode } from 'react';
import { LoaderCircle, Pause, Play } from 'lucide-react';
import type { SiteLocale } from '../lib/locale';
import { useRecordingLink } from './use-recording-link';
import styles from './collection-shelf.module.css';

const labels = {
  'zh-CN': { idle: '试听 12 秒', loading: '取消加载', playing: '暂停片段', failed: '重试试听', direct: '打开 MP3 试听片段' },
  en: { idle: 'Play 12 seconds', loading: 'Cancel loading', playing: 'Pause excerpt', failed: 'Try again', direct: 'Open the MP3 excerpt' },
};

export function WorkExcerpt({ src, title, locale, children }: { src: string; title: string; locale: SiteLocale; children: ReactNode }) {
  const { audioRef, audioEvents, listen, playback } = useRecordingLink();
  const text = labels[locale];
  const Icon = playback === 'loading' ? LoaderCircle : playback === 'playing' ? Pause : Play;
  return (
    <div className={styles.preview}>
      <a className={styles.art} href={src} onClick={event => void listen(event)} aria-label={`${text[playback]} · ${title}`}>
        {children}
        <span className={styles.action}>
          <Icon size={14} fill={playback === 'loading' ? 'none' : 'currentColor'} aria-hidden="true" />
          {text[playback]}
        </span>
      </a>
      <audio ref={audioRef} preload="none" src={src} {...audioEvents} />
      {playback === 'failed' && <p role="status"><a className={styles.direct} href={src}>{text.direct}</a></p>}
    </div>
  );
}
