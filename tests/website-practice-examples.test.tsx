// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { PracticeExamples } from '../apps/website/src/components/practice-examples';
import { SynchronizedLoop } from '../apps/website/src/lib/synchronized-loop';
import type { SiteLocale } from '../apps/website/src/lib/locale';

async function renderStudies(locale: SiteLocale) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    element.remove();
    vi.unstubAllGlobals();
  });
  await act(async () => root.render(<PracticeExamples locale={locale} />));
  return [...element.querySelectorAll<HTMLDetailsElement>('details[name]')];
}

it.each(['zh-CN', 'en'] as const)('shows one initial study and copies the selected exercise in %s', async locale => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const studies = await renderStudies(locale);
  expect(studies.map(study => study.open)).toEqual([true, false, false]);
  expect(new Set(studies.map(study => study.getAttribute('name')))).toEqual(new Set(['openmusic-practice-study']));
  for (const [i, study] of studies.entries()) {
    const instrument = ['guitar', 'bass', 'piano'][i];
    const importedTitle = ['Turn', 'Reprise', 'Moment'][i]!;
    expect(study.textContent?.split(importedTitle)).toHaveLength(2);
    if (locale === 'zh-CN') {
      expect(study.querySelector('h4 + p [lang="en"]')?.textContent).toBe(importedTitle);
      expect(study.querySelector('h4 + p')?.textContent).toContain('作品库曲名');
    } else {
      expect(study.querySelector('h4')?.textContent).toBe(importedTitle);
    }
    expect(study.querySelector('audio')?.controls).toBe(true);
    expect(study.querySelector('audio')?.preload).toBe('none');
    expect(study.querySelector('audio')?.getAttribute('src')).toBe(`/practice/${instrument}.mp3`);
    expect(study.querySelector('a[download]')?.getAttribute('href')).toBe(`/practice/${instrument}.gp`);
    const displayTitle = locale === 'en' ? importedTitle : ['折返', '回环', '片刻'][i];
    expect(study.querySelector('a[download]')?.getAttribute('download')).toBe(`${displayTitle}.gp`);
    expect(study.querySelector('details')?.open).toBe(false);
  }
  const bass = studies[1]!;
  bass.querySelector('summary')!.click();
  expect(bass.open).toBe(true);
  expect(bass.querySelector('summary')?.textContent).toContain('80 BPM');
  bass.querySelector<HTMLElement>('details:not([name]) > summary')!.click();
  const prompt = bass.querySelector('[id^="practice-prompt"]')!.textContent;
  await act(async () => bass.querySelector<HTMLButtonElement>('.practice-copy button')!.click());
  expect(writeText).toHaveBeenCalledWith(prompt);
  expect(bass.querySelector('[role="status"]')?.textContent).toBe(locale === 'en' ? 'Copied' : '已复制');
});

it('selects the exact displayed prompt if clipboard access fails', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) } });
  const [guitar] = await renderStudies('en');
  await act(async () => guitar!.querySelector<HTMLButtonElement>('.practice-copy button')!.click());
  expect(window.getSelection()?.toString()).toBe(guitar!.querySelector('[id^="practice-prompt"]')?.textContent);
  expect(guitar!.querySelector('[role="status"]')?.textContent).toContain('Copy command');
});

it('keeps the exercise playing while opening the AI prompt and pauses it when closing the study', async () => {
  const [study] = await renderStudies('en');
  const audio = study!.querySelector('audio')!;
  const pause = vi.spyOn(audio, 'pause').mockImplementation(() => {});
  Object.defineProperty(audio, 'paused', { configurable: true, value: false });
  const variation = study!.querySelector('details')!;
  await act(async () => {
    variation.open = true;
    variation.dispatchEvent(new Event('toggle'));
  });
  expect(pause).not.toHaveBeenCalled();
  await act(async () => {
    study!.open = false;
    study!.dispatchEvent(new Event('toggle'));
  });
  expect(pause).toHaveBeenCalled();
});

it('plays the decoded study, releases it on stop and keeps the direct MP3 fallback', async () => {
  vi.stubGlobal('AudioContext', class {});
  const buffers = [{ length: 1176000, duration: 80 / 3 } as AudioBuffer];
  const prepare = vi.spyOn(SynchronizedLoop.prototype, 'prepare').mockResolvedValue(buffers);
  const start = vi.spyOn(SynchronizedLoop.prototype, 'start').mockImplementation(() => {});
  const dispose = vi.spyOn(SynchronizedLoop.prototype, 'dispose').mockImplementation(() => {});
  onTestFinished(() => { vi.restoreAllMocks(); });
  const [study] = await renderStudies('en');
  const audio = study!.querySelector('audio')!;
  const loop = study!.querySelector<HTMLButtonElement>('[data-practice-loop]')!;
  const play = vi.spyOn(audio, 'play').mockResolvedValue(undefined);
  await act(async () => loop.click());
  expect(start).toHaveBeenCalledWith(buffers);
  expect(play).not.toHaveBeenCalled();
  expect(loop.dataset.playback).toBe('playing');
  expect(loop.getAttribute('aria-pressed')).toBe('true');
  await act(async () => loop.click());
  expect(dispose).toHaveBeenCalledOnce();
  expect(loop.dataset.playback).toBe('idle');
  prepare.mockRejectedValueOnce(new Error('Unavailable'));
  await act(async () => loop.click());
  expect(loop.dataset.playback).toBe('failed');
  expect(study!.querySelector('a[href$=".mp3"]')?.textContent).toMatch(/Open MP3/);
});

it.each(['loading', 'playing'])('releases a %s practice loop when the document is hidden', async status => {
  vi.stubGlobal('AudioContext', class {});
  const buffers = [{ length: 1176000, duration: 80 / 3 } as AudioBuffer];
  let resolve!: (value: AudioBuffer[]) => void;
  const pending = new Promise<AudioBuffer[]>(done => { resolve = done; });
  vi.spyOn(SynchronizedLoop.prototype, 'prepare').mockReturnValue(pending);
  const start = vi.spyOn(SynchronizedLoop.prototype, 'start').mockImplementation(() => {});
  const dispose = vi.spyOn(SynchronizedLoop.prototype, 'dispose').mockImplementation(() => {});
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  onTestFinished(() => { vi.restoreAllMocks(); });
  const [study] = await renderStudies('en');
  const loop = study!.querySelector<HTMLButtonElement>('[data-practice-loop]')!;
  await act(async () => loop.click());
  if (status === 'playing') await act(async () => resolve(buffers));
  expect(loop.dataset.playback).toBe(status);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    resolve(buffers);
  });
  expect(loop.dataset.playback).toBe('idle');
  expect(dispose).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledTimes(status === 'playing' ? 1 : 0);
});

it('cancels a pending loop without reviving it and stops when the native recording starts', async () => {
  vi.stubGlobal('AudioContext', class {});
  let resolve: (buffers: AudioBuffer[]) => void = () => {};
  const buffers = [{ length: 1176000, duration: 80 / 3 } as AudioBuffer];
  vi.spyOn(SynchronizedLoop.prototype, 'prepare')
    .mockImplementationOnce(() => new Promise<AudioBuffer[]>(done => { resolve = done; }))
    .mockResolvedValue(buffers);
  const start = vi.spyOn(SynchronizedLoop.prototype, 'start').mockImplementation(() => {});
  vi.spyOn(SynchronizedLoop.prototype, 'dispose').mockImplementation(() => {});
  onTestFinished(() => { vi.restoreAllMocks(); });
  const [study] = await renderStudies('en');
  const loop = study!.querySelector<HTMLButtonElement>('[data-practice-loop]')!;
  await act(async () => loop.click());
  expect(loop.textContent).toBe('Cancel loading');
  await act(async () => loop.click());
  await act(async () => resolve(buffers));
  expect(loop.dataset.playback).toBe('idle');
  expect(start).not.toHaveBeenCalled();
  await act(async () => loop.click());
  const audio = study!.querySelector('audio')!;
  Object.defineProperty(audio, 'paused', { configurable: true, value: false });
  await act(async () => { audio.dispatchEvent(new Event('play')); });
  expect(loop.dataset.playback).toBe('idle');
});
