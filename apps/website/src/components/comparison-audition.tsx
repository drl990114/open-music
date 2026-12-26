'use client';

import { useEffect, useRef } from 'react';
import { LoaderCircle, Pause, Play } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { useAuditionVisibility, useLoopAudition } from './use-audition';
import { WorkflowAudition } from '../lib/workflow-audition';
import { workflowScore, workflowWaveExcerpt, type WorkflowRevision } from '../lib/workflow-score';
import type { SiteLocale } from '../lib/locale';
import type { LoopBar } from '../lib/synchronized-loop';
import styles from './workflow-showcase.module.css';

const copy = {
  'zh-CN': { idle: '循环试听', label: '循环试听第 2–3 小节', playing: '暂停', loading: '取消加载', failed: '无法播放选段，可重试或打开录音。', original: '原版录音', candidate: '候选录音' },
  en: { idle: 'Play loop', label: 'Play loop of bars 2–3', playing: 'Pause', loading: 'Cancel', failed: 'Couldn’t play the loop. Try again or open a recording.', original: 'Original audio', candidate: 'Candidate audio' },
};

export function ComparisonAudition({ locale, revision, bar, onBeat }: {
  locale: SiteLocale;
  revision: WorkflowRevision;
  bar?: LoopBar;
  onBeat: (beat: number | undefined) => void;
}) {
  const text = copy[locale];
  const toggleRef = useRef<HTMLButtonElement>(null);
  const { status: state, toggle, player, stop } = useLoopAudition({
    part: revision, bar, create: () => new WorkflowAudition(),
  });
  useAuditionVisibility(toggleRef, '[role="tabpanel"]', stop);

  useEffect(() => {
    if (state !== 'playing') return;
    const { firstBeat, beatCount } = workflowScore.selection;
    const unsubscribe = player.current?.watchSteps(beatCount, step => onBeat(firstBeat + step));
    return () => {
      unsubscribe?.();
      onBeat(undefined);
    };
  }, [onBeat, player, state]);

  const Icon = state === 'loading' ? LoaderCircle : state === 'playing' ? Pause : Play;
  const number = workflowScore.selection.firstBeat / workflowScore.beatsPerBar + 1 + (bar ?? 0);
  const label = bar === undefined ? text.label : locale === 'en' ? `Play loop of bar ${number}` : `循环试听第 ${number} 小节`;
  const action = state === 'playing' || state === 'loading' ? text[state] : label;
  return <>
    <Button ref={toggleRef} type="button" variant="ghost" size="sm" className={styles.auditionButton} data-audition={state}
      aria-label={action} aria-keyshortcuts="L" aria-description={locale === 'en'
        ? 'Use left and right arrows to compare the original and candidate.' : '按左右方向键切换原版与候选。'}
      title={`${action} (L)`}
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
