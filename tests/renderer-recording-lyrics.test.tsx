// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PlayerRecordingPlayback } from '@local-score/player-ui';
import type { MusicLyricLine } from '../apps/desktop/src/shared/contracts';
import { RecordingLyrics } from '../apps/desktop/src/renderer/RecordingLyrics';

const original = '[Verse]\n晚风穿过空站台\n一盏路灯等我来';
const projectId = 'project';
const assetId = 'recording';
const t = (_zh: string, en: string) => en;

let container: HTMLDivElement;
let root: Root;
let invoke: ReturnType<typeof vi.fn>;
let listeners: Set<() => void>;
let state: ReturnType<PlayerRecordingPlayback['getState']>;
let recording: PlayerRecordingPlayback;
const advance = (position: number) => {
  state = { ...state, position };
  listeners.forEach(listener => listener());
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  listeners = new Set();
  state = { available: true, mode: 'recording', playing: true, loading: false, position: 0, duration: 55000 };
  recording = {
    getState: () => state,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    select: vi.fn(), play: vi.fn(async () => {}), pause: vi.fn(), seek: vi.fn(async position => advance(position)),
  };
  invoke = vi.fn(async (method, input) => method === 'music.lyrics.save' ? { lyrics: original, lines: input.lines } : { lyrics: original });
  vi.stubGlobal('openMusic', { invoke });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<RecordingLyrics projectId={projectId} assetId={assetId} recording={recording} t={t} />));
}

function button(label: string) {
  const match = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.trim() === label);
  expect(match, label).toBeDefined();
  return match!;
}

async function click(label: string) { await act(async () => button(label).click()); }
const activeLine = () => container.querySelector('[aria-current="true"]')?.textContent;
const timeInputs = () => [...container.querySelectorAll<HTMLInputElement>('input[type="number"]')];

it('follows only timed audio inside a line, permits manual scrolling, and seeks through the existing recording', async () => {
  const lines: MusicLyricLine[] = [
    { text: '晚风穿过空站台', startMs: 5000, endMs: 6500 },
    { text: '一盏路灯等我来', startMs: 9000, endMs: 11000 },
  ];
  invoke.mockResolvedValueOnce({ lyrics: original, lines });
  await render();
  expect(activeLine()).toBeUndefined();
  const viewport = container.querySelector<HTMLDivElement>('.om-recording-lyrics-viewport')!;
  const first = viewport.querySelector('li')!;
  const scrollTo = vi.fn();
  Object.defineProperties(viewport, { clientHeight: { value: 100 }, scrollHeight: { value: 400 } });
  Object.defineProperty(viewport, 'scrollTo', { value: scrollTo });
  Object.defineProperty(first, 'offsetHeight', { value: 40 });
  vi.spyOn(first, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 130 - viewport.scrollTop, 100, 40));
  await act(async () => advance(5000));
  expect(activeLine()).toBe(lines[0].text);
  expect(scrollTo).toHaveBeenCalledWith({ top: 100, behavior: 'smooth' });
  for (const position of [30, 99, 100]) {
    viewport.scrollTop = position;
    await act(async () => viewport.dispatchEvent(new Event('scroll')));
    expect(container.textContent).not.toContain('Return to current line');
  }
  viewport.scrollTop = 20;
  await act(async () => viewport.dispatchEvent(new Event('scroll')));
  expect(button('Return to current line')).toBeDefined();
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
  await click('Return to current line');
  expect(viewport.scrollTop).toBe(100);
  expect(container.textContent).not.toContain('Return to current line');
  await act(async () => advance(6500));
  expect(activeLine()).toBeUndefined();
  await click(lines[1].text);
  expect(recording.seek).toHaveBeenCalledExactlyOnceWith(9000);
  expect(recording.play).not.toHaveBeenCalled();
  expect(activeLine()).toBe(lines[1].text);
  await act(async () => advance(11000));
  expect(activeLine()).toBeUndefined();
});

it('preserves untimed text and edits start/end at actual playback time without changing the saved draft on cancel', async () => {
  await render();
  expect(container.textContent).toContain('These lyrics have no timestamps yet.');
  expect(activeLine()).toBeUndefined();
  await click('Edit timing');
  await act(async () => advance(11111));
  await click('Mark start');
  await act(async () => advance(12222));
  await click('Mark end');
  expect(timeInputs().map(input => input.value)).toEqual(['11.111', '12.222']);
  await click('Cancel');
  expect(invoke.mock.calls).toEqual([['music.lyrics.get', { projectId, assetId }]]);
  await click('Edit timing');
  expect(timeInputs().map(input => input.value)).toEqual(['', '']);
  await act(async () => advance(15000));
  await click('Mark start');
  await act(async () => advance(16000));
  await click('Mark end');
  await click('Save timing');
  expect(invoke).toHaveBeenLastCalledWith('music.lyrics.save', { projectId, assetId, lines: [
    { text: '晚风穿过空站台', startMs: 15000, endMs: 16000 }, { text: '一盏路灯等我来' },
  ] });
  await act(async () => advance(15500));
  expect(activeLine()).toBe('晚风穿过空站台');
  await click('Edit timing');
  await click('Clear line timing');
  await click('Save timing');
  expect(container.textContent).toContain('These lyrics have no timestamps yet.');
});

it('imports LRC into a reversible draft and rejects oversized files before reading them', async () => {
  await render();
  const importFile = async (file: File) => {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  };
  const oversized = new File([new Uint8Array(128 * 1024 + 1)], 'large.lrc');
  const readLarge = vi.fn();
  Object.defineProperty(oversized, 'text', { value: readLarge });
  await importFile(oversized);
  expect(readLarge).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('128 KiB');
  const text = '[00:05.10]第一句\n[00:07.50]第二句';
  const file = new File([text], 'lyrics.lrc');
  Object.defineProperty(file, 'text', { value: async () => text });
  await importFile(file);
  expect(timeInputs()[0].value).toBe('5.1');
  await click('Cancel');
  expect(container.textContent).toContain('晚风穿过空站台');
  await importFile(file);
  await click('Save timing');
  expect(invoke).toHaveBeenLastCalledWith('music.lyrics.save', { projectId, assetId, lines: [
    { text: '第一句', startMs: 5100 }, { text: '第二句', startMs: 7500 },
  ] });
});
