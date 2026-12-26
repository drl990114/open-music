'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle, Pause, Play } from 'lucide-react';
import { Button } from '@openmusic/ui';
import type { SiteLocale } from '../lib/locale';
import { useAuditionVisibility, useLoopAudition } from './use-audition';
import { SynchronizedLoop, type LoopBar } from '../lib/synchronized-loop';
import { handleLoopKey, LoopBars } from './loop-bars';
import { scoreWorks } from '../lib/works';
import { workPartKinds, workPartLabel, workPartScores, workPartSource, type WorkPartKind, type WorkPartScore } from '../lib/work-parts';
import styles from './work-part-audition.module.css';

const labels = {
  'zh-CN': { listen: '分轨试听', play: '循环这两小节', pause: '暂停', cancel: '取消加载', choose: '选择试听声部', open: '打开两小节录音', error: '未能加载分轨。' },
  en: { listen: 'Hear the parts', play: 'Loop these two bars', pause: 'Pause', cancel: 'Cancel loading', choose: 'Choose a part', open: 'Open a two-bar recording', error: 'The parts couldn’t load.' },
};

function RecordingLinks({ score, locale }: { score: WorkPartScore; locale: SiteLocale }) {
  return <div>
    <p>{labels[locale].open}</p>
    <div className={styles.links}>{workPartKinds.map(part => <a key={part} href={workPartSource(score, part)}>{workPartLabel(score, part, locale)} <small>FLAC</small></a>)}</div>
  </div>;
}

function Audition({ score, locale, title }: { score: WorkPartScore; locale: SiteLocale; title: string }) {
  const text = labels[locale];
  const group = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [part, setPart] = useState<WorkPartKind>('band');
  const [selectedBar, setSelectedBar] = useState<LoopBar>();
  const { status, toggle, player, stop } = useLoopAudition({
    part, bar: selectedBar, create: () => new SynchronizedLoop(workPartKinds, kind => workPartSource(score, kind), 'full', part),
  });
  useAuditionVisibility(panel, 'details', stop);
  const [step, setStep] = useState<number>();
  const beats = score.groups.reduce((total, value) => total + value, 0);

  useEffect(() => {
    if (status !== 'playing') return;
    return player.current?.watchSteps(beats * 2, setStep);
  }, [beats, player, status]);

  const position = status === 'playing' ? step : undefined;
  const bar = position === undefined ? undefined : score.firstBar + Math.floor(position / beats);
  const pulse = position === undefined ? undefined : position % beats;
  const Icon = status === 'playing' ? Pause : status === 'loading' ? LoaderCircle : Play;
  const play = selectedBar === undefined ? text.play : locale === 'en'
    ? `Loop bar ${score.firstBar + selectedBar}` : `循环第 ${score.firstBar + selectedBar} 小节`;
  const action = status === 'playing' ? text.pause : status === 'loading' ? text.cancel : play;
  return <div ref={panel} className={styles.audition} data-work-audition={score.slug} role="group" aria-labelledby={group + "-title"}
    onKeyDown={event => handleLoopKey(event, selectedBar, setSelectedBar)}>
    <div className={styles.caption}>
      <strong id={group + '-title'}>{text.listen}<span className="sr-only"> · {title}</span></strong>
      <LoopBars first={score.firstBar} selected={selectedBar} playing={bar} locale={locale} onChange={setSelectedBar} />
      <span className={styles.pulse} aria-hidden="true">
        {score.groups.map((size, groupIndex) => {
          const offset = score.groups.slice(0, groupIndex).reduce((sum, count) => sum + count, 0);
          return <span key={groupIndex}>
            {Array.from({ length: size }, (_, index) =>
              <i key={index} data-pulse={pulse === offset + index ? offset + index + 1 : undefined} />)}
          </span>;
        })}
      </span>
    </div>
    <div className={styles.controls}>
      <Button type="button" variant="ghost" size="sm" className={styles.play} data-playback={status}
        aria-label={`${action} · ${title}`} aria-keyshortcuts="L" title={`${action} (L)`} onClick={() => void toggle()}>
        <Icon size={15} aria-hidden="true" /><span className={styles.label} data-width={play}>{action}</span>
      </Button>
      <fieldset className={styles.parts}>
        <legend className="sr-only">{text.choose}</legend>
        {workPartKinds.map(kind => <label key={kind}>
          <input type="radio" name={group} checked={part === kind} onChange={() => setPart(kind)} />
          <span>{workPartLabel(score, kind, locale)}</span>
        </label>)}
      </fieldset>
    </div>
    {status === 'failed' && <div role="status" className={styles.error}><p>{text.error}</p><RecordingLinks score={score} locale={locale} /></div>}
    <noscript><RecordingLinks score={score} locale={locale} /></noscript>
  </div>;
}

export function WorkPartAudition({ slug, locale }: { slug: string; locale: SiteLocale }) {
  const score = workPartScores.find(item => item.slug === slug);
  const work = scoreWorks.find(item => item.slug === slug);
  return score && work ? <Audition key={slug} score={score} title={work.notes[locale].title} locale={locale} /> : null;
}
