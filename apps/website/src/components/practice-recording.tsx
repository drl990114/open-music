'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, LoaderCircle, Pause, Play, Repeat2 } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { preloadVisibleRecording } from '../lib/media-preload';
import { useAuditionVisibility, useLoopAudition } from './use-audition';
import { SynchronizedLoop } from '../lib/synchronized-loop';
import type { SiteLocale } from '../lib/locale';
import styles from './practice-examples.module.css';

const labels = {
  'zh-CN': { listen: '试听练习', score: '下载曲谱', loop: '循环练习', cancel: '取消加载', stop: '停止循环', failed: '无法播放，打开 MP3' },
  en: { listen: 'Play study', score: 'Download score', loop: 'Loop study', cancel: 'Cancel loading', stop: 'Stop loop', failed: 'Playback unavailable. Open MP3' },
};

export function PracticeRecording({ instrument, title, locale }: { instrument: string; title: string; locale: SiteLocale }) {
  const text = labels[locale];
  const url = `/practice/${instrument}.mp3`;
  const audioRef = useRef<HTMLAudioElement>(null);
  const [failed, setFailed] = useState(false);
  const { status, toggle, stop: stopLoop } = useLoopAudition({
    part: 'study', create: () => new SynchronizedLoop(['study'], () => url, 'full', 'study'),
    disposeOnStop: true,
    onError: () => setFailed(true),
  });

  const stopStudy = useCallback((closed?: boolean) => {
    const audio = audioRef.current;
    if (closed && audio && !audio.paused) audio.pause();
    stopLoop();
  }, [stopLoop]);
  useAuditionVisibility(audioRef, 'details', stopStudy);
  useEffect(() => {
    if (audioRef.current) return preloadVisibleRecording(audioRef.current);
  }, []);

  const LoopIcon = status === 'loading' ? LoaderCircle : status === 'playing' ? Pause : Repeat2;

  return (
    <div className={styles.recording}>
      <audio ref={audioRef} controls preload="none" aria-label={`${text.listen} · ${title}`} src={url}
        onPlaying={() => setFailed(false)}
        onError={() => setFailed(true)}
      />
      <noscript>
        <a className={styles.audioLink} href={url}><Play size={15} aria-hidden="true" />{text.listen} <span lang="en">MP3</span></a>
      </noscript>
      {failed && <a className={styles.audioLink} href={url}>{text.failed}</a>}
      <div className={styles.recordActions}>
        <Button size="sm" variant="ghost" className={styles.loop} data-practice-loop={instrument} data-playback={status} aria-pressed={status === 'playing'} onClick={() => { setFailed(false); void toggle(); }}>
          <LoopIcon size={16} aria-hidden="true" />{status === 'loading' ? text.cancel : status === 'playing' ? text.stop : text.loop}
        </Button>
        <Button asChild variant="ghost" size="sm" className={styles.download}>
          <a href={`/practice/${instrument}.gp`} download={`${title}.gp`}><ArrowDownToLine size={16} aria-hidden="true" />
            {text.score} <span lang="en">Guitar Pro</span>
          </a>
        </Button>
      </div>
    </div>
  );
}
