'use client';

import Image from 'next/image';
import { memo, useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { LoaderCircle, Pause, Play } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { demo } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';
import './sample-player-motion.css';

const copy = {
  'zh-CN': {
    title: demo.titleZh,
    genre: '摇滚器乐',
    tracks: (count: number) => `${count} 条音轨`,
    description: '拨片贝斯开场，两把电吉他、鼓组和风琴随后加入。试听使用桌面端的内置曲谱和默认实录音源。',
    play: '播放示范曲',
    pause: '暂停示范曲',
    progress: '试听进度',
    elapsed: (current: string, total: string) => `${current}，共 ${total}`,
    unavailable: '试听暂时不可用',
    loading: '正在加载音频…',
    playing: '正在播放',
    ended: '播放结束',
    paused: '已暂停',
    ready: '可以试听全曲',
    playbackError: '无法播放试听音频。',
    loadError: '无法加载试听音频。',
    retry: '点播放按钮重试。',
  },
  en: {
    title: demo.title.split(' / ')[1] ?? demo.title,
    genre: 'Instrumental rock',
    tracks: (count: number) => count === 1 ? '1 track' : `${count} tracks`,
    description: 'Picked bass opens the track before two electric guitars, drums, and organ join in. The preview uses the desktop app’s built-in score and default soundfont with recorded instrument samples.',
    play: 'Play demo',
    pause: 'Pause demo',
    progress: 'Playback position',
    elapsed: (current: string, total: string) => `${current} of ${total}`,
    unavailable: 'Demo unavailable',
    loading: 'Loading audio…',
    playing: 'Playing',
    ended: 'Playback finished',
    paused: 'Paused',
    ready: 'Play the full track',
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

export function SamplePlayer({ locale = 'zh-CN' }: { locale?: SiteLocale }) {
  const text = copy[locale];
  const statusId = useId();
  const audioRef = useRef<HTMLAudioElement>(null);
  const equalizerRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);
  const pendingRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [playbackActive, setPlaybackActive] = useState(false);
  const [pending, setPending] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(demo.duration);
  const [canSeek, setCanSeek] = useState(false);
  const [error, setError] = useState<'playbackError' | 'loadError' | null>(null);
  const buffering = pending || (playing && !playbackActive);
  const progress = Math.min(100, Math.max(0, currentTime / duration * 100));
  const playbackStatus = error ? text.unavailable
    : buffering ? text.loading
      : playbackActive ? text.playing
        : currentTime >= duration ? text.ended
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
    const equalizer = equalizerRef.current;
    if (!equalizer) return;

    const updateVisibility = () => {
      equalizer.dataset.pageVisible = String(!document.hidden);
    };

    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      if (entry) equalizer.dataset.inView = String(entry.isIntersecting);
    });
    if (observer) observer.observe(equalizer);
    else equalizer.dataset.inView = 'true';

    return () => {
      document.removeEventListener('visibilitychange', updateVisibility);
      observer?.disconnect();
    };
  }, []);

  function settlePlayback() {
    pendingRef.current = false;
    setPending(false);
  }

  async function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;

    if (!audio.paused || pendingRef.current) {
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
    if (audioDuration && audioDuration > 0 && Number.isFinite(audioDuration)) {
      setDuration(audioDuration);
      setCanSeek(true);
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

  return (
    <div id="sample-player" className="sample-player" data-playback={playbackActive ? 'playing' : buffering ? 'loading' : 'paused'}>
      <div className="sample-art" aria-hidden="true">
        <div className="sample-vinyl" />
        <div className="sample-sleeve">
          <Image src={demo.coverUrl} alt="" fill unoptimized />
        </div>
        <div className="sample-equalizer" ref={equalizerRef} data-playing={playbackActive}>
          <i /><i /><i /><i />
        </div>
      </div>
      <div className="sample-content">
        <p className="sample-meta">{text.genre} <span aria-hidden="true">·</span> {text.tracks(demo.tracks)} <span aria-hidden="true">·</span> {demo.tempo} BPM</p>
        <h3 className="sample-title">{text.title}</h3>
        <p className="sample-description">{text.description}</p>
        <div className="sample-controls">
          <Button
            className="sample-play-button"
            variant="default"
            data-sample-toggle=""
            data-sample-playing={playing || pending}
            aria-label={playing || pending ? text.pause : text.play}
            aria-describedby={statusId}
            aria-busy={buffering}
            onClick={() => void togglePlayback()}
          >
            <span className="sample-play-icon" data-loading={buffering}>
              {buffering ? <LoaderCircle size={22} aria-hidden="true" /> : playing ? <Pause size={21} fill="currentColor" aria-hidden="true" /> : <Play size={21} fill="currentColor" aria-hidden="true" />}
            </span>
          </Button>
          <div className="sample-timeline" style={{ '--sample-progress': `${progress}%` } as CSSProperties}>
            <Waveform />
            <input
              className="sample-progress"
              aria-label={text.progress}
              aria-valuetext={text.elapsed(formatTime(currentTime), formatTime(duration))}
              type="range"
              min={0}
              max={duration}
              step={0.1}
              value={Math.min(currentTime, duration)}
              disabled={!canSeek}
              onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
                event.preventDefault();
                const direction = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : -1;
                seek((audioRef.current?.currentTime ?? currentTime) + direction * 5);
              }}
              onChange={event => seek(Number(event.currentTarget.value))}
            />
          </div>
          <span className="sample-time">{formatTime(currentTime)} / {formatTime(duration)}</span>
        </div>
        <p className="sample-playback-status" id={statusId} role="status" aria-live="polite" aria-atomic="true"><span aria-hidden="true" />{playbackStatus}</p>
        {error ? <p className="sample-error" role="alert">{text[error]} {text.retry}</p> : null}
        <audio
          ref={registerAudio}
          src={demo.audioUrl}
          preload="metadata"
          onLoadedMetadata={event => updateDuration(event.currentTarget)}
          onDurationChange={event => updateDuration(event.currentTarget)}
          onEmptied={() => setCanSeek(false)}
          onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime ?? 0)}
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
            setPlaying(false);
            setPlaybackActive(false);
            setCanSeek(false);
            setError('loadError');
          }}
        />
      </div>
    </div>
  );
}
