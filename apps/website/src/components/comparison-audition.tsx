'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LoaderCircle, Pause, Play } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { auditionStarted } from '../lib/media-events';
import { WorkflowAudition } from '../lib/workflow-audition';
import { workflowWaveExcerpt, type WorkflowRevision } from '../lib/workflow-score';
import type { SiteLocale } from '../lib/locale';
import styles from './workflow-showcase.module.css';

const copy = {
  'zh-CN': { idle: '循环试听', label: '循环试听第 2–3 小节', playing: '暂停', loading: '取消加载', failed: '无法播放选段，可重试或打开录音。', original: '原版录音', candidate: '候选录音' },
  en: { idle: 'Play loop', label: 'Play loop of bars 2–3', playing: 'Pause', loading: 'Cancel', failed: 'Couldn’t play the loop. Try again or open a recording.', original: 'Original audio', candidate: 'Candidate audio' },
};

export function ComparisonAudition({ locale, revision }: { locale: SiteLocale; revision: WorkflowRevision }) {
  const text = copy[locale];
  const toggleRef = useRef<HTMLButtonElement>(null);
  const player = useRef<WorkflowAudition | null>(null);
  const loading = useRef(false);
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'failed'>('idle');
  const stop = useCallback(() => {
    if (loading.current) {
      loading.current = false;
      player.current?.dispose();
      player.current = null;
    } else {
      player.current?.pause();
    }
    setState('idle');
  }, []);

  useEffect(() => {
    player.current?.select(revision);
  }, [revision]);

  useEffect(() => {
    const pauseForOtherMedia = (event: Event) => {
      if (event.target instanceof HTMLMediaElement && !event.target.paused) stop();
    };
    const pauseWhenHidden = () => { if (document.hidden) stop(); };
    const panel = toggleRef.current?.closest('[role="tabpanel"]');
    const visibility = panel && typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(entries => {
        if (!entries[entries.length - 1]?.isIntersecting) stop();
      })
      : undefined;
    if (panel) visibility?.observe(panel);
    document.addEventListener('play', pauseForOtherMedia, true);
    document.addEventListener('visibilitychange', pauseWhenHidden);
    window.addEventListener('pagehide', stop);
    return () => {
      document.removeEventListener('play', pauseForOtherMedia, true);
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      window.removeEventListener('pagehide', stop);
      visibility?.disconnect();
      player.current?.dispose();
      player.current = null;
    };
  }, [stop]);

  async function toggle() {
    if (loading.current || state === 'playing') { stop(); return; }
    let audition: WorkflowAudition | null = null;
    try {
      audition = player.current ??= new WorkflowAudition();
      audition.select(revision);
      document.dispatchEvent(new Event(auditionStarted));
      document.querySelectorAll<HTMLMediaElement>('audio, video').forEach(media => {
        if (!media.paused) media.pause();
      });
      loading.current = true;
      setState('loading');
      const buffers = await audition.prepare();
      if (audition !== player.current) return;
      loading.current = false;
      audition.start(buffers);
      setState('playing');
    } catch {
      if (audition !== player.current) return;
      loading.current = false;
      player.current?.dispose();
      player.current = null;
      setState('failed');
    }
  }

  const Icon = state === 'loading' ? LoaderCircle : state === 'playing' ? Pause : Play;
  return <>
    <Button ref={toggleRef} type="button" variant="ghost" size="sm" className={styles.auditionButton} data-audition={state}
      aria-label={state === 'playing' || state === 'loading' ? text[state] : text.label}
      onClick={() => void toggle()}>
      <Icon size={15} aria-hidden="true" />{text[state === 'failed' ? 'idle' : state]}
    </Button>
    {state === 'failed' && <div className={styles.audioError} role="alert">
      <span>{text.failed}</span>
      <a href={workflowWaveExcerpt('original')}>{text.original}</a>
      <a href={workflowWaveExcerpt('candidate')}>{text.candidate}</a>
    </div>}
  </>;
}
