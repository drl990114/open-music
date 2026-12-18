// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkPartAudition } from '../apps/website/src/components/work-part-audition';
import { SynchronizedLoop } from '../apps/website/src/lib/synchronized-loop';
import type { SiteLocale } from '../apps/website/src/lib/locale';

const workPartBuffers = Array.from({ length: 3 }, () => ({ length: 176400, duration: 4 } as AudioBuffer));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(['en', 'zh-CN'] as SiteLocale[])('provides all three direct audio links in the initial %s markup', locale => {
  const template = document.createElement('template');
  template.innerHTML = renderToStaticMarkup(<WorkPartAudition slug="watertower-last-train" locale={locale} />);
  const group = template.content.querySelector('[role="group"]')!;
  const caption = template.content.getElementById(group.getAttribute('aria-labelledby')!);
  expect(caption?.textContent).toContain(locale === 'en' ? 'Hear the parts' : '分轨试听');
  expect(group.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
  expect(template.content.querySelector('audio, source, [autoplay]')).toBeNull();
  expect(template.content.querySelector('input:checked')?.nextElementSibling?.textContent).toBe(locale === 'en' ? 'Band' : '乐队');
  expect(group.querySelector('button')?.textContent).toBe(locale === 'en' ? 'Loop these two bars' : '循环这两小节');
  const noScript = template.content.querySelector('noscript')!.innerHTML;
  expect(noScript).toContain(locale === 'en' ? 'Open a two-bar recording' : '打开两小节录音');
  for (const part of ['band', 'bass', 'melody']) expect(noScript).toContain(`/works/watertower-last-train-score-${part}.flac`);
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
    const control = sheet.querySelector('button')!;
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
    const button = sheet.querySelector('button')!;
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
