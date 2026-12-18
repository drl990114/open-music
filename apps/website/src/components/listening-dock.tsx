'use client';

import Image from 'next/image';
import { ArrowUpRight, Pause, Play, X } from 'lucide-react';
import { useEffect, useImperativeHandle, useRef, useState, type RefObject } from 'react';
import { usePathname } from 'next/navigation';
import { demo, formatDemoTime } from '../lib/demo';
import { playback } from '../lib/media-coordinator';
import type { SiteLocale } from '../lib/locale';
import styles from './listening-dock.module.css';

interface Recording {
  audio: HTMLAudioElement;
  control: HTMLElement;
  title: string;
  artwork: string;
}

const words = {
  'zh-CN': { label: '试听控制', back: '返回播放器', pause: '暂停', resume: '继续播放', close: '关闭并停止试听' },
  en: { label: 'Listening controls', back: 'Return to player', pause: 'Pause', resume: 'Resume playback', close: 'Close and stop playback' },
};

type RestoreFocus = (destination: 'previous' | HTMLElement) => void;

function DockControls({ track, locale, onToggle, onClose, focusRef }: {
  track: Recording; locale: SiteLocale; onToggle: () => void; onClose: () => void;
  focusRef: RefObject<RestoreFocus | null>;
}) {
  const [position, setPosition] = useState(track.audio.currentTime);
  const [paused, setPaused] = useState(track.audio.paused);
  const text = words[locale];
  const shell = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  useImperativeHandle(focusRef, () => destination => {
    if (!shell.current?.contains(document.activeElement)) return;
    const previous = previousFocus.current;
    if (destination === 'previous' && previous?.isConnected && previous !== document.body) {
      previous.focus({ preventScroll: true });
      if (document.activeElement === previous) return;
    }
    const control = destination === 'previous' ? track.control : destination;
    if (control.isConnected) control.focus({ preventScroll: destination !== 'previous' });
  }, [track.control]);
  useEffect(() => {
    const { audio } = track;
    function update() {
      setPosition(audio.currentTime);
      setPaused(audio.paused);
    }
    audio.addEventListener('timeupdate', update);
    audio.addEventListener('play', update);
    audio.addEventListener('pause', update);
    return () => {
      audio.removeEventListener('timeupdate', update);
      audio.removeEventListener('play', update);
      audio.removeEventListener('pause', update);
    };
  }, [track]);

  function returnToPlayer() {
    track.control.scrollIntoView({ behavior: 'instant', block: 'center' });
    track.control.focus({ preventScroll: true });
  }
  function close(restoreFocus: boolean) {
    if (restoreFocus) focusRef.current?.('previous');
    onClose();
  }
  return (
    <aside ref={shell} className={styles.dock} aria-label={text.label} data-listening-dock=""
      onFocusCapture={event => {
        const from = event.relatedTarget;
        if (!(from instanceof HTMLElement)) previousFocus.current = null;
        else if (!event.currentTarget.contains(from)) previousFocus.current = from;
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close(true);
        }
      }}>
      <span className={track.artwork === demo.sleeveUrl ? 'daybreak-print' : undefined}>
        <Image src={track.artwork} width={42} height={42} alt="" sizes="42px" />
      </span>
      <div className={styles.track}>
        <button type="button" aria-label={`${track.title} · ${text.back}`} onClick={returnToPlayer}>
          <strong>{track.title} <ArrowUpRight size={13} aria-hidden="true" /></strong>
        </button>
        <small><time>{formatDemoTime(position)}</time> / <time>{formatDemoTime(track.audio.duration || 0)}</time></small>
      </div>
      <button type="button" className={styles.toggle} onClick={onToggle} aria-label={`${paused ? text.resume : text.pause} · ${track.title}`}>
        {paused ? <Play size={17} fill="currentColor" /> : <Pause size={17} fill="currentColor" />}
      </button>
      <button type="button" className={styles.close} onClick={event => close(event.detail === 0)} aria-label={text.close}><X size={17} /></button>
    </aside>
  );
}

export function ListeningDock({ locale }: { locale: SiteLocale }) {
  const path = usePathname();
  const [dock, setDock] = useState<Recording | null>(null);
  const pausedInDock = useRef<HTMLAudioElement | null>(null);
  const focusRef = useRef<RestoreFocus | null>(null);
  const dismiss = useRef<(track: Recording, restore?: boolean) => void>(() => {});

  useEffect(() => {
    let active: Recording | null = null;
    let observer: IntersectionObserver | undefined;
    let stopWatching = () => {};
    const clear = () => {
      observer?.disconnect();
      stopWatching();
      active = null;
      pausedInDock.current = null;
      setDock(null);
    };
    function switchRecording() {
      if (active) focusRef.current?.('previous');
      clear();
    }
    dismiss.current = (track, restore) => {
      if (active !== track) return;
      if (restore) focusRef.current?.('previous');
      clear();
    };

    function follow(target: HTMLMediaElement | null) {
      if (!target) { switchRecording(); return; }
      if (active?.audio === target) {
        pausedInDock.current = null;
        return;
      }
      switchRecording();
      if (!(target instanceof HTMLAudioElement) || !target.dataset.recordingTitle || !target.dataset.recordingArtwork) return;
      const control = document.getElementById(target.dataset.recordingControl ?? '');
      if (!control || typeof IntersectionObserver === 'undefined') return;
      const track: Recording = {
        audio: target, control,
        title: target.dataset.recordingTitle, artwork: target.dataset.recordingArtwork,
      };
      active = track;
      const finish = () => {
        focusRef.current?.('previous');
        clear();
      };
      const release = () => { if (target.paused && pausedInDock.current !== target) finish(); };
      target.addEventListener('pause', release);
      target.addEventListener('ended', finish);
      target.addEventListener('error', finish);
      target.addEventListener('emptied', finish);
      stopWatching = () => {
        target.removeEventListener('pause', release);
        target.removeEventListener('ended', finish);
        target.removeEventListener('error', finish);
        target.removeEventListener('emptied', finish);
      };
      const header = document.querySelector<HTMLElement>('.site-header');
      const top = header && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;
      const inView = new Set<HTMLElement>();
      observer = new IntersectionObserver(entries => {
        if (active !== track) return;
        if (!target.isConnected) { finish(); return; }
        for (const entry of entries) {
          if (!(entry.target instanceof HTMLElement)) continue;
          if (entry.isIntersecting) inView.add(entry.target);
          else inView.delete(entry.target);
        }
        const visible = inView.values().next().value;
        if (visible) focusRef.current?.(visible);
        if (visible && target.paused) clear();
        else setDock(visible ? null : track);
      }, { rootMargin: `-${top}px 0px 0px` });
      observer.observe(control);
      for (const other of document.querySelectorAll<HTMLElement>('[data-recording-for]')) {
        if (other.dataset.recordingFor === control.id) observer.observe(other);
      }
    }
    const disconnect = playback.subscribe(follow);
    return () => {
      disconnect();
      clear();
    };
  }, [path]);

  if (!dock) return null;
  function toggle(track: Recording) {
    if (track.audio.paused) {
      pausedInDock.current = null;
      void track.audio.play().catch(() => dismiss.current(track, true));
    } else {
      pausedInDock.current = track.audio;
      track.audio.pause();
    }
  }
  return <DockControls key={dock.audio.src} track={dock} locale={locale} focusRef={focusRef} onToggle={() => toggle(dock)} onClose={() => {
    dismiss.current(dock);
    dock.audio.pause();
  }} />;
}
