'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle, Pause, Play } from 'lucide-react';
import { Button } from '@openmusic/ui';
import type { SiteLocale } from '../lib/locale';
import { useAudition } from './use-audition';
import { SynchronizedLoop } from '../lib/synchronized-loop';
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
  const { begin, release } = useAudition();
  const player = useRef<SynchronizedLoop<WorkPartKind> | null>(null);
  const loopRange = useRef({ start: 0, end: 0 });
  const pending = useRef(false);
  const [part, setPart] = useState<WorkPartKind>('band');
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'failed'>('idle');

  const stop = useCallback((dispose = false) => {
    release();
    if (!dispose && !player.current) return;
    if (dispose || pending.current) {
      player.current?.dispose();
      player.current = null;
      pending.current = false;
    } else {
      player.current?.pause();
    }
    setStatus('idle');
  }, [release]);

  useEffect(() => {
    const sheet = panel.current?.closest('details');
    const region = sheet ?? panel.current;
    const closeSheet = () => { if (!sheet?.open) stop(true); };
    const hide = () => { if (document.hidden) stop(); };
    const visibility = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      if (!entries[entries.length - 1]?.isIntersecting) stop();
    }) : undefined;
    if (region) visibility?.observe(region);
    sheet?.addEventListener('toggle', closeSheet);
    document.addEventListener('visibilitychange', hide);
    return () => {
      visibility?.disconnect();
      sheet?.removeEventListener('toggle', closeSheet);
      document.removeEventListener('visibilitychange', hide);
      player.current?.dispose();
      player.current = null;
    };
  }, [stop]);

  async function toggle() {
    if (pending.current || status === 'playing') { stop(); return; }
    let current: SynchronizedLoop<WorkPartKind> | null = null;
    try {
      current = player.current ??= new SynchronizedLoop(workPartKinds, kind => workPartSource(score, kind), loopRange.current, part);
      current.select(part);
      begin(stop);
      pending.current = true;
      setStatus('loading');
      const buffers = await current.prepare();
      if (player.current !== current) return;
      const first = buffers[0];
      if (!first?.length || buffers.some(buffer => buffer.length !== first.length)) throw new Error('Mismatched score recordings');
      // The device can resample the file by a fraction of a frame. Loop the decoded pair of bars.
      loopRange.current.end = first.duration;
      current.start(buffers);
      pending.current = false;
      setStatus('playing');
    } catch {
      if (player.current !== current) return;
      release();
      current?.dispose();
      player.current = null;
      pending.current = false;
      setStatus('failed');
    }
  }

  const Icon = status === 'playing' ? Pause : status === 'loading' ? LoaderCircle : Play;
  const action = status === 'playing' ? text.pause : status === 'loading' ? text.cancel : text.play;
  return <div ref={panel} className={styles.audition} data-work-audition={score.slug} role="group" aria-labelledby={group + "-title"}>
    <div className={styles.caption}>
      <strong id={group + '-title'}>{text.listen}<span className="sr-only"> · {title}</span></strong>
      <span>{locale === 'en' ? `Bars ${score.firstBar}–${score.firstBar + 1}` : `第 ${score.firstBar}–${score.firstBar + 1} 小节`}</span>
    </div>
    <div className={styles.controls}>
      <Button type="button" variant="ghost" size="sm" className={styles.play} data-playback={status} aria-label={`${action} · ${title}`} onClick={() => void toggle()}>
        <Icon size={15} aria-hidden="true" />{action}
      </Button>
      <fieldset className={styles.parts}>
        <legend className="sr-only">{text.choose}</legend>
        {workPartKinds.map(kind => <label key={kind}>
          <input type="radio" name={group} checked={part === kind} onChange={() => {
            setPart(kind);
            player.current?.select(kind);
          }} />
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
