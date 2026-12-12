'use client';

import Image from 'next/image';
import { createContext, memo, useCallback, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { AudioLines, ChevronDown, LoaderCircle, Pause, Play, Repeat2, RotateCcw } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { cueRange, demo, demoCues, formatDemoTime } from '../lib/demo';
import { preloadVisibleRecording } from '../lib/media-preload';
import type { SiteLocale } from '../lib/locale';
import './sample-player-motion.css';

const copy = {
  'zh-CN': {
    title: demo.titles['zh-CN'],
    genre: '摇滚器乐',
    arrangement: '编曲',
    tracks: '音轨',
    bars: '小节',
    description: '第 5 小节，吉他连弹三个上行音。最后一遍副歌里，这句旋律高了一个八度。',
    guide: '段落导听',
    cueAction: '从这里试听',
    cues: {
      bridge: ['舒缓桥段', '风琴从 B 降到 A、G。第 26 小节第三拍，吉他反向弹回去。'],
      bass: ['贝斯展示', '贝斯从低 E 跳高八度。第 30 小节第三拍，贝斯和底鼓一起落下。'],
      guitar: ['吉他独奏', '第 36 小节，吉他把 A 推到 B，一串通鼓带回副歌。'],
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
    arrangement: 'Arranged with',
    tracks: 'Tracks',
    bars: 'Bars',
    description: 'The three rising guitar notes in bar 5 return an octave higher in the final chorus.',
    guide: 'Listening guide',
    cueAction: 'Play from here',
    cues: {
      bridge: ['Quiet bridge', 'The organ descends B–A–G. The guitar reverses it on beat three of bar 26.'],
      bass: ['Bass break', 'The bass jumps an octave from low E and meets the kick on beat three of bar 30.'],
      guitar: ['Guitar solo', 'A bend from A to B in bar 36 and a tom fill lead back to the chorus.'],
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
  const bars = demo.envelope.map((height, index) => <i key={index} style={{ height: `${height}%` }} />);
  return <div className="sample-waveform" aria-hidden="true">
    <div className="sample-waveform-bars">{bars}</div>
    <div className="sample-waveform-bars sample-waveform-played">{bars}</div>
  </div>;
});

function progressPercent(time: number, duration: number) {
  return `${Math.min(100, Math.max(0, time / duration * 100))}%`;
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
  const heroTimelineRef = useRef<HTMLDivElement>(null);
  const scrubPointer = useRef<number | null>(null);
  const requestRef = useRef(0);
  const pendingRef = useRef(false);
  const pendingCue = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playbackActive, setPlaybackActive] = useState(false);
  const [pending, setPending] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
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

  useEffect(() => {
    const audio = audioRef.current;
    const hero = heroTimelineRef.current;
    const stopMetadata = audio && hero && preloadVisibleRecording(audio, hero);
    const stopPreload = audio && preloadVisibleRecording(audio, audio.closest('.sample-console') ?? audio, 'auto');
    return () => {
      stopMetadata?.();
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
    const timelines = heroTimelineRef.current ? [timeline, heroTimelineRef.current] : [timeline];
    const animatedElements = [deck, ...timelines];
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let frame: number | undefined;

    // Native timeupdate drives the accessible control and timestamp. Between those
    // events only the visible, decorative playhead needs frame-rate updates.
    const paintProgress = () => {
      if (scrubPointer.current === null && Number.isFinite(audio.duration) && audio.duration > 0) {
        const progress = progressPercent(audio.currentTime, audio.duration);
        for (const element of timelines) {
          if (element.dataset.inView === 'true') element.style.setProperty('--sample-progress', progress);
        }
      }
      frame = requestAnimationFrame(paintProgress);
    };

    const updateVisibility = () => {
      animatedElements.forEach(element => { element.dataset.pageVisible = String(!document.hidden); });
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      if (playbackActive && !document.hidden && !reduced?.matches && timelines.some(element => element.dataset.inView === 'true')) {
        paintProgress();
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
  }, [playbackActive]);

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

  function timeline(ref: RefObject<HTMLDivElement | null>) {
    return (
      <div
        ref={ref}
        className="sample-timeline"
        style={{ '--sample-progress': progressPercent(position, duration) } as CSSProperties}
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
            setScrubTime(event.currentTarget.valueAsNumber);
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
  }

  const playLabel = pending ? text.cancel : playing ? text.pause : atEnd && !error ? text.replay : text.play;
  const playIcon = (
    <span className="sample-play-icon" data-loading={buffering}>
      {buffering ? <LoaderCircle size={20} aria-hidden="true" /> : playing ? <Pause size={18} fill="currentColor" aria-hidden="true" /> : atEnd && !error ? <RotateCcw size={18} aria-hidden="true" /> : <Play size={18} fill="currentColor" aria-hidden="true" />}
    </span>
  );
  const time = <span className="sample-time"><strong>{formatDemoTime(position)}</strong> / {formatDemoTime(duration)}</span>;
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
      data-recording-artwork={demo.coverUrl}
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
      onTimeUpdate={event => setCurrentTime(event.currentTarget.currentTime)}
      onPlay={() => setPlaying(true)}
      onPlaying={() => setPlaybackActive(true)}
      onWaiting={() => setPlaybackActive(false)}
      onStalled={(event) => {
        // Fetching can stall while already-buffered audio keeps playing.
        if (event.currentTarget.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
          setPlaybackActive(false);
        }
      }}
      onPause={() => {
        if (audioRef.current?.paused) pendingCue.current = null;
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

  return {
    locale, text, playLabel, playIcon, time, failure, playFrom, statusId, buffering,
    audio, audioRef, deckRef, timeline: timeline(timelineRef), heroTimeline: timeline(heroTimelineRef),
    playing, playbackActive, pending, atEnd, error, currentTime, playbackStatus, loop, setLoop, speed, changeSpeed,
  };
}

const Recording = createContext<ReturnType<typeof usePlayback> | null>(null);

export function useSampleRecording() {
  const recording = useContext(Recording);
  if (!recording) throw new Error('A recording control must be inside SamplePlayer');
  return recording;
}

// Both sections share one audio element, one pending request and the same seek gestures.
export function SamplePlayer({ locale = 'zh-CN', children }: { locale?: SiteLocale; children?: ReactNode }) {
  const recording = usePlayback(locale);
  return <Recording.Provider value={recording}>{children ?? <SampleConsole />}</Recording.Provider>;
}

export function SampleConsole() {
  const {
    locale, text, playLabel, playIcon, time, failure, playFrom, statusId, buffering,
    audio, audioRef, deckRef, timeline, playing, playbackActive, pending, atEnd, error,
    currentTime, playbackStatus, loop, setLoop, speed, changeSpeed,
  } = useSampleRecording();
  const activeCue = !error && demoCues.find(cue => {
    const { start, end } = cueRange(cue);
    // A media seek can round a fraction of a millisecond before a marker.
    const ms = Math.round(currentTime * 1000);
    return ms >= Math.round(start * 1000) && ms < Math.round(end * 1000);
  });

  return (
    <div id="sample-player" className="sample-player" data-playback={playbackActive ? 'playing' : buffering ? 'loading' : 'paused'}>
      <div className="sample-exhibit" aria-hidden="true">
        <div className="sample-deck" ref={deckRef}>
          <div className="sample-platter">
            <Image src="/art/vinyl-label.webp" alt="" fill sizes="(max-width: 760px) 60vw, 34vw" className="sample-record" />
          </div>
          <div className="sample-sleeve">
            <Image src="/art/daybreak-panorama.webp" alt="" fill unoptimized />
            <span>OpenMusic</span>
            <strong>{demo.titles['zh-CN']}</strong><i>{demo.titles.en}</i>
          </div>
        </div>
      </div>
      <div className="sample-content">
        <p className="sample-meta">{text.genre} · {text.arrangement} <bdi>{demo.arrangementModel}</bdi></p>
        <div className="sample-heading">
          <h3 className="sample-title">{text.title}</h3>
          <span lang={locale === 'en' ? 'zh-CN' : 'en'}>{locale === 'en' ? demo.titles['zh-CN'] : demo.titles.en}</span>
        </div>
        <dl className="sample-specs">
          <div><dt>BPM</dt><dd>{demo.tempo}</dd></div>
          <div><dt>{text.tracks}</dt><dd>{demo.tracks}</dd></div>
          <div><dt>{text.bars}</dt><dd>{demo.measures}</dd></div>
        </dl>
        <div className="sample-notes">
          <p className="sample-description" aria-hidden={!!activeCue}>{text.description}</p>
          {demoCues.map(cue => <p className="sample-description" key={cue.id} aria-hidden={activeCue !== cue}>{text.cues[cue.id][1]}</p>)}
        </div>
      </div>
      <div className="sample-console">
        <form className="sample-controls" action={demo.audioUrl} method="get" onSubmit={event => {
          if (!audioRef.current) return;
          event.preventDefault();
          void playFrom();
        }}>
          <input type="hidden" name="v" value={demo.audioSha256Prefix} />
          <Button
            type="submit"
            className="sample-play-button"
            variant="default"
            id="sample-play-control"
            data-sample-toggle=""
            data-sample-playing={playing || pending}
            aria-label={playLabel}
            aria-describedby={statusId}
            aria-busy={buffering}
          >
            {playIcon}
            <span className="sr-only">{pending ? text.cancelKey : playing ? text.pauseKey : atEnd && !error ? text.replayKey : text.playKey}</span>
          </Button>
          <div className="sample-monitor">
            {timeline}
            {time}
          </div>
          <div className="sample-options">
            <Button className="sample-loop" variant="ghost" aria-pressed={loop} aria-label={text.loopTrack} onClick={() => setLoop(!loop)}>
              <Repeat2 size={17} aria-hidden="true" />{text.loop}
            </Button>
            <label className="sample-rate">
              <span>{text.speed}</span>
              <select
                aria-label={text.playbackSpeed}
                value={speed}
                onChange={event => changeSpeed(Number(event.currentTarget.value))}
              >
                {playbackSpeeds.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
              </select>
              <ChevronDown size={12} aria-hidden="true" />
            </label>
            <p className="sample-playback-status" id={statusId} role="status" aria-live="polite" aria-atomic="true">
              <span className="sample-signal" data-playing={playbackActive} aria-hidden="true" />{playbackStatus}
            </p>
          </div>
        </form>
        {failure && <div role="alert">{failure}</div>}
        <noscript><style>{'.sample-console .sample-options, .sample-console .sample-monitor, .sample-player .sample-cues { display: none; } .sample-player .sample-native-audio { display: block; }'}</style></noscript>
        {audio}
        <noscript><a className="sample-audio-download" href={demo.audioUrl} download={`${text.title}.mp3`}>{text.downloadAudio}</a></noscript>
      </div>
      <section className="sample-cues" aria-labelledby="sample-cues-title">
        <h4 id="sample-cues-title" className="sample-cues-title">{text.guide}</h4>
        <ol>
          {demoCues.map(cue => {
            const { start } = cueRange(cue);
            const current = cue === activeCue;
            const [title, note] = text.cues[cue.id];
            const bars = locale === 'en' ? `Bars ${cue.firstBar}–${cue.lastBar}` : `第 ${cue.firstBar}–${cue.lastBar} 小节`;
            const Icon = current && playbackActive ? AudioLines : Play;
            return <li key={cue.id}>
              <Button variant="ghost" data-sample-cue={cue.id}
                aria-current={current ? 'true' : undefined}
                aria-describedby={`sample-cue-note-${cue.id}`}
                onClick={() => void playFrom(start)}>
                <span className="sr-only">{text.cueAction} </span>
                <span className="sample-cue-time">{formatDemoTime(start)}</span>
                <span className="sample-cue-copy">
                  <strong>{title}</strong>
                  <small id={`sample-cue-note-${cue.id}`} aria-hidden="true"><span className="sample-cue-bars">{bars}</span><span className="sr-only"> · {note}</span></small>
                </span>
                <Icon className="sample-cue-icon" size={16} aria-hidden="true" />
              </Button>
            </li>;
          })}
        </ol>
      </section>
    </div>
  );
}
