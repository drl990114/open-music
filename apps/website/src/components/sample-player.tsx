'use client';

import Link from 'next/link';
import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowRight, ArrowUpRight, AudioLines, ChevronDown, Guitar, ListMusic, LoaderCircle, Pause, Play, Repeat2, RotateCcw } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { cueRange, demo, demoCues, formatDemoTime, secondsPerBar } from '../lib/demo';
import score from '../lib/demo-score.json';
import { preloadVisibleRecording } from '../lib/media-preload';
import { sitePath, type SiteLocale } from '../lib/locale';
import { homeCopy } from '../lib/home-copy';
import { isRecordingActivation } from './use-recording-link';
import { HeroRecording } from './hero-recording';
import './sample-player-motion.css';

const copy = {
  'zh-CN': {
    title: demo.titles['zh-CN'],
    genre: '摇滚器乐',
    bass: '拨片贝斯',
    tip: '点击小节试听',
    playBar: (bar: number) => `从第 ${bar} 小节播放`,
    arrangement: '作曲与编曲',
    parts: '拨片贝斯、主音吉他、失真吉他、鼓组与清音吉他',
    tracks: '音轨',
    bars: '小节',
    description: '贝斯和底鼓一起落在第一拍。听两下低 F♯ 之后，贝斯怎样抢在第三拍前切到 E。第三小节，失真吉他加入。',
    guide: '段落导听',
    cueAction: { bridge: '听桥段', bass: '听贝斯', guitar: '听吉他' },
    cues: {
      bridge: ['舒缓桥段', '副歌的长音还在响。听清音吉他的最高音从 F♯ 降到 F、E，鼓手改在第二、四拍轻敲鼓边。'],
      bass: ['贝斯展示', '开头的乐句回来了。第 35 小节，贝斯从 D 爬到高音 C♯，再折回 A。'],
      guitar: ['吉他独奏', '吉他先把开头乐句里的 F♯ 拉长。第 43 小节，听它把 E 推到 F♯，接着一串通鼓带回副歌。'],
    },
    play: '播放示范曲',
    playKey: '播放',
    pauseKey: '暂停',
    replayKey: '重播',
    cancelKey: '取消',
    cancel: '取消加载示范曲',
    loop: '循环',
    loopTrack: '循环播放全曲',
    speed: '速度',
    playbackSpeed: '播放速度',
    downloadAudio: '下载试听音频',
    replay: '重新播放示范曲',
    pause: '暂停示范曲',
    release: '松开即可跳转',
    progress: '试听进度',
    elapsed: (current: string, total: string) => `${current}，共 ${total}`,
    unavailable: '试听暂时不可用',
    loading: '正在加载音频…',
    playing: '正在播放',
    ended: '播放结束',
    paused: '已暂停',
    ready: '就绪',
    playbackError: '无法播放试听音频。',
    loadError: '无法加载试听音频。',
    retry: '点播放按钮重试。',
  },
  en: {
    title: demo.titles.en,
    genre: 'Instrumental rock',
    bass: 'Picked bass',
    tip: 'Select a bar to play',
    playBar: (bar: number) => `Play from bar ${bar}`,
    arrangement: 'Composed and arranged with',
    parts: 'Picked bass, lead guitar, distorted rhythm guitar, drums and clean guitar',
    tracks: 'Tracks',
    bars: 'Bars',
    description: 'Bass and kick land together. Listen for two low F♯s and a shift to E just ahead of beat three. Distorted guitars come in on bar three.',
    guide: 'Listening guide',
    cueAction: { bridge: 'Play bridge from', bass: 'Play bass from', guitar: 'Play guitar from' },
    cues: {
      bridge: ['Quiet bridge', 'The lead rings out from the chorus. The clean guitar’s top note falls from F♯ to F to E over rim clicks on two and four.'],
      bass: ['Bass break', 'The opening riff returns. In bar 35, the bass climbs from D to a high C♯, then turns back down to A.'],
      guitar: ['Guitar solo', 'The lead holds the F♯ from the opening hook. Listen for the bend from E to F♯ in bar 43 and the tom fill that leads back into the chorus.'],
    },
    play: 'Play demo',
    playKey: 'Play',
    pauseKey: 'Pause',
    replayKey: 'Replay',
    cancelKey: 'Cancel',
    cancel: 'Cancel loading demo',
    loop: 'Loop',
    loopTrack: 'Loop full track',
    speed: 'Speed',
    playbackSpeed: 'Playback speed',
    downloadAudio: 'Download demo audio',
    replay: 'Replay demo',
    pause: 'Pause demo',
    release: 'Release to seek',
    progress: 'Playback position',
    elapsed: (current: string, total: string) => `${current} of ${total}`,
    unavailable: 'Demo unavailable',
    loading: 'Loading audio…',
    playing: 'Playing',
    ended: 'Playback finished',
    paused: 'Paused',
    ready: 'Ready',
    playbackError: 'The demo audio could not play.',
    loadError: 'The demo audio could not load.',
    retry: 'Press play to retry.',
  },
} as const;

const Waveform = memo(function Waveform() {
  const bars = demo.envelope.map((height, index) => <i key={index} style={{
    height: `${height}%`, '--wave-delay': `${Math.round(index * 450 / demo.envelope.length)}ms`,
  } as CSSProperties} />);
  return <div className="sample-waveform" aria-hidden="true">
    <div className="sample-waveform-bars">{bars}</div>
    <div className="sample-waveform-clip">
      <div className="sample-waveform-played">
        <div className="sample-waveform-bars">{bars}</div>
      </div>
    </div>
  </div>;
});

function paintProgress(timeline: HTMLElement | null, time: number, duration: number) {
  if (!timeline || !Number.isFinite(duration) || duration <= 0) return;
  const progress = `${Math.min(100, Math.max(0, time / duration * 100))}%`;
  if (timeline.style.getPropertyValue('--sample-progress') !== progress) {
    timeline.style.setProperty('--sample-progress', progress);
  }
}

function scoreBarAt(time: number) {
  // Match millisecond MP3 fragments and keep the last bar through the reverb tail.
  return Math.min(score.bars.length - 1, Math.floor((time + .0005) / secondsPerBar));
}

const seekSeconds: Record<string, number> = {
  ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -10, PageUp: 10,
};
const playbackSpeeds = [0.75, 1, 1.25, 1.5];

function usePlayback(locale: SiteLocale) {
  const text = copy[locale];
  const statusId = useId();
  const audioRef = useRef<HTMLAudioElement>(null);
  const deckRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const scrubPointer = useRef<number | null>(null);
  const requestRef = useRef(0);
  const pendingRef = useRef(false);
  const pendingCue = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playbackActive, setPlaybackActive] = useState(false);
  const [pending, setPending] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const displayedTime = useRef(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [duration, setDuration] = useState(demo.duration);
  const [canSeek, setCanSeek] = useState(false);
  const [loop, setLoop] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState<'playbackError' | 'loadError' | null>(null);
  const buffering = pending || (playing && !playbackActive);
  const position = scrubTime ?? currentTime;
  const atEnd = currentTime >= duration;
  const playbackStatus = error ? text.unavailable
    : scrubTime !== null ? text.release
    : buffering ? text.loading
      : playbackActive ? text.playing
        : atEnd ? text.ended
          : currentTime > 0 ? text.paused
            : text.ready;

  // Render the timestamp and score only when their displayed values change.
  // Native timeupdate also covers hidden tabs and reduced motion without a frame loop.
  const sampleClock = useCallback((audio: HTMLAudioElement) => {
    if (scrubPointer.current !== null) return;
    const { currentTime: time, duration } = audio;
    paintProgress(timelineRef.current, time, duration);
    const previous = displayedTime.current;
    if (previous === time) return;
    const playing = !audio.paused && !audio.ended && !audio.seeking && time > 0 && time < duration;
    const sameSecond = Math.floor(time) === Math.floor(previous);
    if (playing && previous > 0 && sameSecond && scoreBarAt(time) === scoreBarAt(previous)) return;
    displayedTime.current = time;
    setCurrentTime(time);
  }, []);

  useLayoutEffect(() => {
    displayedTime.current = currentTime;
    // A delayed React commit must never move the playhead back to an older tick.
    paintProgress(timelineRef.current, scrubTime ?? audioRef.current?.currentTime ?? currentTime, duration);
  }, [currentTime, duration, scrubTime]);

  useEffect(() => {
    const audio = audioRef.current;
    const timeline = timelineRef.current;
    const stopPreload = audio && timeline && preloadVisibleRecording(audio, timeline);
    return () => {
      stopPreload?.();
      requestRef.current += 1;
      pendingRef.current = false;
      audio?.pause();
    };
  }, []);

  useEffect(() => {
    const deck = deckRef.current;
    const timeline = timelineRef.current;
    const audio = audioRef.current;
    if (!deck || !timeline || !audio) return;
    const animatedElements = [deck, timeline];
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let frame: number | undefined;

    const tick = () => {
      sampleClock(audio);
      frame = requestAnimationFrame(tick);
    };

    const updateVisibility = () => {
      animatedElements.forEach(element => { element.dataset.pageVisible = String(!document.hidden); });
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      if (playbackActive && !document.hidden && !reduced?.matches && timeline.dataset.inView === 'true') {
        tick();
      }
    };

    document.addEventListener('visibilitychange', updateVisibility);
    reduced?.addEventListener('change', updateVisibility);
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.target instanceof HTMLElement) entry.target.dataset.inView = String(entry.isIntersecting);
      }
      updateVisibility();
    });
    animatedElements.forEach(element => {
      if (observer) observer.observe(element);
      else element.dataset.inView = 'true';
    });
    updateVisibility();

    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', updateVisibility);
      reduced?.removeEventListener('change', updateVisibility);
      observer?.disconnect();
    };
  }, [playbackActive, sampleClock]);

  function settlePlayback() {
    pendingRef.current = false;
    setPending(false);
  }

  async function playFrom(cueTime?: number) {
    const audio = audioRef.current;
    if (!audio) return;

    // WebKit can report ended before it marks the element paused or emits ended.
    const alreadyPlaying = (!audio.error && !audio.paused && !audio.ended) || pendingRef.current;
    if (cueTime === undefined && alreadyPlaying) {
      requestRef.current += 1;
      pendingCue.current = null;
      settlePlayback();
      audio.pause();
      return;
    }

    const reloading = Boolean(audio.error);
    if (reloading) audio.load();
    if (cueTime !== undefined) {
      if (!reloading && canSeek) {
        audio.currentTime = cueTime;
        setCurrentTime(cueTime);
      } else {
        // Keep play() inside the user gesture even if the recording has no metadata yet.
        pendingCue.current = cueTime;
      }
      if (alreadyPlaying) return;
    } else if (audio.ended) {
      audio.currentTime = 0;
      setCurrentTime(0);
    }
    const request = ++requestRef.current;
    setError(null);
    pendingRef.current = true;
    setPending(true);

    try {
      await audio.play();
      if (request !== requestRef.current) return;
      settlePlayback();
    } catch (cause) {
      if (request !== requestRef.current) return;
      pendingCue.current = null;
      settlePlayback();
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError('playbackError');
    }
  }

  const updateDuration = useCallback((audio: HTMLAudioElement) => {
    const audioDuration = audio.duration;
    const valid = audioDuration > 0 && Number.isFinite(audioDuration);
    setCanSeek(valid);
    if (valid) {
      setDuration(audioDuration);
      if (pendingCue.current !== null) {
        const target = Math.min(audioDuration, pendingCue.current);
        pendingCue.current = null;
        audio.currentTime = target;
        setCurrentTime(target);
      }
    }
  }, []);
  const registerAudio = useCallback((audio: HTMLAudioElement | null) => {
    audioRef.current = audio;
    if (!audio) return;
    audio.dataset.sampleReady = '';
    // Preloaded audio can have metadata before React attaches event handlers.
    if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) updateDuration(audio);
  }, [updateDuration]);

  function seek(seconds: number) {
    const audio = audioRef.current;
    if (!audio || !canSeek) return;
    const nextTime = Math.min(duration, Math.max(0, seconds));
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  function cancelScrub(pointerId: number) {
    if (scrubPointer.current !== pointerId) return;
    scrubPointer.current = null;
    setScrubTime(null);
    setCurrentTime(audioRef.current?.currentTime ?? 0);
  }

  const timeline = (
    <div
      ref={timelineRef}
      className="sample-timeline"
      onPointerMove={event => {
        if (event.pointerType !== 'mouse' || !canSeek) return;
        const timeline = event.currentTarget;
        const bounds = timeline.getBoundingClientRect();
        if (!bounds.width) return;
        const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
        timeline.style.setProperty('--sample-hover', `${fraction * 100}%`);
        timeline.dataset.previewTime = formatDemoTime(fraction * duration);
      }}
      onPointerLeave={event => { delete event.currentTarget.dataset.previewTime; }}
    >
      <Waveform />
      <input
        className="sample-progress"
        aria-label={text.progress}
        aria-valuetext={text.elapsed(formatDemoTime(position), formatDemoTime(duration))}
        type="range"
        min={0}
        max={duration}
        step="any"
        value={Math.min(position, duration)}
        disabled={!canSeek}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          // Let the native range capture its thumb. Capturing the input
          // itself prevents WebKit from tracking subsequent drag moves.
          scrubPointer.current = event.pointerId;
          setScrubTime(audioRef.current?.currentTime ?? event.currentTarget.valueAsNumber);
        }}
        onPointerUp={event => {
          if (scrubPointer.current !== event.pointerId) return;
          scrubPointer.current = null;
          setScrubTime(null);
          seek(event.currentTarget.valueAsNumber);
        }}
        onPointerCancel={event => cancelScrub(event.pointerId)}
        onLostPointerCapture={event => cancelScrub(event.pointerId)}
        onKeyDown={(event) => {
          if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            seek(event.key === 'Home' ? 0 : duration);
            return;
          }
          const seconds = seekSeconds[event.key];
          if (seconds === undefined) return;
          event.preventDefault();
          seek((audioRef.current?.currentTime ?? currentTime) + seconds);
        }}
        onChange={event => {
          if (scrubPointer.current === null) seek(event.currentTarget.valueAsNumber);
          else setScrubTime(event.currentTarget.valueAsNumber);
        }}
      />
    </div>
  );

  const playLabel = pending ? text.cancel : playing ? text.pause : atEnd && !error ? text.replay : text.play;
  const playIcon = (
    <span className="sample-play-icon" data-loading={buffering}>
      {buffering ? <LoaderCircle size={20} aria-hidden="true" /> : playing ? <Pause size={18} fill="currentColor" aria-hidden="true" /> : atEnd && !error ? <RotateCcw size={18} aria-hidden="true" /> : <Play size={18} fill="currentColor" aria-hidden="true" />}
      <span className="sr-only">{pending ? text.cancelKey : playing ? text.pauseKey : atEnd && !error ? text.replayKey : text.playKey}</span>
    </span>
  );

  const failure = error && <div className="sample-error">
    <p>{text[error]} {text.retry}</p>
    <a className="sample-audio-download" href={demo.audioUrl} download={`${text.title}.mp3`}>{text.downloadAudio}</a>
  </div>;

  function changeSpeed(rate: number) {
    const audio = audioRef.current;
    if (!audio) return;
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
    setSpeed(rate);
  }

  const audio = (
    <audio
      className="sample-native-audio"
      data-recording-title={text.title}
      data-recording-artwork={demo.sleeveUrl}
      data-recording-control="sample-play-control"
      controls
      ref={registerAudio}
      src={demo.audioUrl}
      preload="none"
      loop={loop}
      onRateChange={event => setSpeed(event.currentTarget.playbackRate)}
      onLoadedMetadata={event => updateDuration(event.currentTarget)}
      onDurationChange={event => updateDuration(event.currentTarget)}
      onEmptied={() => setCanSeek(false)}
      onTimeUpdate={event => sampleClock(event.currentTarget)}
      onSeeked={event => setCurrentTime(event.currentTarget.currentTime)}
      onPlay={() => setPlaying(true)}
      onPlaying={() => setPlaybackActive(true)}
      onWaiting={() => setPlaybackActive(false)}
      onStalled={(event) => {
        // Fetching can stall while already-buffered audio keeps playing.
        if (event.currentTarget.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
          setPlaybackActive(false);
        }
      }}
      onPause={event => {
        if (event.currentTarget.paused) pendingCue.current = null;
        setCurrentTime(event.currentTarget.currentTime);
        setPlaying(false);
        setPlaybackActive(false);
      }}
      onEnded={(event) => {
        requestRef.current += 1;
        settlePlayback();
        setPlaying(false);
        setPlaybackActive(false);
        setCurrentTime(event.currentTarget.currentTime);
      }}
      onError={() => {
        requestRef.current += 1;
        pendingCue.current = null;
        settlePlayback();
        scrubPointer.current = null;
        setScrubTime(null);
        setPlaying(false);
        setPlaybackActive(false);
        setCanSeek(false);
        setError('loadError');
      }}
    />
  );

  function prepareRecording() {
    const audio = audioRef.current;
    if (audio?.paused && audio.preload !== 'auto') audio.preload = 'auto';
  }

  // Keep the MP3 and each timestamp usable before hydration and in a new tab.
  function recordingLink(start?: number) {
    return {
      href: start === undefined ? demo.audioUrl : `${demo.audioUrl}#t=${start.toFixed(3)}`,
      onFocus: prepareRecording,
      onPointerEnter: prepareRecording,
      onClick(event: MouseEvent<HTMLAnchorElement>) {
        if (!isRecordingActivation(event) || !audioRef.current?.hasAttribute('data-sample-ready')) return;
        event.preventDefault();
        void playFrom(start);
      },
    };
  }

  return {
    text, playLabel, playIcon, failure, playFrom, statusId, buffering, prepareRecording, recordingLink,
    audio, audioRef, deckRef, timeline, position, duration, playing, playbackActive, pending, error,
    currentTime, playbackStatus, loop, setLoop, speed, changeSpeed, scrubbing: scrubTime !== null,
  };
}

function SampleScore({ locale, position, recordingLink }: {
  locale: SiteLocale;
  position: number;
  recordingLink: ReturnType<typeof usePlayback>['recordingLink'];
}) {
  const text = copy[locale];
  const active = scoreBarAt(position);
  const page = Math.floor(active / score.barsPerRow);
  const first = page * score.barsPerRow;
  const range = `${first + 1}–${first + score.barsPerRow}`;
  return (
    <figure className="sample-score">
      <figcaption>
        <span><Guitar size={16} aria-hidden="true" />{text.bass}</span>
        <span>{position === 0 ? text.tip : locale === 'en' ? `Bars ${range}` : `第 ${range} 小节`}</span>
      </figcaption>
      <div className="sample-paper" style={{
        aspectRatio: `${score.width} / ${score.rowHeight}`,
        backgroundPositionY: `${page / (score.bars.length / score.barsPerRow - 1) * 100}%`,
      }}>
        {score.bars.slice(first, first + score.barsPerRow).map(({ left, right }, index) => {
          const bar = first + index;
          const label = text.playBar(bar + 1);
          return <a key={index} {...recordingLink(bar * secondsPerBar)} title={label}
            aria-label={label} aria-current={active === bar ? 'time' : undefined}
            style={{ left: `${left / score.width * 100}%`, width: `${(right - left) / score.width * 100}%` }} />;
        })}
      </div>
    </figure>
  );
}

export function SamplePlayer({ locale = 'zh-CN', children }: { locale?: SiteLocale; children?: ReactNode }) {
  const {
    text, playLabel, playIcon, failure, playFrom, statusId, buffering, prepareRecording, recordingLink,
    audio, audioRef, deckRef, timeline, position, duration, playing, playbackActive, pending, error,
    currentTime, playbackStatus, loop, setLoop, speed, changeSpeed, scrubbing,
  } = usePlayback(locale);
  const home = homeCopy[locale];
  const [expanded, setExpanded] = useState(false);
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = controls.current;
    if (!expanded || !row) return;
    // Leave the score in view and only move if the newly opened cues would
    // be below the fold. Keep keyboard focus on the disclosure button.
    const available = window.innerHeight - row.getBoundingClientRect().bottom;
    if (available >= Math.min(320, window.innerHeight * .48)) return;
    row.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }, [expanded]);
  const currentBar = scoreBarAt(currentTime) + 1;
  const activeCue = !error && demoCues.find(cue => currentBar >= cue.firstBar && currentBar <= cue.lastBar);

  return (
    <div className="site-hero">
      {children}
      <section id="listen" className="listen-section" aria-labelledby="listen-title">
        <h2 id="listen-title" className="sr-only">{home.demo}</h2>
        <div id="sample-player" className="sample-player">
          <div className="sample-studio">
            <div ref={deckRef} className="hero-art" data-hero-enter="3" data-playing={playbackActive}
              data-cued={playbackActive || (position > 0 && position < duration)}
              data-scrubbing={scrubbing} style={{ '--groove': Math.min(1, position / duration) } as CSSProperties}>
              <div className="record-stage">
                <HeroRecording speed={speed} />
                <a {...recordingLink()} className="site-cta-listen" data-recording-for="sample-play-control"
                  aria-label={`${playLabel} · ${text.title}`} aria-describedby={statusId} aria-busy={buffering}>
                  <span className="record-toggle">{playIcon}</span>
                </a>
              </div>
            </div>
            <div className="sample-sheet">
              <div className="sample-header">
                <div className="sample-heading">
                  <h3 className="sample-title">{text.title}</h3>
                  <span>
                    <span className="sample-genre">{text.genre} · </span><span className="sample-tempo">{demo.tempo} BPM</span>
                    <span className="sample-separator"> · </span>
                    <span className="sr-only">{text.arrangement} </span><bdi>{demo.arrangementModel}</bdi>
                  </span>
                </div>
                <a className="listen-score" href={demo.scoreUrl} download={`${text.title}.gp`} aria-label={`${home.score} · Guitar Pro`}>
                  <ArrowDownToLine size={17} aria-hidden="true" /><span>{home.score}</span>
                </a>
              </div>
              <SampleScore locale={locale} position={position} recordingLink={recordingLink} />
              <div className="sample-controls" ref={controls}>
                <form id="sample-play-form" action={demo.audioUrl} method="get" onSubmit={event => {
                  if (!audioRef.current) return;
                  event.preventDefault();
                  void playFrom();
                }}>
                  <input type="hidden" name="v" value={demo.audioSha256Prefix} />
                  <Button type="submit" className="sample-play-button" variant="default" id="sample-play-control"
                    data-sample-toggle="" data-sample-playing={playing || pending} onFocus={prepareRecording}
                    onPointerEnter={prepareRecording} aria-label={playLabel} aria-describedby={statusId} aria-busy={buffering}>
                    {playIcon}
                  </Button>
                </form>
                <div className="sample-monitor">
                  <span className="sample-time"><strong>{formatDemoTime(position)}</strong></span>
                  {timeline}
                  <span className="sample-time">{formatDemoTime(duration)}</span>
                </div>
                <Button variant="ghost" className="sample-expand" aria-expanded={expanded} aria-controls="sample-guide"
                  onClick={() => setExpanded(!expanded)}>
                  <ListMusic size={18} aria-hidden="true" /><span className="sample-cues-title">{text.guide}</span>
                  <span className="sample-cues-short" aria-hidden="true">{locale === 'en' ? 'Guide' : '导听'}</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </div>
          <p className="sr-only" id={statusId} role="status" aria-live="polite" aria-atomic="true">
            {playbackStatus}
          </p>
          {failure && <div role="alert">{failure}</div>}
          {audio}
          <noscript><a className="sample-audio-download" href={demo.audioUrl} download={`${text.title}.mp3`}>{text.downloadAudio}</a></noscript>
          <div className="sample-disclosure" id="sample-guide" data-expanded={expanded}>
            <div className="sample-guide">
              <div className="sample-notes">
                <p className="sample-meta">{text.arrangement} <bdi>{demo.arrangementModel}</bdi> · {demo.tracks} {text.tracks} · {demo.measures} {text.bars}</p>
                <p>{text.parts}</p>
                <div className="sample-options">
                  <Button className="sample-loop" variant="ghost" aria-pressed={loop} aria-label={text.loopTrack} onClick={() => setLoop(!loop)}>
                    <Repeat2 size={17} aria-hidden="true" />{text.loop}
                  </Button>
                  <label className="sample-rate">
                    {text.speed}
                    <select aria-label={text.playbackSpeed} value={speed} onChange={event => changeSpeed(Number(event.currentTarget.value))}>
                      {playbackSpeeds.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
                    </select>
                    <ChevronDown size={12} aria-hidden="true" />
                  </label>
                </div>
              </div>
              <div className="sample-cues">
                <ol>
                  {demoCues.map(cue => {
                    const { start } = cueRange(cue);
                    const current = cue === activeCue;
                    const [title, note] = text.cues[cue.id];
                    const bars = locale === 'en' ? `Bars ${cue.firstBar}–${cue.lastBar}` : `第 ${cue.firstBar}–${cue.lastBar} 小节`;
                    const Icon = current && playbackActive ? AudioLines : Play;
                    return <li key={cue.id}>
                      <a {...recordingLink(start)} data-sample-cue={cue.id}
                        aria-current={current ? 'true' : undefined}
                        aria-describedby={`sample-cue-note-${cue.id}`}>
                        <Icon size={15} aria-hidden="true" />
                        <span className="sr-only">{text.title} · {text.cueAction[cue.id]} </span>
                        <span className="sample-cue-time">{formatDemoTime(start)}</span>
                        <strong>{title}</strong>
                        <small id={`sample-cue-note-${cue.id}`} aria-hidden="true">{bars}<span className="sr-only"> · {note}</span></small>
                      </a>
                    </li>;
                  })}
                </ol>
                <p className="sample-description">{activeCue ? text.cues[activeCue.id][1] : text.description}</p>
              </div>
              <div className="listen-foot">
                <a href="#workflow-compare" className="listen-next" data-motion-link>{home.nextComparison} <ArrowRight size={16} aria-hidden="true" /></a>
                <Link href={sitePath(locale, 'credits') + '#sample-resources'}>{home.sampleCredits} <ArrowUpRight size={14} aria-hidden="true" /></Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
