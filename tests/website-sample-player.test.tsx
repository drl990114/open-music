// @vitest-environment jsdom
import { act, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeroRecording } from '../apps/website/src/components/hero-recording';
import { playback } from '../apps/website/src/lib/media-coordinator';
import { preloadVisibleRecording } from '../apps/website/src/lib/media-preload';
import { SamplePlayer } from '../apps/website/src/components/sample-player';
import { cueRange, demo, demoCues, formatDemoTime } from '../apps/website/src/lib/demo';
import { WELCOME_SCORE_ARRANGEMENT } from '../apps/desktop/src/backend/welcome-score';

let root: Root;
let container: HTMLDivElement;
let audio: HTMLAudioElement;
let paused: boolean;
let ended: boolean;
const recordingLength = formatDemoTime(demo.duration);

function mockRecording() {
  audio = container.querySelector('audio')!;
  Object.defineProperties(audio, {
    paused: { configurable: true, get: () => paused },
    ended: { configurable: true, get: () => ended },
    duration: { configurable: true, value: demo.duration },
  });
}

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
  mockRecording();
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

function cueLink(id: typeof demoCues[number]['id']) {
  return container.querySelector<HTMLAnchorElement>(`[data-sample-cue="${id}"]`)!;
}

describe('website sample playback', () => {
  it('ignores a queued visibility callback after the recording has been detached', () => {
    let notify!: (entries: { isIntersecting: boolean }[]) => void;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof notify) { notify = callback; }
      observe() {}
      disconnect() {}
    });
    preloadVisibleRecording(audio)?.();
    notify([{ isIntersecting: true }]);
    expect(audio.preload).toBe('none');
  });

  it('cancels a pending homepage cue when another audition takes over before play', async () => {
    let reject!: (error: Error) => void;
    vi.mocked(audio.play).mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail; }));
    await act(async () => cueLink('bridge').click());
    const stop = vi.fn();
    let release!: () => void;
    await act(async () => { release = playback.beginAudition(stop); });
    try {
      await mediaEvent('loadedmetadata');
      await mediaEvent('play');
      await mediaEvent('playing');
      await act(async () => reject(new Error('late')));
      expect(audio.pause).toHaveBeenCalled();
      expect(button().dataset.samplePlaying).toBe('false');
      expect(audio.currentTime).toBe(0);
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(stop).not.toHaveBeenCalled();
    } finally { release(); }
  });

  it.each([true, false])('lets the listener retry a rejected cue with metadata ready=%s', async ready => {
    if (ready) await mediaEvent('loadedmetadata');
    vi.spyOn(audio, 'currentTime', 'set').mockImplementationOnce(() => { throw new DOMException('seek'); });
    await act(async () => cueLink('bridge').click());
    if (!ready) await mediaEvent('loadedmetadata');
    expect(audio.paused).toBe(true);
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    await act(async () => cueLink('bass').click());
    expect(audio.currentTime).toBeCloseTo(32 * 4 * 60 / WELCOME_SCORE_ARRANGEMENT.tempo);
    expect(audio.paused).toBe(false);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('tracks only the last fine pointer position per frame and clears the tilt when motion is reduced', async () => {
    const preference = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal('matchMedia', () => preference);
    await act(async () => root.render(<a href={demo.audioUrl}><HeroRecording /></a>));
    const target = container.querySelector('a')!;
    const art = container.querySelector<HTMLElement>('.record-art')!;
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    const frame = vi.fn((_callback: FrameRequestCallback) => 1);
    vi.stubGlobal('requestAnimationFrame', frame);
    const move = (x: number, pointerType = 'mouse') => {
      target.dispatchEvent(Object.assign(new MouseEvent('pointermove', { clientX: x, clientY: 50 }), { pointerType }));
    };
    move(0, 'touch');
    expect(frame).not.toHaveBeenCalled();
    move(5);
    move(75);
    expect(frame).toHaveBeenCalledTimes(1);
    frame.mock.calls[0]![0](0);
    expect(art.style.getPropertyValue('--tilt-y')).toBe('3.5deg');
    preference.matches = false;
    preference.dispatchEvent(new Event('change'));
    expect(art.style.getPropertyValue('--tilt-y')).toBe('');
    move(40);
    expect(frame).toHaveBeenCalledTimes(1);
  });

  it('offers native media destinations for the turntable, passages and play button before hydration', () => {
    const template = document.createElement('template');
    template.innerHTML = renderToStaticMarkup(<SamplePlayer />);
    const content = template.content;
    expect(content.querySelector('.site-cta-listen')?.getAttribute('href')).toBe(demo.audioUrl);
    expect(content.querySelector('[data-sample-cue="bass"]')?.getAttribute('href')).toBe(`${demo.audioUrl}#t=53.333`);
    const control = content.querySelector<HTMLButtonElement>('[data-sample-toggle]')!;
    expect(control.type).toBe('submit');
    expect(control.form?.getAttribute('action')).toBe(demo.audioUrl);
    expect(control.form?.querySelector<HTMLInputElement>('input[name="v"]')?.value).toBe(demo.audioSha256Prefix);
    expect(content.querySelector('audio[data-sample-ready]')).toBeNull();
    expect([...content.querySelectorAll('.sample-paper a')].map(link => link.getAttribute('href')))
      .toEqual([`${demo.audioUrl}#t=0.000`, `${demo.audioUrl}#t=1.667`]);
  });

  it('follows the recording across score pages, rounded cue times, the reverb tail and a restart', async () => {
    const active = () => container.querySelector('.sample-paper a[aria-current="time"]')?.getAttribute('aria-label');
    const secondsPerBar = 4 * 60 / WELCOME_SCORE_ARRANGEMENT.tempo;
    await mediaEvent('loadedmetadata');
    expect(active()).toBe('从第 1 小节播放');
    await act(async () => container.querySelectorAll<HTMLAnchorElement>('.sample-paper a')[1]!.click());
    expect(audio.currentTime).toBeCloseTo(secondsPerBar);
    expect(active()).toBe('从第 2 小节播放');
    audio.currentTime = 3.333;
    await mediaEvent('timeupdate');
    expect(active()).toBe('从第 3 小节播放');
    await act(async () => cueLink('bass').click());
    expect(active()).toBe('从第 33 小节播放');
    await act(async () => root.render(<SamplePlayer locale="en" />));
    expect(container.querySelector('.sample-score figcaption')?.textContent).toContain('Bars 33–34');
    await act(async () => container.querySelectorAll<HTMLAnchorElement>('.sample-paper a')[1]!.click());
    expect(audio.currentTime).toBeCloseTo(33 * secondsPerBar);
    expect(audio.play).toHaveBeenCalledOnce();
    audio.currentTime = demo.duration;
    await mediaEvent('ended');
    expect(active()).toBe('Play from bar 60');
    audio.currentTime = 0;
    await mediaEvent('timeupdate');
    expect(active()).toBe('Play from bar 1');
  });

  it('intercepts the main hero link only after the player can start the same recording in the page', async () => {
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

  it('shares a single waveform and recording across the turntable, cue, cancel and pause actions', async () => {
    expect(container.querySelectorAll('audio')).toHaveLength(1);
    const hero = container.querySelector<HTMLAnchorElement>('.site-cta-listen')!;
    const bass = container.querySelector<HTMLAnchorElement>('[data-sample-cue="bass"]')!;
    expect(container.querySelectorAll('.sample-progress')).toHaveLength(1);
    const timeline = container.querySelector<HTMLInputElement>('.sample-progress')!;
    await act(async () => bass.click());
    await mediaEvent('loadedmetadata');
    expect(audio.currentTime).toBeCloseTo(cueRange(demoCues[1]!).start);
    expect(hero.getAttribute('aria-label')).toContain('暂停');
    expect(cueLink('bass').getAttribute('aria-current')).toBe('true');
    expect(container.querySelector('.sample-description')?.textContent).toContain('第 35 小节，贝斯从 D');
    await act(async () => { timeline.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' })); });
    expect(timeline.valueAsNumber).toBeCloseTo(cueRange(demoCues[1]).start - 5);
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

  it('warms the same recording from both the turntable and the guide before the user starts playback', async () => {
    const media = container.querySelector<HTMLAudioElement>('#sample-player audio')!;
    const fullTrack = container.querySelector<HTMLAnchorElement>('.site-cta-listen')!;
    const bass = container.querySelector<HTMLAnchorElement>('[data-sample-cue="bass"]')!;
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

  it('reveals offscreen cues on expansion without moving focus or scrolling on close', async () => {
    const toggle = container.querySelector<HTMLButtonElement>('[aria-controls="sample-guide"]')!;
    const controls = container.querySelector<HTMLElement>('.sample-controls')!;
    const scroll = vi.fn();
    controls.scrollIntoView = scroll;
    vi.spyOn(controls, 'getBoundingClientRect').mockReturnValueOnce({ bottom: window.innerHeight - 10 } as DOMRect)
      .mockReturnValue({ bottom: 100 } as DOMRect);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    toggle.focus();
    await act(async () => toggle.click());
    expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
    expect(document.activeElement).toBe(toggle);
    await act(async () => toggle.click());
    await act(async () => toggle.click());
    expect(scroll).toHaveBeenCalledOnce();
  });

  it('only expands the listening guide on request and preserves playback and loop settings across toggles', async () => {
    const toggle = container.querySelector<HTMLButtonElement>('[aria-controls="sample-guide"]')!;
    const guide = container.querySelector<HTMLElement>('#sample-guide')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(guide.dataset.expanded).toBe('false');
    await clickPlay();
    await act(async () => toggle.click());
    expect(guide.dataset.expanded).toBe('true');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await act(async () => guide.querySelector<HTMLButtonElement>('[aria-pressed]')!.click());
    await act(async () => toggle.click());
    expect(guide.dataset.expanded).toBe('false');
    expect(audio.loop).toBe(true);
    expect(audio.paused).toBe(false);
    expect(audio.play).toHaveBeenCalledOnce();
    expect(audio.pause).not.toHaveBeenCalled();
  });

  it('locates the guide at the three marked passages in the original arrangement', () => {
    const arrangement = WELCOME_SCORE_ARRANGEMENT;
    expect(demo.tempo).toBe(arrangement.tempo);
    for (const cue of demoCues) {
      const index = arrangement.sections.findIndex(section => section.measure === cue.firstBar - 1);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(arrangement.sections[index + 1]?.measure).toBe(cue.lastBar);
    }
    expect(demoCues.map(cue => cueLink(cue.id).querySelector('.sample-cue-time')?.textContent)).toEqual(['0:46', '0:53', '1:00']);
  });

  it('starts a passage and switches passages on the same playing recording', async () => {
    await mediaEvent('loadedmetadata');
    await act(async () => cueLink('bridge').click());
    expect(audio.currentTime).toBeCloseTo(28 * 4 * 60 / WELCOME_SCORE_ARRANGEMENT.tempo);
    expect(cueLink('bridge').getAttribute('aria-current')).toBe('true');
    expect(cueLink('bridge').textContent).toContain('第 29–32 小节');
    await act(async () => cueLink('guitar').click());
    expect(audio.currentTime).toBeCloseTo(36 * 4 * 60 / WELCOME_SCORE_ARRANGEMENT.tempo);
    expect(audio.play).toHaveBeenCalledOnce();
    expect(audio.pause).not.toHaveBeenCalled();
    expect(cueLink('guitar').getAttribute('aria-current')).toBe('true');
    await act(async () => root.render(<SamplePlayer locale="en" />));
    expect(audio).toBe(container.querySelector('audio'));
    expect(cueLink('guitar').querySelector('strong')?.textContent).toBe('Guitar solo');
    expect(cueLink('guitar').hasAttribute('aria-label')).toBe(false);
    const descriptionId = cueLink('guitar').getAttribute('aria-describedby')!;
    expect(document.getElementById(descriptionId)?.textContent).toContain('Bars 37–44');
    expect(container.querySelector('.sample-cues-title')?.textContent).toBe('Listening guide');
    audio.currentTime = cueRange(demoCues[2]).end;
    await mediaEvent('timeupdate');
    expect(container.querySelector('[data-sample-cue][aria-current]')).toBeNull();
    audio.currentTime = Math.floor(cueRange(demoCues[1]).start * 1_000_000) / 1_000_000;
    await mediaEvent('timeupdate');
    expect(cueLink('bass').getAttribute('aria-current')).toBe('true');
  });

  it('seeks to the most recently requested cold-start passage once metadata arrives', async () => {
    let resolvePlayback!: () => void;
    vi.mocked(audio.play).mockImplementationOnce(() => new Promise<void>(resolve => { resolvePlayback = resolve; }));
    await act(async () => cueLink('bridge').click());
    await act(async () => cueLink('bass').click());
    expect(audio.play).toHaveBeenCalledOnce();
    expect(audio.currentTime).toBe(0);
    await mediaEvent('loadedmetadata');
    expect(audio.currentTime).toBeCloseTo(32 * 4 * 60 / WELCOME_SCORE_ARRANGEMENT.tempo);
    expect(cueLink('bass').getAttribute('aria-current')).toBe('true');
    await act(async () => resolvePlayback());
  });

  it('discards queued passage seeks on cancel or failure and allows retry', async () => {
    let rejectPlayback!: (reason: Error) => void;
    vi.mocked(audio.play).mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectPlayback = reject; }));
    await act(async () => cueLink('guitar').click());
    await clickPlay();
    await act(async () => rejectPlayback(new Error('aborted')));
    await mediaEvent('loadedmetadata');
    expect(audio.currentTime).toBe(0);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await mediaEvent('emptied');
    vi.mocked(audio.play).mockRejectedValueOnce(new Error('failed'));
    await act(async () => cueLink('bass').click());
    await mediaEvent('loadedmetadata');
    expect(audio.currentTime).toBe(0);
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    await act(async () => cueLink('bridge').click());
    expect(audio.currentTime).toBeCloseTo(28 * 4 * 60 / WELCOME_SCORE_ARRANGEMENT.tempo);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('renders English playback controls and errors from the same demo', async () => {
    await act(async () => root.render(<SamplePlayer locale="en" />));
    expect(container.querySelector('.sample-title')?.textContent).toBe('Daybreak');
    expect(container.querySelector('.sample-header .sample-heading bdi')?.textContent).toBe('GPT-6.3 Astra');
    expect(container.querySelector('.sample-meta bdi')?.textContent).toBe(WELCOME_SCORE_ARRANGEMENT.arrangementModel);
    expect(container.querySelector('.sample-meta')?.textContent).toContain('Composed and arranged with');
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
    expect(container.querySelector('.sample-header .sample-heading bdi')?.textContent).toBe('GPT-6.3 Astra');
    expect(container.querySelector('.sample-meta bdi')?.textContent).toBe(WELCOME_SCORE_ARRANGEMENT.arrangementModel);
    expect(container.querySelector('.sample-meta')?.textContent).toContain('作曲与编曲');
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

  it('keeps the turntable in sync with selected and native playback rates', async () => {
    const motion = new EventTarget();
    vi.stubGlobal('matchMedia', () => motion);
    const rotation = { updatePlaybackRate: vi.fn() };
    Object.assign(container.querySelector('.record-label')!, { getAnimations: () => [rotation] });
    const speed = container.querySelector('select')!;
    expect([...speed.options].map(option => option.value)).toEqual(['0.75', '1', '1.25', '1.5']);
    expect(speed.value).toBe('1');
    await act(async () => {
      speed.value = '0.75';
      speed.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(audio.playbackRate).toBe(0.75);
    expect(audio.defaultPlaybackRate).toBe(0.75);
    expect(rotation.updatePlaybackRate).toHaveBeenLastCalledWith(0.75);
    expect(audio.play).not.toHaveBeenCalled();
    await act(async () => {
      audio.playbackRate = 1.25;
      audio.dispatchEvent(new Event('ratechange'));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(speed.value).toBe('1.25');
    expect(rotation.updatePlaybackRate).toHaveBeenLastCalledWith(1.25);
    // The browser creates a new animation when reduced motion is switched off.
    rotation.updatePlaybackRate.mockClear();
    motion.dispatchEvent(new Event('change'));
    expect(rotation.updatePlaybackRate).toHaveBeenCalledExactlyOnceWith(1.25);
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
      expect(container.querySelector<HTMLElement>('.hero-art')?.dataset.cued).toBe('false');
    }
    expect(audio.play).not.toHaveBeenCalled();
  });

  it('spins the disc only for actual playback and keeps buffered playback active when fetching stalls', async () => {
    const signal = container.querySelector<HTMLElement>('.hero-art')!;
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
    expect([...container.querySelectorAll('.sample-time')].map(node => node.textContent)).toEqual(['1:20', recordingLength]);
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
    const progress = () => parseFloat(input.parentElement!.style.getPropertyValue('--sample-progress'));
    expect(progress()).toBeCloseTo(30.5 / demo.duration * 100);
    expect(container.querySelector('[role="status"]')?.textContent).toBe('松开即可跳转');
    expect(container.querySelector('.sample-time strong')?.textContent).toBe('0:30');
    expect(container.querySelector('.sample-score figcaption')?.textContent).toContain('第 19–20 小节');
    const deck = container.querySelector<HTMLElement>('.hero-art')!;
    expect(deck.querySelector('.tonearm')).not.toBeNull();
    expect(deck.dataset.scrubbing).toBe('true');
    expect(deck.dataset.cued).toBe('true');
    expect(Number(deck.style.getPropertyValue('--groove'))).toBeCloseTo(30.5 / demo.duration);
    expect(input.valueAsNumber).toBe(30.5);
    expect(audio.currentTime).toBe(2);
    await pointer('pointerup');
    expect(audio.currentTime).toBe(30.5);
    await pointer('pointerdown');
    await preview(74.3);
    expect(Number(deck.style.getPropertyValue('--groove'))).toBeCloseTo(74.3 / demo.duration);
    await pointer('pointercancel');
    expect(deck.dataset.scrubbing).toBe('false');
    expect(progress()).toBeCloseTo(30.5 / demo.duration * 100);
    expect(Number(deck.style.getPropertyValue('--groove'))).toBeCloseTo(30.5 / demo.duration);
    expect(input.valueAsNumber).toBe(30.5);
    expect(audio.currentTime).toBe(30.5);
  });

  it.each(['blur', 'emptied', 'invalid metadata', 'Escape'])('drops a stale waveform preview after %s', async reason => {
    const input = container.querySelector<HTMLInputElement>('.sample-progress')!;
    const pointer = (type: string) => act(async () => {
      input.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true }), { pointerId: 3, isPrimary: true }));
    });
    await mediaEvent('loadedmetadata');
    audio.currentTime = 5;
    await pointer('pointerdown');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '65');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.valueAsNumber).toBe(65);
    if (reason === 'blur') await act(async () => { window.dispatchEvent(new Event('blur')); });
    if (reason === 'emptied') await mediaEvent('emptied');
    if (reason === 'invalid metadata') {
      Object.defineProperty(audio, 'duration', { configurable: true, value: Infinity });
      await mediaEvent('durationchange');
    }
    if (reason === 'Escape') await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('.hero-art')?.getAttribute('data-scrubbing')).toBe('false');
    Object.defineProperty(audio, 'duration', { configurable: true, value: demo.duration });
    await mediaEvent('loadedmetadata');
    await pointer('pointerup');
    expect(audio.currentTime).toBe(5);
    expect(input.valueAsNumber).toBe(5);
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
    await act(async () => callback(30));
    expect(container.querySelector('.sample-paper a[aria-current="time"]')?.getAttribute('aria-label'))
      .toBe('从第 3 小节播放');
    expect(parseFloat(timeline.style.getPropertyValue('--sample-progress'))).toBeCloseTo(4.125 / demo.duration * 100);
    notifyVisibility!([{ target: timeline, isIntersecting: false }]);
    expect(callbacks.size).toBe(0);
    motion.matches = true;
    notifyVisibility!([{ target: timeline, isIntersecting: true }]);
    expect(callbacks.size).toBe(0);
    audio.currentTime = 5.1;
    await mediaEvent('timeupdate');
    expect(parseFloat(timeline.style.getPropertyValue('--sample-progress'))).toBeCloseTo(5.1 / demo.duration * 100);
    expect(container.querySelector('.sample-paper [aria-current]')?.getAttribute('aria-label')).toBe('从第 4 小节播放');
    motion.matches = false;
    motion.dispatchEvent(new Event('change'));
    expect(callbacks.size).toBe(1);
    await clickPlay();
    expect(callbacks.size).toBe(0);
  });

  it('moves the playhead without rendering the player again between seconds and score bars', async () => {
    const render = vi.fn();
    let tick!: FrameRequestCallback;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { tick = callback; return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    await act(async () => root.render(<Profiler id="player" onRender={render}><SamplePlayer /></Profiler>));
    mockRecording();
    await mediaEvent('loadedmetadata');
    await clickPlay();
    audio.currentTime = 1.1;
    await mediaEvent('timeupdate');
    await mediaEvent('playing');
    await act(async () => tick(0));
    const timeline = container.querySelector<HTMLElement>('.sample-timeline')!;
    const progress = () => parseFloat(timeline.style.getPropertyValue('--sample-progress'));
    const bar = () => container.querySelector('.sample-paper [aria-current]')?.getAttribute('aria-label');
    expect(container.querySelector('.sample-time strong')?.textContent).toBe('0:01');
    expect(bar()).toBe('从第 1 小节播放');
    render.mockClear();
    for (const time of [1.2, 1.4, 1.6]) {
      audio.currentTime = time;
      await act(async () => tick(time * 1000));
      await mediaEvent('timeupdate');
      expect(progress()).toBeCloseTo(time / demo.duration * 100);
    }
    expect(render).not.toHaveBeenCalled();
    audio.currentTime = 1.67;
    await act(async () => tick(1670));
    expect(bar()).toBe('从第 2 小节播放');
    audio.currentTime = 1.72;
    await mediaEvent('timeupdate');
    expect(render).toHaveBeenCalledOnce();
    // A later frame may arrive before React commits the new second.
    await act(async () => {
      audio.currentTime = 2.02;
      tick(2020);
      audio.currentTime = 2.06;
      tick(2060);
    });
    expect(container.querySelector('.sample-time strong')?.textContent).toBe('0:02');
    expect(progress()).toBeCloseTo(2.06 / demo.duration * 100, 5);
    audio.currentTime = 2.38;
    await clickPlay();
    expect(container.querySelector<HTMLInputElement>('.sample-progress')?.valueAsNumber).toBe(2.38);
    expect(progress()).toBeCloseTo(2.38 / demo.duration * 100);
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
