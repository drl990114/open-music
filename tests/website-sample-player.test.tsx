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

  it('toggles looping on the same full audio track without starting or rewinding it', async () => {
    const loop = container.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
    audio.currentTime = 23;
    expect(loop.getAttribute('aria-label')).toBe('循环播放全曲');
    expect(audio.loop).toBe(false);
    await act(async () => loop.click());
    expect(audio.loop).toBe(true);
    expect(loop.getAttribute('aria-pressed')).toBe('true');
    expect(audio.currentTime).toBe(23);
    expect(audio.play).not.toHaveBeenCalled();
    await act(async () => loop.click());
    expect(audio.loop).toBe(false);
    expect(loop.getAttribute('aria-pressed')).toBe('false');
  });

  it('applies the selected playback speed, retains it on reload, and follows native rate changes', async () => {
    const speed = container.querySelector('select')!;
    expect([...speed.options].map(option => option.value)).toEqual(['0.75', '1', '1.25', '1.5']);
    expect(speed.value).toBe('1');
    await act(async () => {
      speed.value = '0.75';
      speed.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(audio.playbackRate).toBe(0.75);
    expect(audio.defaultPlaybackRate).toBe(0.75);
    expect(audio.play).not.toHaveBeenCalled();
    audio.playbackRate = 1.25;
    await mediaEvent('ratechange');
    expect(speed.value).toBe('1.25');
    await act(async () => root.render(<SamplePlayer locale="en" />));
    expect(speed.getAttribute('aria-label')).toBe('Playback speed');
    expect(speed.value).toBe('1.25');
    expect(container.querySelector('button[aria-pressed]')?.getAttribute('aria-label')).toBe('Loop full track');
  });

  it('moves to exact boundaries with Home and End without changing playback state', async () => {
    await mediaEvent('loadedmetadata');
    const progress = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    for (const [key, position] of [['End', demo.duration], ['Home', 0]] as const) {
      await act(async () => progress.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
      expect(audio.currentTime).toBe(position);
    }
    expect(audio.play).not.toHaveBeenCalled();
  });

  it('lights the signal only for actual playback and keeps buffered playback active when fetching stalls', async () => {
    const signal = container.querySelector<HTMLElement>('.sample-signal')!;
    let resolvePlayback!: () => void;
    vi.mocked(audio.play).mockImplementationOnce(() => new Promise<void>(resolve => {
      resolvePlayback = resolve;
    }));

    await clickPlay();
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(button().textContent).toBe('取消');
    expect(button().getAttribute('aria-label')).toBe('取消加载示范曲');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('正在加载音频…');
    expect(container.querySelector('.sample-play-icon')?.getAttribute('data-loading')).toBe('true');
    expect(signal.dataset.playing).toBe('false');

    paused = false;
    await mediaEvent('play');
    expect(signal.dataset.playing).toBe('false');
    await mediaEvent('playing');
    await act(async () => resolvePlayback());
    expect(signal.dataset.playing).toBe('true');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('正在播放');

    Object.defineProperty(audio, 'readyState', { configurable: true, value: HTMLMediaElement.HAVE_FUTURE_DATA });
    await mediaEvent('stalled');
    expect(signal.dataset.playing).toBe('true');

    await mediaEvent('waiting');
    expect(signal.dataset.playing).toBe('false');
    expect(button().getAttribute('aria-busy')).toBe('true');
    await mediaEvent('playing');
    expect(signal.dataset.playing).toBe('true');

    await clickPlay();
    expect(signal.dataset.playing).toBe('false');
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
    await act(async () => progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true })));
    expect(audio.currentTime).toBe(10);
    await act(async () => progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true })));
    expect(audio.currentTime).toBe(0);
  });

  it('previews a pointer drag without seeking the audio until release, and restores a canceled drag', async () => {
    const input = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    input.setPointerCapture = vi.fn();
    const pointer = (type: string) => act(async () => {
      const event = Object.assign(new MouseEvent(type, { bubbles: true }), { pointerId: 3, isPrimary: true });
      input.dispatchEvent(event);
    });
    const preview = (time: number) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(time));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await mediaEvent('loadedmetadata');
    audio.currentTime = 2;
    await pointer('pointerdown');
    expect(input.setPointerCapture).not.toHaveBeenCalled();
    await preview(18.25);
    await preview(30.5);
    await mediaEvent('timeupdate');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('松开即可跳转');
    const deck = container.querySelector<HTMLElement>('.sample-deck')!;
    expect(deck.dataset.cued).toBe('true');
    expect(parseFloat(deck.style.getPropertyValue('--sample-tonearm-angle'))).toBeCloseTo(31 + 19 * 2 / demo.duration);
    expect(input.valueAsNumber).toBe(30.5);
    expect(audio.currentTime).toBe(2);
    await pointer('pointerup');
    expect(audio.currentTime).toBe(30.5);
    await pointer('pointerdown');
    await preview(74.3);
    await pointer('pointercancel');
    expect(input.valueAsNumber).toBe(30.5);
    expect(audio.currentTime).toBe(30.5);
  });

  it('only samples the media clock per frame while the timeline is visible and motion is enabled', async () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    let notifyVisibility: (entries: { target: Element; isIntersecting: boolean }[]) => void;
    const motion = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', () => motion);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callbacks.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal('cancelAnimationFrame', (frame: number) => callbacks.delete(frame));
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof notifyVisibility) { notifyVisibility = callback; }
      observe() {}
      disconnect() {}
    });
    await clickPlay();
    await mediaEvent('playing');
    const timeline = container.querySelector<HTMLElement>('.sample-timeline')!;
    notifyVisibility!([{ target: timeline, isIntersecting: true }]);
    expect(callbacks.size).toBe(1);
    const [id, callback] = [...callbacks.entries()][0]!;
    callbacks.delete(id);
    audio.currentTime = 4.125;
    callback(30);
    expect(parseFloat(timeline.style.getPropertyValue('--sample-progress'))).toBeCloseTo(4.125 / demo.duration * 100);
    notifyVisibility!([{ target: timeline, isIntersecting: false }]);
    expect(callbacks.size).toBe(0);
    motion.matches = true;
    notifyVisibility!([{ target: timeline, isIntersecting: true }]);
    expect(callbacks.size).toBe(0);
    motion.matches = false;
    motion.dispatchEvent(new Event('change'));
    expect(callbacks.size).toBe(1);
    await clickPlay();
    expect(callbacks.size).toBe(0);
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
    Object.defineProperty(audio, 'duration', { configurable: true, value: Infinity });
    await mediaEvent('durationchange');
    expect(progress.disabled).toBe(true);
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
    expect(button().getAttribute('aria-label')).toBe('重新播放示范曲');
    await clickPlay();
    expect(audio.currentTime).toBe(0);
    expect(audio.play).toHaveBeenCalledTimes(2);
  });

  it('replays with one click when the media reaches its end before WebKit delivers the pause event', async () => {
    await clickPlay();
    await mediaEvent('playing');
    ended = true;
    audio.currentTime = demo.duration;
    expect(audio.paused).toBe(false);
    await clickPlay();
    expect(audio.currentTime).toBe(0);
    expect(audio.pause).not.toHaveBeenCalled();
    expect(audio.play).toHaveBeenCalledTimes(2);
  });

  it('allows retry after a rejected playback request and a media load failure', async () => {
    vi.mocked(audio.play).mockRejectedValueOnce(new Error('network unavailable'));
    await clickPlay();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('重试');
    expect(container.querySelector('.sample-error a[download]')?.getAttribute('href')).toBe(demo.audioUrl);
    expect(button().getAttribute('aria-label')).toBe('播放示范曲');
    await clickPlay();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('.sample-error a')).toBeNull();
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
