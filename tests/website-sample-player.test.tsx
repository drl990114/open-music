// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SampleConsole, SamplePlayer } from '../apps/website/src/components/sample-player';
import { HeroRecording } from '../apps/website/src/components/hero-recording';
import { cueRange, demo, demoCues, formatDemoTime } from '../apps/website/src/lib/demo';
import { WELCOME_SCORE_ARRANGEMENT } from '../apps/desktop/src/backend/welcome-score';

let root: Root;
let container: HTMLDivElement;
let audio: HTMLAudioElement;
let paused: boolean;
let ended: boolean;
const recordingLength = formatDemoTime(demo.duration);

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

function cueButton(id: typeof demoCues[number]['id']) {
  return container.querySelector<HTMLButtonElement>(`[data-sample-cue="${id}"]`)!;
}

function RecordingPage() {
  return <SamplePlayer><HeroRecording /><SampleConsole /></SamplePlayer>;
}

describe('website sample playback', () => {
  it('offers native media destinations for both hero links and the console before hydration', () => {
    const template = document.createElement('template');
    template.innerHTML = renderToStaticMarkup(<RecordingPage />);
    const content = template.content;
    expect(content.querySelector('.site-cta-listen')?.getAttribute('href')).toBe(demo.audioUrl);
    expect(content.querySelector('.record-audition')?.getAttribute('href')).toBe(`${demo.audioUrl}#t=49.412`);
    const control = content.querySelector<HTMLButtonElement>('[data-sample-toggle]')!;
    expect(control.type).toBe('submit');
    expect(control.form?.getAttribute('action')).toBe(demo.audioUrl);
    expect(control.form?.querySelector<HTMLInputElement>('input[name="v"]')?.value).toBe(demo.audioSha256Prefix);
    expect(content.querySelector('audio[data-sample-ready]')).toBeNull();
  });

  it('intercepts the main hero link only after the player can start the same recording in the page', async () => {
    await act(async () => root.render(<RecordingPage />));
    const link = container.querySelector<HTMLAnchorElement>('.site-cta-listen')!;
    const media = container.querySelector<HTMLAudioElement>('audio[data-sample-ready]')!;
    const intercepted: boolean[] = [];
    function capture(event: MouseEvent) {
      if (event.target !== link) return;
      intercepted.push(event.defaultPrevented);
      event.preventDefault();
    }
    document.addEventListener('click', capture);
    try {
      delete media.dataset.sampleReady;
      await act(async () => link.click());
      expect(media.play).not.toHaveBeenCalled();
      media.dataset.sampleReady = '';
      await act(async () => link.click());
      expect(media.play).toHaveBeenCalledOnce();
      expect(window.location.hash).toBe('');
      expect(intercepted).toEqual([false, true]);
    } finally {
      document.removeEventListener('click', capture);
      window.history.replaceState(null, '', window.location.pathname);
    }
  });

  it('keeps both waveforms, cue, cancel and pause on one recording without navigating', async () => {
    await act(async () => root.render(<RecordingPage />));
    expect(container.querySelectorAll('audio')).toHaveLength(1);
    audio = container.querySelector('audio')!;
    Object.defineProperties(audio, {
      paused: { get: () => paused },
      duration: { value: demo.duration },
    });
    const hero = container.querySelector<HTMLAnchorElement>('.site-cta-listen')!;
    const bass = container.querySelector<HTMLAnchorElement>('.record-audition')!;
    const timelines = Array.from(container.querySelectorAll<HTMLInputElement>('.sample-progress'));
    expect(timelines).toHaveLength(2);
    await act(async () => bass.click());
    await mediaEvent('loadedmetadata');
    expect(audio.currentTime).toBeCloseTo(cueRange(demoCues[1]!).start);
    expect(hero.getAttribute('aria-label')).toContain('暂停');
    expect(cueButton('bass').getAttribute('aria-current')).toBe('true');
    expect(container.querySelector('.sample-description[aria-hidden="false"]')?.textContent).toContain('低 E');
    await act(async () => { timelines[0]!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' })); });
    for (const timeline of timelines) expect(timeline.valueAsNumber).toBeCloseTo(44.412);
    await act(async () => hero.click());
    expect(paused).toBe(true);
    expect(button().getAttribute('aria-label')).toBe('播放示范曲');
    vi.mocked(audio.play).mockReturnValueOnce(new Promise(() => {}));
    await clickPlay();
    expect(hero.getAttribute('aria-label')).toContain('取消');
    await act(async () => hero.click());
    expect(hero.getAttribute('aria-busy')).toBe('false');
    expect(window.location.hash).toBe('');
  });

  it('warms the same recording on either hero entry before the user starts playback', async () => {
    await act(async () => root.render(<RecordingPage />));
    const media = container.querySelector<HTMLAudioElement>('#sample-player audio')!;
    const fullTrack = container.querySelector<HTMLAnchorElement>('.site-cta-listen')!;
    const bass = container.querySelector<HTMLAnchorElement>('.record-audition')!;
    expect(media.preload).toBe('none');
    await act(async () => fullTrack.focus());
    expect(media.preload).toBe('auto');
    media.preload = 'none';
    await act(async () => bass.dispatchEvent(new Event('pointerover', { bubbles: true })));
    expect(media.preload).toBe('auto');
    expect(media.play).not.toHaveBeenCalled();
    expect(media.load).not.toHaveBeenCalled();
    expect(media.currentTime).toBe(0);
  });

  it('locates the guide at the three marked passages in the original arrangement', () => {
    const arrangement = WELCOME_SCORE_ARRANGEMENT;
    expect(demo.tempo).toBe(arrangement.tempo);
    for (const cue of demoCues) {
      const index = arrangement.sections.findIndex(section => section.measure === cue.firstBar - 1);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(arrangement.sections[index + 1]?.measure).toBe(cue.lastBar);
    }
    expect(demoCues.map(cue => cueButton(cue.id).querySelector('.sample-cue-time')?.textContent)).toEqual(['0:42', '0:49', '0:56']);
  });

  it('starts a passage and switches passages on the same playing recording', async () => {
    await mediaEvent('loadedmetadata');
    await act(async () => cueButton('bridge').click());
    expect(audio.currentTime).toBeCloseTo(24 * 4 * 60 / 136);
    expect(cueButton('bridge').getAttribute('aria-current')).toBe('true');
    expect(cueButton('bridge').textContent).toContain('第 25–28 小节');
    await act(async () => cueButton('guitar').click());
    expect(audio.currentTime).toBeCloseTo(32 * 4 * 60 / 136);
    expect(audio.play).toHaveBeenCalledOnce();
    expect(audio.pause).not.toHaveBeenCalled();
    expect(cueButton('guitar').getAttribute('aria-current')).toBe('true');
    await act(async () => root.render(<SamplePlayer locale="en" />));
    expect(audio).toBe(container.querySelector('audio'));
    expect(cueButton('guitar').querySelector('strong')?.textContent).toBe('Guitar solo');
    expect(cueButton('guitar').hasAttribute('aria-label')).toBe(false);
    const descriptionId = cueButton('guitar').getAttribute('aria-describedby')!;
    expect(document.getElementById(descriptionId)?.textContent).toContain('Bars 33–36');
    expect(container.querySelector('.sample-cues-title')?.textContent).toBe('Listening guide');
    audio.currentTime = cueRange(demoCues[2]).end;
    await mediaEvent('timeupdate');
    expect(container.querySelector('[data-sample-cue][aria-current]')).toBeNull();
    audio.currentTime = Math.floor(cueRange(demoCues[1]).start * 1_000_000) / 1_000_000;
    await mediaEvent('timeupdate');
    expect(cueButton('bass').getAttribute('aria-current')).toBe('true');
  });

  it('seeks to the most recently requested cold-start passage once metadata arrives', async () => {
    let resolvePlayback!: () => void;
    vi.mocked(audio.play).mockImplementationOnce(() => new Promise<void>(resolve => { resolvePlayback = resolve; }));
    await act(async () => cueButton('bridge').click());
    await act(async () => cueButton('bass').click());
    expect(audio.play).toHaveBeenCalledOnce();
    expect(audio.currentTime).toBe(0);
    await mediaEvent('loadedmetadata');
    expect(audio.currentTime).toBeCloseTo(28 * 4 * 60 / 136);
    expect(cueButton('bass').getAttribute('aria-current')).toBe('true');
    await act(async () => resolvePlayback());
  });

  it('discards queued passage seeks on cancel or failure and allows retry', async () => {
    let rejectPlayback!: (reason: Error) => void;
    vi.mocked(audio.play).mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectPlayback = reject; }));
    await act(async () => cueButton('guitar').click());
    await clickPlay();
    await act(async () => rejectPlayback(new Error('aborted')));
    await mediaEvent('loadedmetadata');
    expect(audio.currentTime).toBe(0);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await mediaEvent('emptied');
    vi.mocked(audio.play).mockRejectedValueOnce(new Error('failed'));
    await act(async () => cueButton('bass').click());
    await mediaEvent('loadedmetadata');
    expect(audio.currentTime).toBe(0);
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    await act(async () => cueButton('bridge').click());
    expect(audio.currentTime).toBeCloseTo(24 * 4 * 60 / 136);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('renders English playback controls and errors from the same demo', async () => {
    await act(async () => root.render(<SamplePlayer locale="en" />));
    expect(container.querySelector('.sample-title')?.textContent).toBe('Daybreak');
    expect(container.querySelector('.sample-meta')?.textContent).toContain('Arranged with GPT-6.3 Astra');
    expect(audio.getAttribute('src')).toBe(demo.audioUrl);
    expect(button().getAttribute('aria-label')).toBe('Play demo');
    expect(container.querySelector('input[type="range"]')?.getAttribute('aria-label')).toBe('Playback position');
    await mediaEvent('error');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Demo unavailable');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Press play to retry.');
  });

  it('only starts on request and follows native play and pause events', async () => {
    expect(audio.getAttribute('src')).toBe(`/audio/daybreak-drive.mp3?v=${demo.audioSha256Prefix}`);
    expect(container.querySelector('.sample-title')?.textContent).toBe('破晓');
    expect(container.querySelector('.sample-meta')?.textContent).toContain('编曲 GPT-6.3 Astra');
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
    await act(async () => {
      audio.playbackRate = 1.25;
      audio.dispatchEvent(new Event('ratechange'));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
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
    expect(progress.getAttribute('aria-valuetext')).toBe(`1:05，共 ${recordingLength}`);
    expect(progress.parentElement?.style.getPropertyValue('--sample-progress')).toBe(`${65.5 / demo.duration * 100}%`);
    audio.currentTime = 80;
    await mediaEvent('timeupdate');
    expect(progress.value).toBe('80');
    expect(container.textContent).toContain(`1:20 / ${recordingLength}`);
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
    expect(container.querySelector('.sample-time strong')?.textContent).toBe('0:30');
    expect(container.querySelector('.sample-sleeve')).not.toBeNull();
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
    expect(progress.getAttribute('aria-valuetext')).toBe(`0:05，共 ${recordingLength}`);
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
    expect(container.querySelector('h3')?.textContent).toBe('Daybreak');
    expect(button().getAttribute('aria-label')).toBe('Play demo');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Demo unavailable');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Press play to retry.');
    const progress = container.querySelector('input[type="range"]');
    expect(progress?.getAttribute('aria-label')).toBe('Playback position');
    expect(progress?.getAttribute('aria-valuetext')).toBe(`0:00 of ${recordingLength}`);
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
