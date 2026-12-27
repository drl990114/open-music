// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkPartAudition } from '../apps/website/src/components/work-part-audition';
import { SynchronizedLoop } from '../apps/website/src/lib/synchronized-loop';
import type { SiteLocale } from '../apps/website/src/lib/locale';

const workPartBuffers = Array.from({ length: 3 }, () => ({ length: 176400, duration: 4 } as AudioBuffer));

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(['en', 'zh-CN'] as SiteLocale[])('provides all three direct audio links in the initial %s markup', locale => {
  const template = document.createElement('template');
  template.innerHTML = renderToStaticMarkup(<WorkPartAudition slug="watertower-last-train" locale={locale} />);
  const group = template.content.querySelector('[role="group"]')!;
  const caption = template.content.getElementById(group.getAttribute('aria-labelledby')!);
  expect(caption?.textContent).toContain(locale === 'en' ? 'Hear the parts' : '分轨试听');
  expect(group.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
  expect(template.content.querySelector('audio, source, [autoplay]')).toBeNull();
  expect(template.content.querySelector('button[data-loop-bar]')).toBeNull();
  expect(group.textContent).toContain(locale === 'en' ? 'Bars 25–26' : '第 25–26 小节');
  expect(template.content.querySelector('input:checked')?.nextElementSibling?.textContent).toBe(locale === 'en' ? 'Band' : '乐队');
  expect(group.querySelector<HTMLButtonElement>('button[data-playback]')?.textContent).toBe(locale === 'en' ? 'Loop these two bars' : '循环这两小节');
  const noScript = template.content.querySelector('noscript')!.innerHTML;
  expect(noScript).toContain(locale === 'en' ? 'Open a two-bar recording' : '打开两小节录音');
  for (const part of ['band', 'bass', 'melody']) expect(noScript).toContain(`/works/watertower-last-train-score-${part}.flac`);
});

it.each(['en', 'zh-CN'] as const)('focuses a 7/8 bar in %s without autoplay or a second load', async locale => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  let clock = 0;
  const start = vi.fn();
  const fetchAudio = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }));
  const decode = vi.fn().mockResolvedValue(workPartBuffers[0]);
  const close = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('fetch', fetchAudio);
  vi.stubGlobal('AudioContext', class {
    get currentTime() { return clock; }
    resume = vi.fn().mockResolvedValue(undefined);
    close = close;
    decodeAudioData = decode;
    createGain() {
      return { gain: { setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
    }
    createBufferSource() { return { start, stop: vi.fn(), connect: (node: GainNode) => node, disconnect: vi.fn() }; }
  });
  const sheet = document.createElement('section');
  document.body.append(sheet);
  const root = createRoot(sheet);
  try {
    await act(() => root.render(<WorkPartAudition slug="watertower-last-train" locale={locale} />));
    const play = sheet.querySelector<HTMLButtonElement>('[data-playback]')!;
    const bars = sheet.querySelectorAll<HTMLButtonElement>('[data-loop-bar]');
    expect(bars).toHaveLength(2);
    const [first, second] = bars;
    expect(first!.getAttribute('aria-label')).toEqual(locale === 'en' ? 'Loop bar 25 only' : '仅循环第 25 小节');
    const current = () => sheet.querySelector('[data-playing-bar]')?.textContent;
    await act(async () => second!.click());
    expect(second!.getAttribute('aria-pressed')).toBe('true');
    expect(play.textContent).toContain('26');
    expect(play.getAttribute('aria-keyshortcuts')).toBe('L');
    expect(document.activeElement).toBe(second);
    for (const option of [{ keyCode: 229 }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }, { repeat: true }]) {
      await act(async () => second!.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, ...option })));
    }
    expect(fetchAudio).not.toHaveBeenCalled();
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true })));
    expect(document.activeElement).toBe(second);
    expect(current()).toBe('26');
    expect(start).toHaveBeenCalledTimes(3);
    expect(start).toHaveBeenLastCalledWith(.015, 2);
    clock = 3.95;
    await act(async () => vi.advanceTimersByTime(450));
    expect(current()).toBe('26');
    expect(sheet.querySelector<HTMLElement>('[data-pulse]')?.dataset.pulse).toBe('7');
    await act(async () => sheet.querySelectorAll('input')[1]!.click());
    expect(start).toHaveBeenCalledTimes(3);
    second!.focus();
    const key = (name: string) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    });
    await key('ArrowLeft');
    expect(document.activeElement).toBe(first);
    expect(current()).toBe('25');
    expect(start).toHaveBeenCalledTimes(6);
    for (const init of [{ keyCode: 229 }, { ctrlKey: true }, { isComposing: true }]) {
      await act(async () => first!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...init })));
      expect(first!.getAttribute('aria-pressed')).toBe('true');
    }
    play.focus();
    await key('Escape');
    expect(document.activeElement).toBe(play);
    expect(first!.getAttribute('aria-pressed')).toBe('false');
    expect(start).toHaveBeenCalledTimes(9);
    const radio = sheet.querySelectorAll('input')[1]!;
    radio.focus();
    await key('l');
    expect(document.activeElement).toBe(radio);
    expect(play.dataset.playback).toBe('idle');
    await act(async () => first!.click());
    await act(async () => first!.click());
    expect(first!.getAttribute('aria-pressed')).toBe('false');
    expect(current()).toBeUndefined();
    expect(start).toHaveBeenCalledTimes(9);
    expect(decode).toHaveBeenCalledTimes(3);
    expect(fetchAudio).toHaveBeenCalledTimes(3);
    // Flush jsdom's selectionchange events from keyboard focus, not a beat.
    await act(async () => { vi.advanceTimersByTime(0); });
    expect(vi.getTimerCount()).toBe(0);
  } finally { await act(() => root.unmount()); sheet.remove(); }
  expect(close).toHaveBeenCalledOnce();
});

it('uses the last range chosen during loading and can retry a failed switch without losing the chosen part', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let resolve!: () => void;
  const wait = new Promise<void>(done => { resolve = done; });
  const close = vi.fn().mockResolvedValue(undefined);
  const gain = vi.fn();
  const start = vi.fn();
  const stop = vi.fn();
  let failAt = 5;
  vi.stubGlobal('fetch', vi.fn(async () => {
    await wait;
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) };
  }));
  vi.stubGlobal('AudioContext', class {
    currentTime = 0;
    resume = vi.fn().mockResolvedValue(undefined);
    close = close;
    decodeAudioData = vi.fn().mockResolvedValue(workPartBuffers[0]);
    createGain() {
      return { gain: { setTargetAtTime: gain, cancelScheduledValues: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
    }
    createBufferSource() {
      return {
        start(when: number, offset: number) {
          if (--failAt === 0) throw new Error('Source unavailable');
          start(when, offset);
        },
        stop, connect: (node: GainNode) => node, disconnect: vi.fn(),
      };
    }
  });
  const sheet = document.createElement('section');
  document.body.append(sheet);
  const root = createRoot(sheet);
  try {
    await act(() => root.render(<WorkPartAudition slug="watertower-last-train" locale="en" />));
    const play = sheet.querySelector<HTMLButtonElement>('[data-playback]')!;
    const [first, second] = sheet.querySelectorAll<HTMLButtonElement>('[data-loop-bar]');
    await act(async () => play.click());
    expect(play.dataset.playback).toBe('loading');
    await act(async () => first!.click());
    await act(async () => sheet.querySelectorAll('input')[2]!.click());
    await act(async () => second!.click());
    expect(start).not.toHaveBeenCalled();
    await act(async () => resolve());
    expect(play.dataset.playback).toBe('playing');
    expect(start.mock.calls.map(([, offset]) => offset)).toEqual([2, 2, 2]);
    expect(gain.mock.calls.slice(-3).map(([value]) => value)).toEqual([0, 0, 1]);
    await act(async () => first!.click());
    expect(play.dataset.playback).toBe('failed');
    expect(stop).toHaveBeenCalledTimes(4);
    expect(close).toHaveBeenCalledOnce();
    expect(sheet.querySelectorAll('[role="status"] a')).toHaveLength(3);
    expect(sheet.querySelector('[data-pulse]')).toBeNull();
    await act(async () => play.click());
    expect(play.dataset.playback).toBe('playing');
    expect(start.mock.calls.slice(-3).map(([, offset]) => offset)).toEqual([0, 0, 0]);
    expect(gain.mock.calls.slice(-3).map(([value]) => value)).toEqual([0, 0, 1]);
    expect(sheet.querySelector('[data-playing-bar]')?.textContent).toBe('25');
    expect(sheet.querySelector('[role="status"]')).toBeNull();
  } finally { await act(() => root.unmount()); sheet.remove(); }
  expect(close).toHaveBeenCalledTimes(2);
});

it('follows the 3 + 2 + 2 grouping across bars and parts, including after a failed load', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  let clock = 0;
  const start = vi.fn();
  const stop = vi.fn();
  const close = vi.fn().mockResolvedValue(undefined);
  const gain = vi.fn();
  const decode = vi.fn().mockResolvedValueOnce({ length: 176399, duration: 4 }).mockResolvedValue(workPartBuffers[0]);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
  vi.stubGlobal('AudioContext', class {
    get currentTime() { return clock; }
    resume = vi.fn().mockResolvedValue(undefined);
    close = close;
    decodeAudioData = decode;
    createGain() {
      return { gain: { setTargetAtTime: gain, cancelScheduledValues: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
    }
    createBufferSource() { return { start, stop, connect: (node: GainNode) => node, disconnect: vi.fn() }; }
  });
  const sheet = document.createElement('section');
  document.body.append(sheet);
  const root = createRoot(sheet);
  try {
    await act(() => root.render(<WorkPartAudition slug="watertower-last-train" locale="zh-CN" />));
    const button = sheet.querySelector<HTMLButtonElement>('button[data-playback]')!;
    const pulse = () => sheet.querySelector<HTMLElement>('[data-pulse]');
    const bar = () => sheet.querySelector('[data-playing-bar]')?.textContent;
    expect(pulse()).toBeNull();
    await act(async () => button.click());
    expect(button.dataset.playback).toBe('failed');
    expect(sheet.querySelectorAll('[role="status"] a')).toHaveLength(3);
    expect(start).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    await act(async () => button.click());
    expect(start).toHaveBeenCalledTimes(3);
    expect(bar()).toBe('25');
    expect(pulse()?.dataset.pulse).toBe('1');
    const groups = pulse()!.parentElement!.parentElement!;
    expect([...groups.children].map(group => group.childElementCount)).toEqual([3, 2, 2]);
    clock = 1.9;
    await act(async () => { vi.advanceTimersByTime(320); });
    expect(pulse()?.dataset.pulse).toBe('7');
    await act(async () => sheet.querySelectorAll('input')[1]!.click());
    expect(gain.mock.calls.slice(-3).map(([value]) => value)).toEqual([0, 1, 0]);
    expect(pulse()?.dataset.pulse).toBe('7');
    expect(start).toHaveBeenCalledTimes(3);
    clock = 2.1;
    await act(async () => { vi.advanceTimersByTime(140); });
    expect(bar()).toBe('26');
    expect(pulse()?.dataset.pulse).toBe('1');
    await act(async () => button.click());
    expect(stop).toHaveBeenCalledTimes(3);
    expect(bar()).toBeUndefined();
    expect(pulse()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => button.click());
    expect(bar()).toBe('26');
    expect(decode).toHaveBeenCalledTimes(6);
    // Resuming schedules 15 ms into the future with the previous offset.
    const [when, offset] = start.mock.calls.at(-1)!;
    clock = when + 4 - offset - .0001;
    await act(async () => { vi.advanceTimersByTime(310); });
    expect(pulse()?.dataset.pulse).toBe('7');
    clock = when + 4 - offset;
    await act(async () => { vi.advanceTimersByTime(16); });
    expect(bar()).toBe('25');
    expect(pulse()?.dataset.pulse).toBe('1');
    await act(async () => button.click());
    await act(async () => button.click());
    expect(start.mock.calls.at(-1)![1]).toBe(0);
  } finally {
    await act(() => root.unmount());
    sheet.remove();
  }
  expect(close).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it('cancels a pending load on collapse and ignores that attempt after reopening', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('AudioContext', class {});
  const start = vi.spyOn(SynchronizedLoop.prototype, 'start').mockImplementation(() => {});
  const dispose = vi.spyOn(SynchronizedLoop.prototype, 'dispose').mockImplementation(() => {});
  vi.spyOn(SynchronizedLoop.prototype, 'select').mockImplementation(() => {});
  let finish: (value: AudioBuffer[]) => void = () => {};
  const prepare = vi.spyOn(SynchronizedLoop.prototype, 'prepare').mockImplementationOnce(() =>
    new Promise<AudioBuffer[]>(resolve => { finish = resolve; })).mockResolvedValue(workPartBuffers);
  const sheet = document.createElement('details');
  sheet.open = true;
  document.body.append(sheet);
  const root = createRoot(sheet);
  try {
    await act(async () => root.render(<WorkPartAudition slug="watertower-last-train" locale="en" />));
    const control = sheet.querySelector<HTMLButtonElement>('button[data-playback]')!;
    expect(prepare).not.toHaveBeenCalled();
    await act(async () => control.click());
    expect(control.dataset.playback).toBe('loading');
    await act(async () => { sheet.open = false; sheet.dispatchEvent(new Event('toggle')); });
    expect(dispose).toHaveBeenCalled();
    await act(async () => { finish([]); });
    expect(start).not.toHaveBeenCalled();
    expect(control.dataset.playback).toBe('idle');
    await act(async () => { sheet.open = true; control.click(); });
    expect(start).toHaveBeenCalledOnce();
    expect(control.dataset.playback).toBe('playing');
    const other = document.createElement('audio');
    Object.defineProperty(other, 'paused', { value: false });
    sheet.append(other);
    vi.spyOn(SynchronizedLoop.prototype, 'pause').mockImplementation(() => {});
    await act(async () => other.dispatchEvent(new Event('play')));
    expect(control.dataset.playback).toBe('idle');
  } finally {
    await act(async () => root.unmount());
    sheet.remove();
  }
});

it.each(['details', 'section'] as const)('pauses when the listener leaves the %s containing the score', async tag => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('AudioContext', class {});
  let visible: (value: boolean) => void = () => {};
  const observe = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    observe = observe;
    disconnect() {}
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      visible = value => callback([{ isIntersecting: value }]);
    }
  });
  vi.spyOn(SynchronizedLoop.prototype, 'prepare').mockResolvedValue(workPartBuffers);
  vi.spyOn(SynchronizedLoop.prototype, 'start').mockImplementation(() => {});
  vi.spyOn(SynchronizedLoop.prototype, 'dispose').mockImplementation(() => {});
  const pause = vi.spyOn(SynchronizedLoop.prototype, 'pause').mockImplementation(() => {});
  const sheet = document.createElement(tag);
  if (sheet instanceof HTMLDetailsElement) sheet.open = true;
  document.body.append(sheet);
  const root = createRoot(sheet);
  try {
    await act(() => root.render(<WorkPartAudition slug="watertower-last-train" locale="en" />));
    const button = sheet.querySelector<HTMLButtonElement>('button[data-playback]')!;
    expect(observe).toHaveBeenCalledWith(tag === 'details' ? sheet : sheet.querySelector('[data-work-audition]'));
    await act(async () => button.click());
    await act(() => visible(true));
    expect(button.dataset.playback).toBe('playing');
    await act(() => visible(false));
    expect(pause).toHaveBeenCalledOnce();
    expect(button.dataset.playback).toBe('idle');
    await act(() => visible(true));
    expect(button.dataset.playback).toBe('idle');
  } finally {
    await act(() => root.unmount());
    sheet.remove();
  }
});
