'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, LoaderCircle, Pause, Play, Repeat2 } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { preloadVisibleRecording } from '../lib/media-preload';
import { useAudition } from './use-audition';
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
  const { begin, release } = useAudition();
  const player = useRef<SynchronizedLoop<'study'> | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'failed'>('idle');
  const [failed, setFailed] = useState(false);

  const stopLoop = useCallback(() => {
    release();
    if (!player.current) return;
    player.current.dispose();
    player.current = null;
    setStatus('idle');
  }, [release]);

  useEffect(() => {
    const audio = audioRef.current;
    const study = audio?.closest('details');
    if (!audio || !study) return;
    const stopClosedStudy = () => {
      if (study.open) return;
      if (!audio.paused) audio.pause();
      stopLoop();
    };
    study.addEventListener('toggle', stopClosedStudy);
    const stopPreload = preloadVisibleRecording(audio);
    return () => {
      stopPreload?.();
      study.removeEventListener('toggle', stopClosedStudy);
      player.current?.dispose();
      player.current = null;
    };
  }, [stopLoop]);

  async function toggleLoop() {
    const audio = audioRef.current;
    if (!audio) return;
    if (player.current) { stopLoop(); return; }
    setFailed(false);
    const range = { start: 0, end: 0 };
    let current: SynchronizedLoop<'study'> | null = null;
    try {
      current = new SynchronizedLoop(['study'], () => url, range, 'study');
      player.current = current;
      setStatus('loading');
      begin(stopLoop);
      const buffers = await current.prepare();
      if (player.current !== current) return;
      range.end = buffers[0].duration;
      current.start(buffers);
      setStatus('playing');
    } catch {
      if (player.current !== current) return;
      release();
      current?.dispose();
      player.current = null;
      setStatus('failed');
      setFailed(true);
    }
  }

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
        <Button size="sm" variant="ghost" className={styles.loop} data-practice-loop={instrument} data-playback={status} aria-pressed={status === 'playing'} onClick={() => void toggleLoop()}>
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
