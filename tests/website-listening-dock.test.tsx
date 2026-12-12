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

function Page() {
  return <>
    <button type="button" id="full-player">Play concert</button>
    <audio src="/concert.mp3" data-recording-title="Concert" data-recording-artwork="/cover.webp" data-recording-control="full-player" />
    <ListeningDock locale="en" />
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
    duration: { value: 112 },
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
