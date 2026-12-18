'use client';

import { useRef, useState, type MouseEvent } from 'react';
import { ArrowDownToLine, ChevronDown, CirclePlay, Play } from 'lucide-react';
import { demo } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';
import styles from './desktop-walkthrough.module.css';

const media = '/video/desktop-walkthrough';
const chapterStarts = [2.45, 5.1, 12];
const videoLoadHints = { loading: 'lazy', preload: 'none' } as const;

const copy = {
  'zh-CN': {
    title: '循环与恢复', format: 'OpenMusic 0.0.2 · macOS 开发版实录 · 早期编曲',
    watch: '看桌面演示，循环两小节再恢复原版',
    duration: '16.8 秒', chapters: '跳到操作', zoom: '放大操作区',
    download: '下载 MP4', error: '这段实录未能在页面中播放。你可以阅读操作步骤，或下载 MP4。',
    steps: [
      ['选中两小节', '在 100 BPM 慢练版中，选中贝斯第 1–2 小节。'],
      ['循环试听', '点「循环试听」，听贝斯和鼓组配合。'],
      ['恢复原版', '暂停后从「历史」恢复 136 BPM 原版。慢练版也会保留。'],
    ],
  },
  en: {
    title: 'Loop and restore', format: 'OpenMusic 0.0.2 · macOS dev recording · Earlier arrangement',
    watch: 'Watch the desktop demo · Loop two bars and restore the original',
    duration: '16.8 sec', chapters: 'Jump to a step', zoom: 'Focus on the workspace',
    download: 'Download the MP4', error: 'This recording could not play here. Read the steps or download the MP4.',
    steps: [
      ['Select two bars', 'Select bass bars 1–2 in the 100 BPM practice score.'],
      ['Loop the selection', 'Choose Loop selection to hear the bass and drums together.'],
      ['Restore the original', 'Pause and restore the 136 BPM original from History. The practice version stays available.'],
    ],
  },
} as const;

export function DesktopWalkthrough({ locale }: { locale: SiteLocale }) {
  const text = copy[locale];
  const videoRef = useRef<HTMLVideoElement>(null);
  const pendingStart = useRef<number | null>(null);
  const attempt = useRef(0);
  const [chapter, setChapter] = useState(-1);
  const [failed, setFailed] = useState(false);

  function showFailure() {
    pendingStart.current = null;
    setChapter(-1);
    setFailed(true);
  }

  async function playChapter(event: MouseEvent<HTMLAnchorElement>, start: number) {
    const video = videoRef.current;
    if (!video || failed || event.defaultPrevented || event.button !== 0
      || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const request = ++attempt.current;
    const bounds = video.getBoundingClientRect();
    const topInset = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    if (bounds.top < topInset || bounds.bottom > window.innerHeight) {
      video.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    if (event.detail === 0) video.focus({ preventScroll: true });
    try {
      pendingStart.current = video.readyState === HTMLMediaElement.HAVE_NOTHING ? start : null;
      if (pendingStart.current === null) video.currentTime = start;
      await video.play();
    } catch (error) {
      if (request === attempt.current && !(error instanceof DOMException && error.name === 'AbortError')) showFailure();
    }
  }

  const recording = <section id="desktop-walkthrough" tabIndex={-1} className={styles.walkthrough} aria-labelledby="desktop-walkthrough-title">
    <header className={styles.heading}>
      <div>
        <p className={styles.format}>{text.format}</p>
        <h3 id="desktop-walkthrough-title">{text.title}</h3>
      </div>
      <p className={styles.byline}>{demo.titles[locale]}<span aria-hidden="true"> / </span>{text.duration}</p>
    </header>
    <div className={styles.spread}>
      <div className={styles.media}>
        <div className={styles.screen}>
          <video className={styles.video} ref={videoRef} aria-label={text.title}
            controls playsInline tabIndex={0} {...videoLoadHints} poster={`${media}.webp`} width={1200} height={760}
            onLoadedMetadata={event => {
              if (pendingStart.current === null) return;
              event.currentTarget.currentTime = pendingStart.current;
              pendingStart.current = null;
            }}
            onTimeUpdate={event => {
              const time = event.currentTarget.currentTime;
              setChapter(chapterStarts.filter(start => time + .001 >= start).length - 1);
            }}
            onPlaying={() => setFailed(false)}
            onError={showFailure}>
            <source src={`${media}.mp4`} type="video/mp4" onError={showFailure} />
            <track kind="captions" src={`${media}.zh.vtt`} srcLang="zh-CN" label="简体中文" default={locale === 'zh-CN'} />
            <track kind="captions" src={`${media}.en.vtt`} srcLang="en" label="English" default={locale === 'en'} />
          </video>
        </div>
        <div className={styles.tools}>
          <label className={styles.zoom}><input type="checkbox" defaultChecked />{text.zoom}</label>
          <a href={`${media}.mp4`} download><ArrowDownToLine size={15} aria-hidden="true" />{text.download}</a>
        </div>
        {failed && <p className={styles.error} role="status">{text.error}</p>}
      </div>
      <div className={styles.guide}>
        <h4>{text.chapters}</h4>
        <ol>
          {text.steps.map(([label, description], index) => {
            const start = chapterStarts[index]!;
            const noteId = `walkthrough-step-${index + 1}`;
            return <li key={start}>
              <a href={`${media}.mp4#t=${start}`} onClick={event => void playChapter(event, start)}
                aria-current={chapter === index ? 'time' : undefined} aria-describedby={noteId}>
                <span className={styles.time}>0:{String(Math.floor(start)).padStart(2, '0')}</span>
                <span>{label}</span><Play size={13} aria-hidden="true" />
              </a>
              <p id={noteId}>{description}</p>
            </li>;
          })}
        </ol>
      </div>
    </div>
  </section>;

  // A direct #desktop-walkthrough link can open the disclosure before hydration.
  return <details className="walkthrough-disclosure" suppressHydrationWarning onToggle={event => {
    if (event.currentTarget.open) return;
    attempt.current++;
    pendingStart.current = null;
    videoRef.current?.pause();
  }}>
    <summary><CirclePlay size={21} aria-hidden="true" />{text.watch}<ChevronDown size={17} aria-hidden="true" /></summary>
    {recording}
  </details>;
}
