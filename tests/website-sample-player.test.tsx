// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SamplePlayer } from '../apps/website/src/components/sample-player';
import { demo } from '../apps/website/src/lib/demo';

let root: Root;
let container: HTMLDivElement;
let audio: HTMLAudioElement;
let paused: boolean;
let ended: boolean;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  paused = true;
  ended = false;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    paused = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    paused = true;
    this.dispatchEvent(new Event('pause'));
  });
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<SamplePlayer />));
  audio = container.querySelector('audio')!;
  Object.defineProperties(audio, {
    paused: { configurable: true, get: () => paused },
    ended: { configurable: true, get: () => ended },
    duration: { configurable: true, value: demo.duration },
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function button() {
  return container.querySelector<HTMLButtonElement>('button')!;
}

async function clickPlay() {
  await act(async () => button().click());
}

async function mediaEvent(name: string) {
  await act(async () => audio.dispatchEvent(new Event(name)));
}

describe('website sample playback', () => {
  it('renders English playback controls and errors from the same demo', async () => {
    await act(async () => root.render(<SamplePlayer locale="en" />));
    expect(container.querySelector('.sample-title')?.textContent).toBe('Daybreak Drive');
    expect(audio.getAttribute('src')).toBe(demo.audioUrl);
    expect(button().getAttribute('aria-label')).toBe('Play demo');
    expect(container.querySelector('input[type="range"]')?.getAttribute('aria-label')).toBe('Playback position');
    await mediaEvent('error');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Demo unavailable');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Press play to retry.');
  });

  it('only starts on request and follows native play and pause events', async () => {
    expect(audio.getAttribute('src')).toBe('/audio/daybreak-drive.mp3');
    expect(container.querySelector('.sample-title')?.textContent).toBe('破晓脉冲');
    expect(container.querySelector('#sample-player [data-sample-toggle]')).toBe(button());
    expect(button().dataset.samplePlaying).toBe('false');
    expect(audio.play).not.toHaveBeenCalled();
    expect(button().getAttribute('aria-label')).toBe('播放示范曲');
    await clickPlay();
    expect(audio.play).toHaveBeenCalledOnce();
    expect(button().dataset.samplePlaying).toBe('true');
    expect(button().getAttribute('aria-label')).toBe('暂停示范曲');
    await clickPlay();
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(button().dataset.samplePlaying).toBe('false');
    expect(button().getAttribute('aria-label')).toBe('播放示范曲');
  });

  it('animates only for actual playback and keeps buffered playback active when fetching stalls', async () => {
    const equalizer = container.querySelector<HTMLElement>('.sample-equalizer')!;
    let resolvePlayback!: () => void;
    vi.mocked(audio.play).mockImplementationOnce(() => new Promise<void>(resolve => {
      resolvePlayback = resolve;
    }));

    await clickPlay();
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('正在加载音频…');
    expect(container.querySelector('.sample-play-icon')?.getAttribute('data-loading')).toBe('true');
    expect(equalizer.dataset.playing).toBe('false');

    paused = false;
    await mediaEvent('play');
    expect(equalizer.dataset.playing).toBe('false');
    await mediaEvent('playing');
    await act(async () => resolvePlayback());
    expect(equalizer.dataset.playing).toBe('true');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('正在播放');

    Object.defineProperty(audio, 'readyState', { configurable: true, value: HTMLMediaElement.HAVE_FUTURE_DATA });
    await mediaEvent('stalled');
    expect(equalizer.dataset.playing).toBe('true');

    await mediaEvent('waiting');
    expect(equalizer.dataset.playing).toBe('false');
    expect(button().getAttribute('aria-busy')).toBe('true');
    await mediaEvent('playing');
    expect(equalizer.dataset.playing).toBe('true');

    await clickPlay();
    expect(equalizer.dataset.playing).toBe('false');
  });

  it('enables seeking after metadata and reflects native time updates', async () => {
    const progress = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(progress.disabled).toBe(true);
    await mediaEvent('loadedmetadata');
    expect(progress.disabled).toBe(false);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(progress, '65.5');
      progress.dispatchEvent(new Event('input', { bubbles: true }));
      progress.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(audio.currentTime).toBe(65.5);
    expect(progress.getAttribute('aria-valuetext')).toBe('1:05，共 1:26');
    expect(progress.parentElement?.style.getPropertyValue('--sample-progress')).toBe(`${65.5 / demo.duration * 100}%`);
    audio.currentTime = 80;
    await mediaEvent('timeupdate');
    expect(progress.value).toBe('80');
    expect(container.textContent).toContain('1:20 / 1:26');
  });

  it('keeps the waveform decorative and seeks in five-second increments from the latest playback position', async () => {
    const progress = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    const waveform = container.querySelector('.sample-waveform')!;
    expect(waveform.getAttribute('aria-hidden')).toBe('true');
    expect(waveform.querySelector('.sample-waveform-bars')?.childElementCount).toBe(88);
    expect(progress.getAttribute('aria-label')).toBe('试听进度');
    await mediaEvent('loadedmetadata');
    audio.currentTime = 2;
    await act(async () => progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    expect(audio.currentTime).toBe(7);
    await act(async () => progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(audio.currentTime).toBe(2);
    await act(async () => progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(audio.currentTime).toBe(0);
  });

  it('reads metadata that became available before the player attached its handlers', async () => {
    await act(async () => root.render(null));
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(HTMLMediaElement.HAVE_METADATA);
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(95);
    await act(async () => root.render(<SamplePlayer />));
    const progress = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(progress.disabled).toBe(false);
    expect(progress.max).toBe('95');
  });

  it('seeks in useful five-second keyboard increments and keeps paused seeking available', async () => {
    const progress = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    await mediaEvent('loadedmetadata');
    await clickPlay();
    await clickPlay();
    expect(progress.disabled).toBe(false);
    const press = async (key: string) => act(async () => progress.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    await press('ArrowRight');
    expect(audio.currentTime).toBe(5);
    expect(progress.getAttribute('aria-valuetext')).toBe('0:05，共 1:26');
    await press('ArrowLeft');
    await press('ArrowDown');
    expect(audio.currentTime).toBe(0);
    audio.currentTime = demo.duration - 1;
    await mediaEvent('timeupdate');
    await press('ArrowUp');
    expect(audio.currentTime).toBe(demo.duration);
  });

  it('does not expose seeking for invalid metadata and disables it after a media failure', async () => {
    const progress = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    Object.defineProperty(audio, 'duration', { configurable: true, value: -1 });
    await mediaEvent('loadedmetadata');
    expect(progress.disabled).toBe(true);
    Object.defineProperty(audio, 'duration', { configurable: true, value: demo.duration });
    await mediaEvent('loadedmetadata');
    expect(progress.disabled).toBe(false);
    await mediaEvent('error');
    expect(progress.disabled).toBe(true);
    expect(container.querySelector('[role="status"]')?.textContent).toBe('试听暂时不可用');
  });

  it('returns to the play control at the end and starts the next play at the beginning', async () => {
    await clickPlay();
    paused = true;
    ended = true;
    audio.currentTime = demo.duration;
    await mediaEvent('ended');
    expect(button().getAttribute('aria-label')).toBe('播放示范曲');
    await clickPlay();
    expect(audio.currentTime).toBe(0);
    expect(audio.play).toHaveBeenCalledTimes(2);
  });

  it('allows retry after a rejected playback request and a media load failure', async () => {
    vi.mocked(audio.play).mockRejectedValueOnce(new Error('network unavailable'));
    await clickPlay();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('重试');
    expect(button().getAttribute('aria-label')).toBe('播放示范曲');
    await clickPlay();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    paused = true;
    Object.defineProperty(audio, 'error', { configurable: true, value: { code: 2 } });
    await mediaEvent('error');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('无法加载');
    await clickPlay();
    expect(audio.load).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('localizes the demo metadata, progress and existing error state', async () => {
    await mediaEvent('loadedmetadata');
    vi.mocked(audio.play).mockRejectedValueOnce(new Error('network unavailable'));
    await clickPlay();
    await act(async () => root.render(<SamplePlayer locale="en" />));
    expect(container.querySelector('audio')).toBe(audio);
    expect(container.querySelector('h3')?.textContent).toBe('Daybreak Drive');
    expect(button().getAttribute('aria-label')).toBe('Play demo');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Demo unavailable');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Press play to retry.');
    const progress = container.querySelector('input[type="range"]');
    expect(progress?.getAttribute('aria-label')).toBe('Playback position');
    expect(progress?.getAttribute('aria-valuetext')).toBe('0:00 of 1:26');
  });

  it('ignores a canceled request rejection and pauses when unmounted', async () => {
    let rejectPlayback!: (reason: Error) => void;
    vi.mocked(audio.play).mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectPlayback = reject; }));
    await clickPlay();
    expect(button().getAttribute('aria-busy')).toBe('true');
    await clickPlay();
    expect(button().getAttribute('aria-busy')).toBe('false');
    await act(async () => rejectPlayback(new Error('aborted')));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(button().getAttribute('aria-label')).toBe('播放示范曲');
    await act(async () => root.render(null));
    expect(audio.pause).toHaveBeenCalledTimes(2);
  });
});
