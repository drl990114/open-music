// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { Workspace } from '../apps/desktop/src/renderer/Workspace';
import { BOOKMARK_LIMIT, readScoreBookmarks } from '../apps/desktop/src/renderer/workspace/score-bookmarks';
import type { ProjectDetail } from '../apps/desktop/src/shared/contracts';
import { createDocument } from '../packages/engine/src/core/identity';
import type { AudioEnvelope, AudioResponse, PlaybackRequest } from '../packages/engine/src/independent/audio-protocol';
import { compilePerformance } from '../packages/engine/src/independent/performance';
import { scoreFixture } from './score-fixture';

// Keep the desktop, player, notation and performance timeline together. Only
// the device boundary is silent, so the assertions inspect playback requests.
const starts: PlaybackRequest[] = [];
class SilentWorker extends EventTarget {
  postMessage({ id, request }: AudioEnvelope) {
    let result: AudioResponse = null;
    if (request.type === 'compile') result = {
      type: 'compiled', session: request.session, revision: request.revision, plan: compilePerformance(request.song!),
    };
    if (request.type === 'start') starts.push(request.playback);
    if (request.type === 'render') result = {
      left: new Float32Array(request.frames), right: new Float32Array(request.frames),
      finished: false, songPosition: 0, countInMilliseconds: 0,
    };
    this.dispatchEvent(new MessageEvent('message', { data: { id, result } }));
  }
  terminate() {}
}
vi.mock('@local-score/player-ui/independent-assets', async importOriginal => {
  const assets = await importOriginal<typeof import('@local-score/player-ui/independent-assets')>();
  return { createIndependentPlayerAssets: (url: string) => ({
    ...assets.createIndependentPlayerAssets(url), createPerformanceWorker: () => new SilentWorker(),
  }) };
});
vi.mock('@local-score/engine/independent/worklets/playback?worker&url', () => ({ default: '/test-worklet' }));

afterEach(() => {
  starts.length = 0;
  localStorage.clear();
  vi.unstubAllGlobals();
});

function practiceWorkspace(language: 'en' | 'zh-CN', measureCount?: number) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  const addModule = vi.fn(async () => {});
  vi.stubGlobal('AudioContext', class {
    sampleRate = 48000;
    audioWorklet = { addModule };
    async resume() {}
    async close() {}
  });
  vi.stubGlobal('AudioWorkletNode', class {
    port = { postMessage() {}, close() {} };
    connect() {}
    disconnect() {}
  });
  const invoke = vi.fn(async () => []);
  vi.stubGlobal('openMusic', { invoke, subscribe: () => () => {} });
  const fixture = scoreFixture();
  const part = fixture.parts[0];
  if (measureCount) part.measures = Array.from({ length: measureCount }, (_, i) => structuredClone(part.measures[i % part.measures.length]));
  const { song, ...identity } = createDocument(fixture, 'practice-fixture');
  const detail: ProjectDetail = {
    project: { id: 'practice', title: 'Practice', directory: '/fixture/practice', createdAt: '2026-12-25',
      updatedAt: '2026-12-25', currentRevisionId: 'score', constraints: '', template: 'guitar' },
    revisions: [{ id: 'score', projectId: 'practice', createdAt: '2026-12-25', source: 'import', status: 'accepted',
      hash: 'fixture', summary: 'Practice', song, identity, editorRevision: 0 }],
    messages: [], runs: [], artifacts: [],
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const t = (zh: string, en: string) => language === 'en' ? en : zh;
  const mount = async (key: string) => {
    await act(async () => root.render(<Workspace key={key} initial={detail} profiles={[]}
      settings={{ projectsDirectory: '/fixture', language, theme: 'light' }}
      theme="light" t={t} onImport={vi.fn()} onSettings={vi.fn()} onProjectsChanged={vi.fn()} />));
    await act(async () => vi.dynamicImportSettled());
    expect(container.querySelector('[role=alert]')?.textContent).toBeFalsy();
    expect(container.querySelector('.om-player-root')?.hasAttribute('inert')).toBe(false);
  };
  const destroy = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  const click = async (selector: string) => {
    await act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
  };
  const enterRange = async (range: string) => {
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, range);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return field;
  };
  const shortcut = async (key: string) => {
    const score = container.querySelector('#score')!.shadowRoot!;
    const notation = score.querySelector<HTMLElement>('[data-selectable="true"]')!;
    await vi.waitFor(() => expect(score.activeElement).toBe(notation));
    await act(async () => { notation.dispatchEvent(new KeyboardEvent('keydown', { key, composed: true, bubbles: true, cancelable: true })); });
  };
  const openBookmarkSpeeds = async () => {
    await act(async () => {
      document.querySelector('.om-bookmark-speed')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const items = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')];
    return (text: string) => items.find(item => item.textContent === text);
  };
  return { addModule, container, mount, destroy, t, invoke, click, enterRange, shortcut, openBookmarkSpeeds };
}

it.each(['en', 'zh-CN'] as const)('retries a range loop, adjusts speed on the score and reopens with the saved settings in %s', async language => {
  const { addModule, container, mount, destroy, t, invoke, enterRange } = practiceWorkspace(language);
  addModule.mockRejectedValueOnce(new Error('Audio module unavailable'));
  try {
    await mount('first');
    const panel = container.querySelector<HTMLDialogElement>('#practice-dialog')!;
    panel.showModal = () => { panel.open = true; };
    panel.close = () => { panel.open = false; panel.dispatchEvent(new Event('close')); };
    await act(async () => {
      container.querySelector<HTMLButtonElement>('#open-practice')!.click();
      expect(panel.open).toBe(true);
      panel.querySelector<HTMLInputElement>('#metronome')!.click();
      panel.querySelector<HTMLInputElement>('#count-in')!.click();
      panel.querySelector<HTMLButtonElement>('[data-close-panel]')!.click();
      expect(panel.open).toBe(false);
      container.querySelector<HTMLButtonElement>('.om-locate-measures')!.click();
    });
    const field = await enterRange('2');
    const loop = [...field.form!.querySelectorAll('button')].find(button => button.textContent === t('循环试听', 'Loop range'))!;
    await act(async () => loop.click());
    expect(document.querySelector('.om-measure-navigator [role=alert]')?.textContent).toContain('Audio module unavailable');
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('2');
    expect(starts).toHaveLength(0);
    expect(container.querySelector('#loop-times')?.textContent).toBe(t('未设置循环', 'No loop set'));
    await act(async () => loop.click());
    expect(document.querySelector('.om-measure-navigator')).toBeNull();
    expect(starts).toEqual([expect.objectContaining({
      speed: 100, loop: [2000, 4000], position: 2000, countIn: true, metronome: true,
    })]);
    const score = container.querySelector('#score')!;
    const notation = score.shadowRoot!.querySelector('[data-selectable="true"]')!;
    await vi.waitFor(() => expect(score.shadowRoot!.activeElement).toBe(notation));
    const move = async (label: string) => {
      await act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
    };
    await move(t('上一组小节', 'Previous passage'));
    expect(container.querySelector('.om-context-range')?.textContent).toContain(t('第 1 小节', 'Measure 1'));
    expect(container.querySelector('#loop-times')?.textContent).toBe('0:02 — 0:04');
    expect(container.querySelector('#play')?.getAttribute('aria-label')).toBe(t('暂停', 'Pause'));
    await move(t('下一组小节', 'Next passage'));
    expect(container.querySelector('.om-context-range')?.textContent).toContain(t('第 2 小节', 'Measure 2'));
    expect(starts).toHaveLength(1);
    await act(async () => {
      // Consecutive keystrokes arrive before the first audio restart can finish.
      for (const [key, speed] of [['[', '95%'], ['[', '90%'], [']', '95%']]) {
        notation.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true }));
        expect(container.querySelector('#speed-trigger')?.textContent).toBe(speed);
      }
    });
    expect(starts).toHaveLength(2);
    expect(starts[1]).toMatchObject({ speed: 95, loop: [2000, 4000], position: 2000, countIn: false, metronome: true });
    expect(addModule).toHaveBeenCalledTimes(2);
    await act(async () => {
      for (const type of ['keydown', 'keyup']) {
        notation.dispatchEvent(new KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true, composed: true }));
      }
    });
    expect(container.querySelector('#play')?.getAttribute('aria-label')).toBe(t('播放', 'Play'));
    await mount('reopened');
    expect(container.querySelector('#speed-trigger')?.textContent).toBe('95%');
    expect(container.querySelector<HTMLInputElement>('#metronome')?.checked).toBe(true);
    expect(container.querySelector<HTMLInputElement>('#count-in')?.checked).toBe(true);
    expect(container.querySelector('#loop-times')?.textContent).toBe(t('未设置循环', 'No loop set'));
    expect(starts).toHaveLength(2);
    expect(invoke).not.toHaveBeenCalled();
  } finally { await destroy(); }
});

it.each(['en', 'zh-CN'] as const)('keeps bookmark speed, live loop speed and saved score speed independent in %s', async language => {
  const { container, mount, destroy, t, invoke, click, enterRange, shortcut, openBookmarkSpeeds } = practiceWorkspace(language);
  try {
    await mount('first');
    await click('.om-locate-measures');
    const field = await enterRange('1');
    await act(async () => field.form!.requestSubmit());
    await shortcut('[');
    await click(`[aria-label="${t('收藏选区', 'Bookmark selection')}"]`);
    await click('.om-locate-measures');
    const option = await openBookmarkSpeeds();
    await act(async () => option('75%')!.click());
    expect(readScoreBookmarks('practice')?.[0]).toMatchObject({ speed: 75 });
    expect(starts).toHaveLength(0);
    await click(`[aria-label^="${t('循环试听书签', 'Loop bookmark')}"]`);
    expect(starts).toEqual([expect.objectContaining({ loop: [0, 2000], position: 0, speed: 75 })]);
    await shortcut(']');
    expect(starts.at(-1)).toMatchObject({ loop: [0, 2000], position: 0, speed: 80 });
    expect(readScoreBookmarks('practice')?.[0]?.speed).toBe(75);
    expect(container.querySelector('#speed-trigger')?.textContent).toBe('80%');
    expect(container.querySelector('#speed-trigger')?.getAttribute('aria-label')).toBe(t('本次循环速度', 'Speed for this loop'));
    await click('#loop-clear');
    expect(starts.at(-1)).toMatchObject({ loop: null, speed: 95 });
    expect(container.querySelector('#speed-trigger')?.getAttribute('aria-label')).toBe(t('播放速度', 'Playback speed'));
    await mount('reopened');
    expect(container.querySelector('#speed-trigger')?.textContent).toBe('95%');
    await click('.om-locate-measures');
    expect(document.querySelector('.om-bookmark-speed')?.textContent).toBe('75%');
    expect(invoke.mock.calls).toEqual([['settings.flushLocalStorage', undefined], ['settings.flushLocalStorage', undefined]]);
  } finally { await destroy(); }
});

it.each(['en', 'zh-CN'] as const)('pins a live speed only on request and describes the next bookmark loop in %s', async language => {
  const { container, mount, destroy, t, click, enterRange, shortcut, openBookmarkSpeeds } = practiceWorkspace(language);
  const loop = `[aria-label^="${t('循环试听书签', 'Loop bookmark')}"]`;
  const follow = t('使用作品速度 · 95%', 'Use score speed · 95%');
  const remember = t('保存当前速度 · 80%', 'Save current speed · 80%');
  try {
    await mount('practice');
    await click('.om-locate-measures');
    const field = await enterRange('1');
    await act(async () => field.form!.requestSubmit());
    await shortcut('[');
    await shortcut('b');
    expect(readScoreBookmarks('practice')![0].speed).toBeUndefined();
    await click('.om-locate-measures');
    const initial = await openBookmarkSpeeds();
    expect(initial(follow)?.getAttribute('aria-current')).toBe('true');
    await act(async () => initial('75%')!.click());
    await click(loop);
    await shortcut(']');
    await click('.om-locate-measures');
    expect(document.querySelector(loop)?.getAttribute('aria-description')).toContain('75%');
    const menu = await openBookmarkSpeeds();
    expect(menu('75%')?.getAttribute('aria-current')).toBe('true');
    expect(menu(follow)).toBeDefined();
    await act(async () => menu(remember)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(readScoreBookmarks('practice')![0].speed).toBe(80);
    expect(document.querySelector('.om-bookmark-speed')?.getAttribute('aria-description')).toContain('80%');
    expect(starts.map(start => start.speed)).toEqual([75, 80]);
    await mount('reopened');
    expect(container.querySelector('#speed-trigger')?.textContent).toBe('95%');
    await click('.om-locate-measures');
    await click(loop);
    expect(starts.at(-1)?.speed).toBe(80);
    await click('.om-locate-measures');
    const saved = await openBookmarkSpeeds();
    expect(saved(remember)).toBeUndefined();
    await act(async () => saved(follow)!.click());
    expect(document.querySelector(loop)?.getAttribute('aria-description')).toBe(follow);
    expect(container.querySelector('#speed-trigger')?.textContent).toBe('80%');
    await click(loop);
    expect(starts.at(-1)?.speed).toBe(95);
  } finally { await destroy(); }
});

it.each(['en', 'zh-CN'] as const)('uses the restored speed in a picker reopened during a failed bookmark start in %s', async language => {
  const { addModule, container, mount, destroy, t, click, enterRange, shortcut, openBookmarkSpeeds } = practiceWorkspace(language);
  const loop = `[aria-label^="${t('循环试听书签', 'Loop bookmark')}"]`;
  let fail!: (reason: Error) => void;
  addModule.mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = reject; }));
  try {
    await mount('first');
    await click('.om-locate-measures');
    const field = await enterRange('1');
    await act(async () => field.form!.requestSubmit());
    await shortcut('[');
    await shortcut('b');
    await click('.om-locate-measures');
    const menu = await openBookmarkSpeeds();
    await act(async () => menu('75%')!.click());
    await click(loop);
    await vi.waitFor(() => expect(document.querySelector('.om-measure-navigator')).toBeNull());
    await click('.om-locate-measures');
    const reopened = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    expect(reopened.readOnly).toBe(true);
    await act(async () => fail(new Error('Device unavailable')));
    expect(reopened.readOnly).toBe(false);
    expect(document.activeElement).toBe(reopened);
    expect(container.querySelector('#speed-trigger')?.textContent).toBe('95%');
    expect(readScoreBookmarks('practice')![0].speed).toBe(75);
    const retry = await openBookmarkSpeeds();
    const save = retry(t('保存当前速度 · 95%', 'Save current speed · 95%'));
    expect(save).toBeDefined();
    expect(document.querySelector('.om-measure-navigator [role=alert]')?.textContent).toContain('Device unavailable');
    await act(async () => save!.click());
    expect(readScoreBookmarks('practice')![0].speed).toBe(95);
    await click(loop);
    expect(starts.map(start => start.speed)).toEqual([95]);
    expect(document.querySelector('.om-measure-navigator, [role=alert]:not([hidden])')).toBeNull();
  } finally { await destroy(); }
});

it('explains a full list on the score and keeps the other passages when making room', async () => {
  const { container, mount, destroy, click, enterRange, shortcut } = practiceWorkspace('en', BOOKMARK_LIMIT * 2 + 3);
  try {
    await mount('long-score');
    await click('.om-locate-measures');
    const field = await enterRange('1-2');
    await act(async () => field.form!.requestSubmit());
    for (let i = 0; i < BOOKMARK_LIMIT; i++) {
      await shortcut('b');
      await shortcut('.');
    }
    const full = readScoreBookmarks('practice')!;
    expect(full.map(item => item.startMeasure)).toEqual(Array.from({ length: BOOKMARK_LIMIT }, (_, i) => (BOOKMARK_LIMIT - i) * 2 - 1));
    await shortcut('b');
    expect(container.querySelector('.om-banner[role=alert]')?.textContent).toContain('Bookmark limit');
    expect(readScoreBookmarks('practice')).toEqual(full);
    await click('.om-locate-measures');
    await click('[aria-label^="Remove bookmark"]');
    await click('.om-measure-navigator .om-dialog-heading button');
    await shortcut('b');
    const saved = readScoreBookmarks('practice')!;
    expect(saved[0]).toMatchObject({ startMeasure: BOOKMARK_LIMIT * 2 + 1, endMeasure: BOOKMARK_LIMIT * 2 + 2 });
    expect(saved.slice(1)).toEqual(full.slice(1));
    expect(container.querySelector('.om-banner[role=alert]')).toBeNull();
    expect(starts).toHaveLength(0);
  } finally { await destroy(); }
});

it.each(['en', 'zh-CN'] as const)('steps and bookmarks by keyboard only with an active selection on the score in %s', async language => {
  const { container, mount, destroy, t, click, enterRange } = practiceWorkspace(language);
  try {
    await mount('shortcuts');
    const score = container.querySelector('#score')!;
    const notation = score.shadowRoot!.querySelector<HTMLElement>('[data-selectable="true"]')!;
    const press = async (key: string, init: KeyboardEventInit = {}, target: Element = notation) => {
      const event = new KeyboardEvent('keydown', { key, composed: true, bubbles: true, cancelable: true, ...init });
      await act(async () => { target.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    notation.focus();
    expect(await press('b')).toBe(false);
    await click('.om-locate-measures');
    const field = await enterRange('1');
    expect(await press('b', {}, field)).toBe(false);
    await act(async () => field.form!.requestSubmit());
    await vi.waitFor(() => expect(score.shadowRoot!.activeElement).toBe(notation));
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { repeat: true }]) {
      expect(await press('b', init)).toBe(false);
      expect(await press('.', init)).toBe(false);
    }
    expect(await press(',')).toBe(false);
    expect(await press('.')).toBe(true);
    expect(container.querySelector('.om-context-range')?.textContent).toContain(t('第 2 小节', 'Measure 2'));
    expect(await press('.')).toBe(false);
    expect(await press('b')).toBe(true);
    expect(await press('b')).toBe(false);
    expect(score.shadowRoot!.activeElement).toBe(notation);
    expect(readScoreBookmarks('practice')).toEqual([expect.objectContaining({ startMeasure: 2, endMeasure: 2 })]);
    await click('.om-locate-measures');
    expect(await press(',')).toBe(false);
    await click('.om-measure-navigator .om-dialog-heading button');
    await vi.waitFor(() => expect(score.shadowRoot!.activeElement).toBe(notation));
    expect(await press(',')).toBe(true);
    expect(container.querySelector('.om-context-range')?.textContent).toContain(t('第 1 小节', 'Measure 1'));
    const activate = async (label: string, detail: number) => {
      const control = container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
      await act(async () => {
        control.focus();
        control.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
      });
      expect(score.shadowRoot!.activeElement).toBe(notation);
    };
    await activate(t('下一组小节', 'Next passage'), 1);
    await activate(t('上一组小节', 'Previous passage'), 0);
    await activate(t('收藏选区', 'Bookmark selection'), 1);
    expect(readScoreBookmarks('practice')?.map(row => row.startMeasure)).toEqual([1, 2]);
    expect(await press('[')).toBe(true);
    expect(container.querySelector('#speed-trigger')?.textContent).toBe('95%');
    expect(await press('Escape')).toBe(true);
    expect(await press('b')).toBe(false);
    expect(await press('.')).toBe(false);
    expect(starts).toHaveLength(0);
  } finally { await destroy(); }
});
