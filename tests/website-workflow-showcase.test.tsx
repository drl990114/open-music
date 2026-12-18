// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkflowShowcase } from '../apps/website/src/components/workflow-showcase';

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<WorkflowShowcase />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.history.replaceState(null, '', window.location.pathname);
  vi.unstubAllGlobals();
});

it('opens the comparison from a shared fragment, its repeated link and browser history', async () => {
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  window.history.replaceState(null, '', '#workflow-compare');
  await act(async () => root.render(<WorkflowShowcase key="direct" />));
  await act(async () => frame!(0));
  expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(tabs()[2]);
  expect(visiblePanel().querySelector('[data-audition]')?.getAttribute('data-audition')).toBe('idle');
  await key(tabs()[2]!, 'Home');

  const link = document.createElement('a');
  link.href = '#workflow-compare';
  container.prepend(link);
  await act(async () => link.click());
  await act(async () => frame!(0));
  expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');

  window.history.replaceState(null, '', '#workflow');
  await act(async () => window.dispatchEvent(new HashChangeEvent('hashchange')));
  expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true');
});

it('links directly to both native audio excerpts and their annotated scores without scripting', () => {
  const html = renderToStaticMarkup(<WorkflowShowcase locale="en" />);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const target = doc.getElementById('workflow-compare')!;
  const recordings = [...target.querySelectorAll('noscript audio[controls]')];
  expect(recordings.map(audio => audio.getAttribute('aria-label'))).toEqual(['Original', 'Candidate']);
  for (const recording of recordings) {
    const take = recording.parentElement!;
    const [losslessLoop, fullTake] = [...recording.querySelectorAll('source')];
    expect(losslessLoop?.type).toBe('audio/flac');
    expect(losslessLoop?.getAttribute('src')).toMatch(/-loop\.flac$/);
    expect(fullTake?.getAttribute('src')).toMatch(/\.wav#t=2\.5,7\.5$/);
    expect(take.querySelector('a')?.getAttribute('href')).toBe(losslessLoop?.getAttribute('src'));
    expect(take.querySelectorAll('details [data-changed-beat]')).toHaveLength(4);
  }
});

function tabs() {
  return [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
}

function visiblePanel() {
  return container.querySelector<HTMLElement>('[role="tabpanel"]:not([inert])')!;
}

async function key(button: HTMLButtonElement, name: string) {
  await act(async () => button.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })));
}

it('switches through the workflow with arrows, Home and End and preserves tab focus', async () => {
  const [compose, edit, compare] = tabs();
  compose!.focus();
  expect(visiblePanel().textContent).toContain('试听模型起草的多轨曲谱');
  await key(compose!, 'ArrowRight');
  expect(document.activeElement).toBe(edit);
  expect(edit?.getAttribute('aria-selected')).toBe('true');
  expect(visiblePanel().textContent).toContain('吉他 · 第 2–3 小节');
  expect(visiblePanel().id).toBe(edit?.getAttribute('aria-controls'));
  const inactive = [...container.querySelectorAll<HTMLElement>('[role="tabpanel"][inert]')];
  expect(inactive).toHaveLength(2);
  expect(inactive.map(panel => panel.tabIndex)).toEqual([-1, -1]);
  expect(inactive.every(panel => panel.querySelector('ellipse') === null)).toBe(true);
  expect(visiblePanel().querySelector('[data-animate]')).toBeNull();
  await key(edit!, 'End');
  expect(document.activeElement).toBe(compare);
  await key(compare!, 'ArrowRight');
  expect(document.activeElement).toBe(compose);
  await key(compose!, 'ArrowLeft');
  expect(document.activeElement).toBe(compare);
  await key(compare!, 'Home');
  expect(document.activeElement).toBe(compose);
  expect(tabs().map(tab => tab.tabIndex)).toEqual([0, -1, -1]);
});

it('navigates the vertical desktop steps with up and down even with reduced motion', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(min-width: 901px)', addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  await act(async () => root.render(<WorkflowShowcase key="wide" />));
  expect(container.querySelector('[role="tablist"]')?.getAttribute('aria-orientation')).toBe('vertical');
  const [compose, edit, compare] = tabs();
  await key(compose!, 'ArrowDown');
  expect(document.activeElement).toBe(edit);
  await key(edit!, 'ArrowDown');
  expect(document.activeElement).toBe(compare);
  await key(compare!, 'ArrowUp');
  expect(document.activeElement).toBe(edit);
  expect(document.getElementById(edit!.getAttribute('aria-describedby')!)?.textContent).toBeTruthy();
});

it('shows the difference between the original notes and candidate without editing the original', async () => {
  await act(async () => tabs()[2]!.click());
  const panel = visiblePanel();
  const revisions = [...panel.querySelectorAll<HTMLButtonElement>('[aria-pressed]')];
  const guitarClip = panel.querySelector('[data-part="lead"]')!;
  const bassClip = panel.querySelector('[data-part="bass"]')!;
  expect(guitarClip.querySelectorAll('[data-selected]')).toHaveLength(2);
  expect(bassClip.querySelector('[data-selected]')).toBeNull();
  expect(revisions.map(button => button.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  expect(panel.querySelectorAll('ellipse')).toHaveLength(12);
  const changes = () => [...panel.querySelectorAll('[data-changed-beat]')].map(beat => beat.getAttribute('data-changed-beat'));
  expect(changes()).toEqual(['2', '4', '2', '4']);
  expect(guitarClip.querySelectorAll('[data-rest]')).toHaveLength(4);
  expect([...panel.querySelectorAll('[data-revision] svg')].map(measure => measure.querySelectorAll('[data-rest]').length)).toEqual([0, 2, 2, 0]);
  expect(panel.querySelector('[role="status"]')?.textContent).toContain('4 处休止');
  await act(async () => revisions[0]!.click());
  expect(revisions.map(button => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  expect(panel.querySelectorAll('ellipse')).toHaveLength(16);
  expect(changes()).toEqual(['2', '4', '2', '4']);
  expect(guitarClip.querySelector('[data-rest]')).toBeNull();
  expect(panel.querySelector('[role="status"]')?.textContent).toContain('8 个音符');
  await act(async () => revisions[1]!.click());
  expect(panel.querySelectorAll('ellipse')).toHaveLength(12);
});

it('translates workflow controls while preserving the selected comparison', async () => {
  await act(async () => tabs()[2]!.click());
  await act(async () => root.render(<WorkflowShowcase locale="en" />));
  expect(container.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Composition workflow');
  expect(tabs().map(tab => tab.getAttribute('aria-label'))).toEqual(['Compose', 'Revise', 'Compare']);
  expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
  const comparison = visiblePanel().querySelector('[aria-label="Compare score versions"]');
  expect(comparison?.querySelector('[aria-pressed="true"]')?.textContent).toBe('Candidate');
  await act(async () => tabs()[1]!.click());
  expect(visiblePanel().textContent).toContain('Guitar · Bars 2–3');
});

it('follows scroll chapters in both directions without replacing focused controls or resetting the compared version', async () => {
  // Set up deterministic desktop layout and frame scheduling before mounting.
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const media = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', () => media);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => { frames.delete(frame); });
  await act(async () => root.render(<WorkflowShowcase key="desktop" />));
  expect(container.querySelector('[role="tablist"]')?.getAttribute('aria-orientation')).toBe('vertical');
  const rail = container.querySelector('[data-story-markers]')!;
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ top: 80, bottom: 900 } as DOMRect);
  const markers = Array.from(rail.children);
  async function flushFrame() {
    await act(async () => {
      for (const [frame, callback] of frames) {
        frames.delete(frame);
        callback(0);
      }
    });
  }
  async function scrollTo(index: number) {
    markers.forEach((marker, chapter) => {
      vi.spyOn(marker, 'getBoundingClientRect').mockReturnValue({ top: 80 + (chapter - index) * 400 } as DOMRect);
    });
    window.dispatchEvent(new Event('scroll'));
    await flushFrame();
    window.dispatchEvent(new Event('scrollend'));
  }

  await scrollTo(0);
  // A manual choice during momentum survives that gesture, even if it crosses another marker.
  window.dispatchEvent(new Event('scroll'));
  await act(async () => tabs()[1]!.click());
  await scrollTo(2);
  expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true');
  await scrollTo(0);
  expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true');

  await act(async () => tabs()[2]!.click());
  expect(container.querySelector('[role=tab][aria-selected=true]')?.getAttribute('aria-label')).toBe('比较与采用');
  await scrollTo(1);
  expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
  await scrollTo(2);
  await scrollTo(1);
  expect(visiblePanel().textContent).toContain('吉他 · 第 2–3 小节');
  expect(container.querySelector('[role=tab][aria-selected=true]')?.getAttribute('aria-label')).toBe('选段修改');
  await scrollTo(2);
  const original = visiblePanel().querySelector<HTMLButtonElement>('[aria-pressed=false]')!;
  original.focus();
  await act(async () => original.click());
  await scrollTo(1);
  expect(document.activeElement).toBe(original);
  expect(visiblePanel().querySelectorAll('ellipse')).toHaveLength(16);

  original.blur();
  await flushFrame();
  expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true');
  await scrollTo(0);
  expect(visiblePanel().textContent).toContain('试听模型起草的多轨曲谱');
  await scrollTo(2);
  expect(visiblePanel().querySelectorAll('ellipse')).toHaveLength(16);

  media.matches = false;
  await act(async () => media.addEventListener.mock.calls[0]?.[1]());
  expect(container.querySelector('[data-scroll-story]')).toBeNull();
  await scrollTo(0);
  expect(visiblePanel().querySelectorAll('ellipse')).toHaveLength(16);
  await act(async () => tabs()[0]!.click());
  expect(visiblePanel().textContent).toContain('试听模型起草的多轨曲谱');
});

it('discards a cancelled audition while its recordings load, then plays the current take on retry', async () => {
  let observeVisibility!: (entries: { isIntersecting: boolean }[]) => void;
  const observePanel = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof observeVisibility) { observeVisibility = callback; }
    observe = observePanel;
    disconnect() {}
  });
  const starts: ReturnType<typeof vi.fn>[] = [];
  const gains: ReturnType<typeof vi.fn>[] = [];
  const decode = vi.fn().mockResolvedValue({ duration: 10 });
  const close = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('AudioContext', class {
    currentTime = 0;
    resume = vi.fn().mockResolvedValue(undefined);
    close = close;
    decodeAudioData = decode;
    createGain() {
      const setTargetAtTime = vi.fn();
      gains.push(setTargetAtTime);
      return { gain: { setTargetAtTime, cancelScheduledValues: vi.fn() }, connect: vi.fn() };
    }
    createBufferSource() {
      const start = vi.fn();
      starts.push(start);
      return { start, stop: vi.fn(), connect: (gain: GainNode) => gain };
    }
  });
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const signals: AbortSignal[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    signals.push(init.signal!);
    await wait;
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) };
  }));
  await act(async () => tabs()[2]!.click());
  const playback = visiblePanel().querySelector<HTMLButtonElement>('[data-audition]')!;
  await act(async () => playback.click());
  expect(playback.dataset.audition).toBe('loading');
  await act(async () => playback.click());
  expect(signals).toHaveLength(2);
  expect(signals.every(signal => signal.aborted)).toBe(true);
  await act(async () => finish());
  expect(playback.dataset.audition).toBe('idle');
  expect(starts).toHaveLength(0);
  await act(async () => visiblePanel().querySelector<HTMLButtonElement>('[aria-pressed="false"]')!.click());
  await act(async () => playback.click());
  expect(playback.dataset.audition).toBe('playing');
  expect(starts).toHaveLength(2);
  expect(gains[0]).toHaveBeenCalledWith(1, .015, .004);
  expect(observePanel).toHaveBeenCalledWith(visiblePanel());
  await act(async () => observeVisibility([{ isIntersecting: true }]));
  expect(playback.dataset.audition).toBe('playing');
  await act(async () => observeVisibility([{ isIntersecting: false }]));
  expect(playback.dataset.audition).toBe('idle');
  await act(async () => tabs()[0]!.click());
  expect(close).toHaveBeenCalledTimes(2);
});
