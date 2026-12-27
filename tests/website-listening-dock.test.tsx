// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ListeningDock } from '../apps/website/src/components/listening-dock';
import { auditionStarted } from '../apps/website/src/lib/media-events';

const route = vi.hoisted(() => ({ path: '/en' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.path }));

let host: HTMLDivElement;
let root: Root;
let audio: HTMLAudioElement;
let control: HTMLButtonElement;
let observed: Set<Element>;
let notifyVisibility: (visible: boolean, target?: Element) => void;
let paused: boolean;
const dock = () => host.querySelector<HTMLElement>('[data-listening-dock]');

function Page({ locale = 'en' }: { locale?: 'en' | 'zh-CN' }) {
  return <>
    <button type="button" id="full-player">Play concert</button>
    <audio src="/concert.mp3" data-recording-title="Concert" data-recording-artwork="/cover.webp" data-recording-control="full-player" />
    <ListeningDock locale={locale} />
  </>;
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  observed = new Set();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: { isIntersecting: boolean; target: Element }[]) => void) {
      notifyVisibility = (visible, target = control) => callback([{ isIntersecting: visible, target }]);
    }
    observe(target: Element) { observed.add(target); }
    disconnect() {}
  });
  route.path = '/en';
  paused = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Page />));
  control = host.querySelector('button')!;
  control.scrollIntoView = vi.fn();
  audio = host.querySelector('audio')!;
  Object.defineProperties(audio, {
    paused: { get: () => paused },
    duration: { configurable: true, value: 112 },
    pause: { value: vi.fn(() => { paused = true; audio.dispatchEvent(new Event('pause')); }) },
    play: { value: vi.fn(async () => { paused = false; audio.dispatchEvent(new Event('play')); }) },
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function playOffscreen() {
  await act(() => audio.play());
  await act(() => notifyVisibility(false));
}

const progress = () => dock()!.querySelector<HTMLInputElement>('input[type="range"]')!;
function key(name: string, options: KeyboardEventInit = {}) {
  return act(async () => {
    progress().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options }));
  });
}
function pointer(type: string, pointerId = 3) {
  return act(async () => {
    progress().dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true }), { pointerId, isPrimary: true }));
  });
}
function move(value: number) {
  return act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(progress(), String(value));
    progress().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('restores the real position on a rejected seek and keeps the slider ready to retry', async () => {
  audio.currentTime = 14;
  await playOffscreen();
  progress().focus();
  vi.spyOn(audio, 'currentTime', 'set').mockImplementationOnce(() => { throw new DOMException('seek'); });
  await pointer('pointerdown');
  await move(60);
  await pointer('pointerup');
  expect(progress().value).toBe('14');
  expect(dock()!.querySelector('[role="status"]')?.textContent).toContain('seek');
  expect(document.activeElement).toBe(progress());
  await key('ArrowRight');
  expect(audio.currentTime).toBe(19);
  expect(dock()!.querySelector('[role="status"]')).toBeNull();
});

it('seeks the current recording in place without scrolling, resuming or creating a second media element', async () => {
  audio.currentTime = 49;
  await playOffscreen();
  expect(progress()?.getAttribute('aria-label')).toBe('Playback position · Concert');
  expect(progress().getAttribute('aria-valuetext')).toBe('0:49 of 1:52');
  progress().focus();
  audio.currentTime = 49.25;
  await key('ArrowLeft');
  expect(audio.currentTime).toBe(44.25);
  await key('PageUp');
  expect(audio.currentTime).toBe(54.25);
  await key('Home');
  expect(audio.currentTime).toBe(0);
  await key('ArrowLeft');
  expect(audio.currentTime).toBe(0);
  await key('End');
  expect(audio.currentTime).toBe(112);
  await act(() => dock()!.querySelector<HTMLButtonElement>('[aria-label="Pause · Concert"]')!.click());
  await move(20.5);
  expect(audio.currentTime).toBe(20.5);
  expect(audio.paused).toBe(true);
  expect(audio.play).toHaveBeenCalledOnce();
  expect(host.querySelectorAll('audio')).toHaveLength(1);
  expect(document.activeElement).toBe(progress());
  expect(control.scrollIntoView).not.toHaveBeenCalled();
  await act(() => root.render(<Page locale="zh-CN" />));
  expect(progress().getAttribute('aria-label')).toBe('试听进度 · Concert');
  expect(progress().getAttribute('aria-valuetext')).toBe('0:20，共 1:52');
});

it('previews dragging, ignores other pointers, seeks once on release and lets Escape cancel before closing', async () => {
  let clock = 8;
  const seek = vi.fn((value: number) => { clock = value; });
  Object.defineProperty(audio, 'currentTime', { get: () => clock, set: seek });
  await playOffscreen();
  expect(progress()).toBeTruthy();
  control.focus();
  progress().focus();
  await pointer('pointerdown');
  await move(75.5);
  await pointer('pointerup', 7);
  await key('End');
  await key('ArrowLeft');
  clock = 9;
  await act(() => { audio.dispatchEvent(new Event('timeupdate')); });
  expect(progress().valueAsNumber).toBe(75.5);
  expect(dock()?.textContent).toContain('1:15');
  expect(seek).not.toHaveBeenCalled();
  await pointer('pointerup');
  expect(seek).toHaveBeenCalledExactlyOnceWith(75.5);
  await pointer('pointerdown');
  await move(32);
  await key('Escape');
  for (const init of [{ repeat: true }, { keyCode: 229 }, { isComposing: true }]) {
    await act(() => { progress().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...init })); });
  }
  expect(audio.paused).toBe(false);
  expect(progress().valueAsNumber).toBe(75.5);
  await move(36);
  await pointer('pointerup');
  expect(seek).toHaveBeenCalledOnce();
  await key('Escape');
  expect(audio.paused).toBe(true);
  expect(dock()).toBeNull();
  expect(document.activeElement).toBe(control);
});

it('handles Escape when the native slider leaves focus on the page during a drag', async () => {
  audio.currentTime = 8;
  await playOffscreen();
  host.tabIndex = -1;
  host.focus();
  await pointer('pointerdown');
  await move(75);
  const escape = (options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...options });
    document.activeElement!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  for (const options of [{ isComposing: true }, { keyCode: 229 }, { metaKey: true }]) {
    expect(escape(options)).toBe(false);
  }
  expect(progress().valueAsNumber).toBe(75);
  await act(() => { expect(escape()).toBe(true); });
  await move(87);
  await pointer('pointerup');
  expect(progress().valueAsNumber).toBe(8);
  expect(audio.currentTime).toBe(8);
  expect(escape()).toBe(false);
});

it('commits the first drag after keyboard seeking even when WebKit focuses a parent on mousedown', async () => {
  await playOffscreen();
  host.tabIndex = -1;
  progress().focus();
  await key('ArrowRight');
  expect(audio.currentTime).toBe(5);
  await pointer('pointerdown');
  await move(11);
  await act(() => host.focus());
  await move(52);
  expect(audio.currentTime).toBe(5);
  await pointer('pointerup');
  expect(audio.currentTime).toBe(52);

  progress().focus();
  await pointer('pointerdown');
  await move(81);
  await act(() => control.focus());
  await pointer('pointerup');
  expect(audio.currentTime).toBe(52);
});

it('keeps the current position, controls and focus available to retry a rejected resume', async () => {
  audio.currentTime = 14;
  await playOffscreen();
  const toggle = dock()!.querySelector<HTMLButtonElement>('[aria-label="Pause · Concert"]')!;
  toggle.focus();
  await act(() => toggle.click());
  vi.mocked(audio.play).mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'));
  await act(async () => toggle.click());
  expect(dock()?.querySelector('[role="status"]')?.textContent).toContain('Retry');
  expect(document.activeElement).toBe(toggle);
  expect(toggle.getAttribute('aria-label')).toBe('Retry playback · Concert');
  await move(31);
  await act(async () => toggle.click());
  expect(audio.paused).toBe(false);
  expect(audio.currentTime).toBe(31);
  expect(toggle.getAttribute('aria-label')).toBe('Pause · Concert');
  expect(dock()?.textContent).not.toContain('Retry');
});

it('ignores a late resume failure after the same recording was paused again', async () => {
  await playOffscreen();
  const toggle = dock()!.querySelector<HTMLButtonElement>('[aria-label="Pause · Concert"]')!;
  await act(() => toggle.click());
  let reject!: (error: Error) => void;
  vi.mocked(audio.play).mockImplementationOnce(() => {
    paused = false;
    audio.dispatchEvent(new Event('play'));
    return new Promise((_, fail) => { reject = fail; });
  });
  await act(() => toggle.click());
  await act(() => toggle.click());
  await act(async () => { reject(new DOMException('paused', 'AbortError')); });
  expect(dock()?.querySelector('[aria-label="Resume playback · Concert"]')).toBe(toggle);
  expect(dock()?.textContent).not.toContain('Retry');
  expect(audio.paused).toBe(true);
});

it('waits for finite metadata and drops a pending seek if the source or duration changes', async () => {
  Object.defineProperty(audio, 'duration', { configurable: true, value: Infinity });
  await playOffscreen();
  expect(progress()?.disabled).toBe(true);
  expect(dock()?.textContent).not.toMatch(/NaN|Infinity/);
  async function duration(value: number) {
    Object.defineProperty(audio, 'duration', { configurable: true, value });
    await act(() => { audio.dispatchEvent(new Event('durationchange')); });
  }
  await duration(120.5);
  expect(progress().disabled).toBe(false);
  expect(progress().max).toBe('120.5');
  audio.currentTime = 80;
  await pointer('pointerdown');
  await move(90);
  await duration(60);
  expect(progress().value).toBe('60');
  expect(progress().getAttribute('aria-valuetext')).toBe('1:00 of 1:00');
  await pointer('pointerup');
  expect(audio.currentTime).toBe(80);
  audio.currentTime = 0;
  await duration(120.5);
  await pointer('pointerdown');
  await move(98);
  await duration(Number.NaN);
  expect(progress().disabled).toBe(true);
  await duration(42);
  await pointer('pointerup');
  expect(audio.currentTime).toBe(0);
  await pointer('pointerdown');
  await move(10);
  await act(() => { audio.dispatchEvent(new Event('emptied')); });
  expect(dock()).toBeNull();
  expect(audio.currentTime).toBe(0);
});

it('controls the same full recording only while its original control is offscreen', async () => {
  expect(dock()).toBeNull();
  await act(() => audio.play());
  await act(() => notifyVisibility(true));
  expect(dock()).toBeNull();
  await act(() => notifyVisibility(false));
  audio.currentTime = 49;
  await act(() => { audio.dispatchEvent(new Event('timeupdate')); });
  expect(dock()?.textContent).toContain('0:49 / 1:52');
  await act(() => dock()!.querySelector<HTMLButtonElement>('[aria-label="Pause · Concert"]')!.click());
  expect(audio.paused).toBe(true);
  await act(() => dock()!.querySelector<HTMLButtonElement>('[aria-label="Resume playback · Concert"]')!.click());
  expect(audio.paused).toBe(false);
  expect(audio.currentTime).toBe(49);
  expect(host.querySelectorAll('audio')).toHaveLength(1);
  await act(() => dock()!.querySelector<HTMLButtonElement>('[aria-label="Concert · Return to player"]')!.click());
  expect(document.activeElement).toBe(control);
  await act(() => notifyVisibility(true));
  expect(dock()).toBeNull();
  expect(audio.paused).toBe(false);
});

it('restores keyboard focus and stops the recording when dismissed with Escape', async () => {
  await playOffscreen();
  control.focus();
  const close = dock()!.querySelector<HTMLButtonElement>('[aria-label="Close and stop playback"]')!;
  close.focus();
  await act(() => { close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(document.activeElement).toBe(control);
  expect(audio.paused).toBe(true);
  expect(dock()).toBeNull();
});

it.each(['ended', 'error', 'emptied', 'pause'])('returns a dock user to their reading position on %s', async event => {
  await playOffscreen();
  const footerLink = document.createElement('a');
  footerLink.href = '#top';
  host.prepend(footerLink);
  footerLink.focus();
  dock()!.querySelector('button')!.focus();
  paused = true;
  await act(() => { audio.dispatchEvent(new Event(event)); });
  expect(dock()).toBeNull();
  expect(document.activeElement).toBe(footerLink);
  expect(control.scrollIntoView).not.toHaveBeenCalled();
});

it('moves dock focus to the original control when it becomes visible, and preserves focus outside', async () => {
  const other = document.createElement('button');
  host.prepend(other);
  await playOffscreen();
  other.focus();
  dock()!.querySelector('button')!.focus();
  await act(() => notifyVisibility(true));
  expect(document.activeElement).toBe(control);
  await act(() => notifyVisibility(false));
  dock()!.querySelector('button')!.focus();
  other.focus();
  await act(() => { audio.dispatchEvent(new Event('ended')); });
  expect(document.activeElement).toBe(other);
});

it('falls back to the original player if the dock entry point has been removed', async () => {
  await playOffscreen();
  const formerLink = document.createElement('button');
  host.prepend(formerLink);
  formerLink.focus();
  dock()!.querySelector('button')!.focus();
  formerLink.remove();
  await act(() => { audio.dispatchEvent(new Event('ended')); });
  expect(document.activeElement).toBe(control);
});

it('preserves the new playback control when a different recording starts', async () => {
  await playOffscreen();
  control.focus();
  dock()!.querySelector('button')!.focus();
  const trigger = document.createElement('button');
  const next = document.createElement('audio');
  Object.defineProperties(next, { paused: { value: false }, pause: { value: vi.fn() } });
  host.prepend(trigger, next);
  trigger.focus();
  await act(() => { next.dispatchEvent(new Event('play')); });
  expect(dock()).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('keeps a new recording active if resuming the previous dock fails late', async () => {
  await playOffscreen();
  await act(() => dock()!.querySelector<HTMLButtonElement>('[aria-label="Pause · Concert"]')!.click());
  let rejectResume!: (error: Error) => void;
  vi.mocked(audio.play).mockImplementationOnce(() => new Promise((_, reject) => { rejectResume = reject; }));
  await act(() => dock()!.querySelector<HTMLButtonElement>('[aria-label="Resume playback · Concert"]')!.click());
  const next = document.createElement('audio');
  next.src = '/encore.mp3';
  next.dataset.recordingTitle = 'Encore';
  next.dataset.recordingArtwork = '/cover.webp';
  next.dataset.recordingControl = control.id;
  Object.defineProperties(next, { paused: { value: false }, pause: { value: vi.fn() } });
  host.prepend(next);
  control.focus();
  await act(() => { next.dispatchEvent(new Event('play')); });
  await act(() => notifyVisibility(false));
  await act(async () => { rejectResume(new Error('old recording interrupted')); });
  expect(dock()?.textContent).toContain('Encore');
  expect(document.activeElement).toBe(control);
  expect(control.scrollIntoView).not.toHaveBeenCalled();
});

it('exposes the actual recording to native media controls until it ends or another sound starts', async () => {
  const session = { metadata: null as MediaMetadataInit | null };
  vi.stubGlobal('MediaMetadata', class { constructor(values: MediaMetadataInit) { Object.assign(this, values); } });
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session });
  try {
    await act(() => audio.play());
    expect(session.metadata).toMatchObject({ title: 'Concert', artist: 'OpenMusic', artwork: [{ src: '/cover.webp' }] });
    await act(() => audio.pause());
    expect(session.metadata?.title).toBe('Concert');
    await act(() => { audio.dispatchEvent(new Event('ended')); });
    expect(session.metadata).toBeNull();
    await act(() => audio.play());
    await act(() => { document.dispatchEvent(new Event(auditionStarted)); });
    expect(session.metadata).toBeNull();
  } finally {
    Reflect.deleteProperty(navigator, 'mediaSession');
  }
});

it('releases paused dock controls on return, on another audition, and on navigation', async () => {
  await playOffscreen();
  await act(() => dock()!.querySelector<HTMLButtonElement>('[aria-label="Pause · Concert"]')!.click());
  await act(() => notifyVisibility(true));
  await act(() => notifyVisibility(false));
  expect(dock()).toBeNull();

  await playOffscreen();
  await act(() => { document.dispatchEvent(new Event(auditionStarted)); });
  await act(() => notifyVisibility(false));
  expect(dock()).toBeNull();

  await playOffscreen();
  route.path = '/en/works';
  await act(() => root.render(<Page />));
  await act(() => notifyVisibility(false));
  expect(dock()).toBeNull();
});

it('keeps the dock hidden whenever either control for the same recording is visible', async () => {
  const hero = document.createElement('a');
  hero.dataset.recordingFor = control.id;
  host.prepend(hero);
  await act(() => audio.play());
  expect(observed).toEqual(new Set([control, hero]));
  await act(() => notifyVisibility(true, hero));
  await act(() => notifyVisibility(false, control));
  expect(dock()).toBeNull();
  await act(() => notifyVisibility(true, control));
  await act(() => notifyVisibility(false, hero));
  expect(dock()).toBeNull();
  await act(() => notifyVisibility(false, control));
  expect(dock()).not.toBeNull();
});
