'use client';

import Image from 'next/image';
import { memo, useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { ChevronDown, LoaderCircle, Pause, Play, Repeat2, RotateCcw } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { demo } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';
import './sample-player-motion.css';

const copy = {
  'zh-CN': {
    title: demo.titleZh,
    genre: '摇滚器乐',
    tracks: '音轨',
    bars: '小节',
    description: '内置示范曲由拨片贝斯开场，两把电吉他、鼓组和风琴随后加入。',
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
    title: demo.title.split(' / ')[1] ?? demo.title,
    genre: 'Instrumental rock',
    tracks: 'Tracks',
    bars: 'Bars',
    description: 'The built-in demo opens with picked bass, then adds two guitars, drums, and organ.',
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

function formatTime(seconds: number) {
  const wholeSeconds = Math.floor(Math.max(0, seconds));
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}

function progressPercent(time: number, duration: number) {
  return `${Math.min(100, Math.max(0, time / duration * 100))}%`;
}

const seekSeconds: Record<string, number> = {
  ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -10, PageUp: 10,
};
const playbackSpeeds = [0.75, 1, 1.25, 1.5];

export function SamplePlayer({ locale = 'zh-CN' }: { locale?: SiteLocale }) {
  const text = copy[locale];
  const statusId = useId();
  const audioRef = useRef<HTMLAudioElement>(null);
  const deckRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const scrubPointer = useRef<number | null>(null);
  const requestRef = useRef(0);
  const pendingRef = useRef(false);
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
    return () => {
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

    // Native timeupdate drives the accessible control and timestamp. Between those
    // events only the visible, decorative playhead needs frame-rate updates.
    const paintProgress = () => {
      if (scrubPointer.current === null && Number.isFinite(audio.duration) && audio.duration > 0) {
        timeline.style.setProperty('--sample-progress', progressPercent(audio.currentTime, audio.duration));
      }
      frame = requestAnimationFrame(paintProgress);
    };

    const updateVisibility = () => {
      animatedElements.forEach(element => { element.dataset.pageVisible = String(!document.hidden); });
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      if (playbackActive && !document.hidden && !reduced?.matches && timeline.dataset.inView === 'true') {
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

  async function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;

    // WebKit can report ended before it marks the element paused or emits ended.
    if ((!audio.paused && !audio.ended) || pendingRef.current) {
      requestRef.current += 1;
      settlePlayback();
      audio.pause();
      return;
    }

    const request = ++requestRef.current;
    setError(null);
    pendingRef.current = true;
    setPending(true);
    if (audio.error) audio.load();
    if (audio.ended) audio.currentTime = 0;

    try {
      await audio.play();
      if (request !== requestRef.current) return;
      settlePlayback();
    } catch {
      if (request !== requestRef.current) return;
      settlePlayback();
      setError('playbackError');
    }
  }

  const updateDuration = useCallback((audio: HTMLAudioElement) => {
    const audioDuration = audio.duration;
    const valid = audioDuration > 0 && Number.isFinite(audioDuration);
    setCanSeek(valid);
    if (valid) {
      setDuration(audioDuration);
    }
  }, []);
  const registerAudio = useCallback((audio: HTMLAudioElement | null) => {
    audioRef.current = audio;
    // Preloaded audio can have metadata before React attaches event handlers.
    if (audio && audio.readyState >= HTMLMediaElement.HAVE_METADATA) updateDuration(audio);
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

  return (
    <div id="sample-player" className="sample-player" data-playback={playbackActive ? 'playing' : buffering ? 'loading' : 'paused'}>
      <div className="sample-exhibit" aria-hidden="true">
        <div
          className="sample-deck"
          ref={deckRef}
          data-cued={currentTime > 0 && !atEnd && !error}
          style={{ '--sample-tonearm-angle': `${31 + 19 * Math.min(1, currentTime / duration)}deg` } as CSSProperties}
        >
          <div className="sample-platter">
            <Image src="/art/vinyl-label.webp" alt="" fill sizes="(max-width: 760px) 66vw, 36vw" className="sample-record" />
            <div className="sample-disc-label">
              <Image src={demo.sleeveUrl} alt="" fill sizes="(max-width: 760px) 22vw, 12vw" />
            </div>
            <span className="sample-spindle" />
          </div>
          <span className="sample-arm-base" />
          <span className="sample-tonearm"><i className="sample-arm-tube" /><i className="sample-cartridge" /></span>
        </div>
      </div>
      <div className="sample-content">
        <p className="sample-meta">{text.genre}</p>
        <h3 className="sample-title">{text.title}</h3>
        <p className="sample-description">{text.description}</p>
        <dl className="sample-specs">
          <div><dt>BPM</dt><dd>{demo.tempo}</dd></div>
          <div><dt>{text.tracks}</dt><dd>{demo.tracks}</dd></div>
          <div><dt>{text.bars}</dt><dd>{demo.measures}</dd></div>
        </dl>
      </div>
      <div className="sample-console">
        <div className="sample-controls">
          <Button
            className="sample-play-button"
            variant="default"
            data-sample-toggle=""
            data-sample-playing={playing || pending}
            aria-label={pending ? text.cancel : playing ? text.pause : atEnd && !error ? text.replay : text.play}
            aria-describedby={statusId}
            aria-busy={buffering}
            onClick={() => void togglePlayback()}
          >
            <span className="sample-play-icon" data-loading={buffering}>
              {buffering ? <LoaderCircle size={22} aria-hidden="true" /> : playing ? <Pause size={21} fill="currentColor" aria-hidden="true" /> : atEnd && !error ? <RotateCcw size={21} aria-hidden="true" /> : <Play size={21} fill="currentColor" aria-hidden="true" />}
            </span>
            {pending ? text.cancelKey : playing ? text.pauseKey : atEnd && !error ? text.replayKey : text.playKey}
          </Button>
          <Button className="sample-loop" variant="ghost" aria-pressed={loop} aria-label={text.loopTrack} onClick={() => setLoop(!loop)}>
            <Repeat2 size={17} aria-hidden="true" />{text.loop}
          </Button>
          <label className="sample-rate">
            <span>{text.speed}</span>
            <select
              aria-label={text.playbackSpeed}
              value={speed}
              onChange={event => {
                const audio = audioRef.current;
                if (!audio) return;
                const rate = Number(event.currentTarget.value);
                audio.defaultPlaybackRate = rate;
                audio.playbackRate = rate;
                setSpeed(rate);
              }}
            >
              {playbackSpeeds.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
            </select>
            <ChevronDown size={12} aria-hidden="true" />
          </label>
        </div>
        <div className="sample-monitor">
          <div className="sample-transport-meta">
            <p className="sample-playback-status" id={statusId} role="status" aria-live="polite" aria-atomic="true">
              <span className="sample-signal" data-playing={playbackActive} aria-hidden="true" />{playbackStatus}
            </p>
            <span className="sample-time"><strong>{formatTime(position)}</strong> / {formatTime(duration)}</span>
          </div>
          <div
            ref={timelineRef}
            className="sample-timeline"
            style={{ '--sample-progress': progressPercent(position, duration) } as CSSProperties}
            onPointerMove={event => {
              if (event.pointerType !== 'mouse' || !canSeek) return;
              const timeline = event.currentTarget;
              const bounds = timeline.getBoundingClientRect();
              if (!bounds.width) return;
              const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
              timeline.style.setProperty('--sample-hover', `${fraction * 100}%`);
              timeline.dataset.previewTime = formatTime(fraction * duration);
            }}
            onPointerLeave={event => { delete event.currentTarget.dataset.previewTime; }}
          >
            <Waveform />
            <input
              className="sample-progress"
              aria-label={text.progress}
              aria-valuetext={text.elapsed(formatTime(position), formatTime(duration))}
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
        </div>
        {error && <div className="sample-error">
          <p role="alert">{text[error]} {text.retry}</p>
          <a className="sample-audio-download" href={demo.audioUrl} download>{text.downloadAudio}</a>
        </div>}
        <noscript><style>{'.sample-console .sample-controls, .sample-console .sample-monitor { display: none; } .sample-player .sample-native-audio { display: block; }'}</style></noscript>
        <audio
          className="sample-native-audio"
          controls
          ref={registerAudio}
          src={demo.audioUrl}
          preload="metadata"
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
            settlePlayback();
            scrubPointer.current = null;
            setScrubTime(null);
            setPlaying(false);
            setPlaybackActive(false);
            setCanSeek(false);
            setError('loadError');
          }}
        />
        <noscript><a className="sample-audio-download" href={demo.audioUrl} download>{text.downloadAudio}</a></noscript>
      </div>
    </div>
  );
}
