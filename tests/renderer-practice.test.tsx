// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setImmediate } from 'node:timers';
import { afterEach, expect, it, vi } from 'vitest';
import { Workspace } from '../apps/desktop/src/renderer/Workspace';
import { captureScoreContext } from '../apps/desktop/src/renderer/score-context';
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
  const mount = async (key: string, project = detail) => {
    await act(async () => root.render(<Workspace key={key} initial={project} profiles={[]}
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
  return { addModule, container, mount, destroy, t, invoke, click, enterRange, shortcut, openBookmarkSpeeds, detail };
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
    expect(await press('a')).toBe(false);
    expect(await press('l')).toBe(false);
    expect(await press('d')).toBe(false);
    await click('.om-locate-measures');
    const field = await enterRange('1');
    expect(await press('b', {}, field)).toBe(false);
    await act(async () => field.form!.requestSubmit());
    await vi.waitFor(() => expect(score.shadowRoot!.activeElement).toBe(notation));
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { repeat: true }]) {
      expect(await press('b', init)).toBe(false);
      expect(await press('a', init)).toBe(false);
      expect(await press('l', init)).toBe(false);
      expect(await press('d', init)).toBe(false);
      expect(await press('.', init)).toBe(false);
    }
    expect(container.querySelector('.om-passage-dynamics')?.getAttribute('aria-keyshortcuts')).toBe('D');
    expect(await press('d', {}, container.querySelector('textarea')!)).toBe(false);
    expect(await press('d')).toBe(true);
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.getAttribute('aria-label')).toBe(t('调整力度', 'Adjust dynamics'));
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('menuitem'));
    await press('Escape', {}, document.activeElement!);
    await vi.waitFor(() => expect(score.shadowRoot!.activeElement).toBe(notation));
    expect(document.querySelector('[role="menu"]')).toBeNull();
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

it.each(['en', 'zh-CN'] as const)('loops a selection then attaches it to a collapsed chat without interrupting playback in %s', async language => {
  const { container, mount, destroy, t, click, enterRange, shortcut, invoke } = practiceWorkspace(language);
  try {
    localStorage.setItem('openmusic.chat-collapsed', 'true');
    await mount('loop-attach');
    await click('.om-locate-measures');
    const field = await enterRange('2');
    await act(async () => field.form!.requestSubmit());
    await shortcut('l');
    expect(starts).toEqual([expect.objectContaining({ loop: [2000, 4000], position: 2000 })]);
    expect(container.querySelector('[aria-keyshortcuts="L"]')?.getAttribute('aria-label')).toBe(t('暂停试听', 'Pause loop'));
    await shortcut('l');
    expect(container.querySelector('#play')?.getAttribute('aria-label')).toBe(t('播放', 'Play'));
    await shortcut('l');
    expect(starts).toHaveLength(2);
    await shortcut('a');
    const input = container.querySelector<HTMLTextAreaElement>('.om-composer textarea')!;
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
    expect(container.querySelector('.om-chat')?.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
    expect(container.querySelector('.om-composer .om-context-chip')?.textContent).toContain(t('第 2 小节', 'Measure 2'));
    await act(async () => {
      for (const key of ['a', 'l']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        input.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
    });
    expect(starts).toHaveLength(2);
    expect(container.querySelector('#play')?.getAttribute('aria-label')).toBe(t('暂停', 'Pause'));
    const button = () => container.querySelector<HTMLButtonElement>('.om-composer .om-context-audition')!;
    expect(button()?.getAttribute('aria-label')).toContain(t('暂停片段', 'Pause passage'));
    await act(async () => button().click());
    expect(container.querySelector('#play')?.getAttribute('aria-label')).toBe(t('播放', 'Play'));
    expect(button().getAttribute('aria-label')).toContain(t('循环试听片段', 'Loop passage'));
    await click('.om-context-locate');
    expect(starts).toHaveLength(2);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Compare this passage');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      button().focus();
      button().click();
    });
    expect(starts).toHaveLength(3);
    expect(starts.at(-1)).toMatchObject({ loop: [2000, 4000], position: 2000 });
    expect(button().getAttribute('aria-label')).toContain(t('暂停片段', 'Pause passage'));
    expect(document.activeElement).toBe(button());
    expect(input.value).toBe('Compare this passage');
    await click('#play');
    expect(button().getAttribute('aria-label')).toContain(t('循环试听片段', 'Loop passage'));
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
  } finally { await destroy(); }
});

it.each(['cancel', 'remove', 'retry'])('handles %s from a chat passage while its audio output is opening', async action => {
  const { addModule, container, mount, destroy, enterRange, shortcut, click, invoke } = practiceWorkspace('en');
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  if (action === 'retry') addModule.mockRejectedValueOnce(new Error('Audio module unavailable'));
  else addModule.mockReturnValueOnce(held);
  try {
    await mount('chat-audition-' + action);
    await click('.om-locate-measures');
    const field = await enterRange('2');
    await act(async () => field.form!.requestSubmit());
    await shortcut('a');
    const input = container.querySelector('textarea')!;
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
    const button = () => container.querySelector<HTMLButtonElement>('.om-context-audition');
    expect(button()?.getAttribute('aria-label')).toContain('Loop passage');
    await act(async () => button()!.click());
    if (action === 'retry') {
      expect(container.textContent).toContain('Audio module unavailable');
      expect(button()?.getAttribute('aria-label')).toContain('Loop passage');
      await act(async () => button()!.click());
      expect(starts.at(-1)).toMatchObject({ loop: [2000, 4000] });
      expect(container.textContent).not.toContain('Audio module unavailable');
      expect(button()?.getAttribute('aria-label')).toContain('Pause passage');
    } else {
      expect(button()?.getAttribute('aria-busy')).toBe('true');
      expect(button()?.getAttribute('aria-label')).toContain('Cancel audition');
      if (action === 'remove') await click('.om-context-chip [aria-label^="Remove passage"]');
      else await act(async () => button()!.click());
      await act(async () => { finish(); await held; });
      expect(starts).toHaveLength(0);
      expect(container.querySelector('#play')?.getAttribute('aria-label')).toBe('Play');
      expect(container.querySelector('#loop-times')?.textContent).toBe('No loop set');
      expect(container.querySelector('.om-context-toolbar')).toBeNull();
      if (action === 'remove') expect(button()).toBeNull();
      else expect(button()?.getAttribute('aria-label')).toContain('Loop passage');
    }
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
  } finally { finish(); await destroy(); }
});

it('keeps the audition on its original attachment when locating another track at the same time', async () => {
  const { container, mount, destroy, detail } = practiceWorkspace('en');
  const fixture = scoreFixture();
  fixture.parts.push({ ...structuredClone(fixture.parts[0]), partId: 7, name: 'Bass 2' });
  const { song, ...identity } = createDocument(fixture, 'two-tracks');
  const score = detail.revisions[0];
  Object.assign(score, { song, identity });
  const context = [3, 7].map(partId => captureScoreContext(score, score.id, { partId, startMeasure: 0, endMeasure: 0 })!);
  detail.composerDraft = { id: 'parallel', kind: 'ask', prompt: 'Compare', context };
  try {
    await mount('chat-track-owner');
    const controls = (name: string) => [...container.querySelectorAll<HTMLButtonElement>('.om-composer .om-context-' + name)];
    const playing = () => controls('audition').map(button => button.dataset.playing === 'true');
    await act(async () => controls('audition')[0].click());
    expect(playing()).toEqual([true, false]);
    await act(async () => controls('locate')[1].click());
    expect(starts).toHaveLength(1);
    expect(playing()).toEqual([true, false]);
    await act(async () => controls('audition')[1].click());
    expect(playing()).toEqual([false, true]);
    await act(async () => controls('audition')[1].click());
    expect(playing()).toEqual([false, false]);
  } finally { await destroy(); }
});

it('switches pending chat auditions, leaves stale passages silent and stops only the removed source', async () => {
  const { addModule, container, mount, destroy, detail, invoke } = practiceWorkspace('en');
  const score = detail.revisions[0];
  const context = [0, 1, 0].map((measure, i) => captureScoreContext(score, i === 2 ? 'older' : score.id, {
    partId: score.song.parts[0].partId, startMeasure: measure, endMeasure: measure,
  })!);
  detail.composerDraft = { id: 'passage-chat', kind: 'ask', prompt: 'Compare these passages', context };
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  addModule.mockReturnValueOnce(held);
  try {
    await mount('chat-audition-switch');
    const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('.om-composer .om-context-audition')];
    expect(buttons()).toHaveLength(2);
    expect(container.querySelector('.om-context-chip.is-stale .om-context-audition')).toBeNull();
    await act(async () => buttons()[0].click());
    expect(buttons()[0].getAttribute('aria-busy')).toBe('true');
    await act(async () => buttons()[1].click());
    expect(buttons()[1].getAttribute('aria-busy')).toBe('true');
    await act(async () => { finish(); await held; });
    expect(starts).toEqual([expect.objectContaining({ loop: [2000, 4000] })]);
    expect(buttons()[0].getAttribute('aria-label')).toContain('Loop passage');
    expect(buttons()[1].getAttribute('aria-label')).toContain('Pause passage');
    const removeFirst = () => container.querySelector<HTMLButtonElement>('.om-composer [aria-label^="Remove passage"]')!.click();
    await act(async () => removeFirst());
    expect(container.querySelector('#play')?.getAttribute('aria-label')).toBe('Pause');
    await act(async () => removeFirst());
    expect(container.querySelector('#play')?.getAttribute('aria-label')).toBe('Play');
    expect(container.querySelector('textarea')?.value).toBe('Compare these passages');
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
  } finally { finish(); await destroy(); }
});

it.each(['en', 'zh-CN'] as const)('keeps older audition controls reachable while compacting an eight-passage draft in %s', async language => {
  const { container, mount, destroy, detail, invoke, click, t } = practiceWorkspace(language, 8);
  const score = detail.revisions[0]!;
  const context = Array.from({ length: 8 }, (_, index) => captureScoreContext(score, score.id, {
    partId: score.song.parts[0]!.partId, startMeasure: index, endMeasure: index,
  })!);
  detail.composerDraft = { id: 'long-draft', kind: 'edit', prompt: 'Compare these', context };
  try {
    await mount('compact-attachments');
    const controls = () => [...container.querySelectorAll<HTMLButtonElement>('.om-composer .om-context-audition')];
    expect(controls()).toHaveLength(2);
    await click('.om-context-disclosure');
    const first = controls()[0]!;
    await act(async () => first.click());
    expect(starts).toHaveLength(1);
    await click('.om-context-disclosure');
    expect(controls()).toHaveLength(3);
    expect(controls()[0]).toBe(first);
    expect(first.getAttribute('aria-label')).toContain(t('暂停片段', 'Pause passage'));
    await act(async () => { first.focus(); first.click(); });
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute('aria-label')).toContain(t('循环试听片段', 'Loop passage'));
    const locate = first.parentElement!.querySelector<HTMLButtonElement>('.om-context-locate')!;
    await act(async () => locate.focus());
    expect(document.activeElement).toBe(locate);
    expect(controls()).toContain(first);
    await act(async () => container.querySelector('textarea')!.focus());
    expect(controls()).toHaveLength(2);
    await click('.om-context-disclosure');
    await act(async () => controls()[0]!.click());
    const remove = container.querySelector<HTMLButtonElement>('.om-composer .om-context-chip-row button:last-child')!;
    await act(async () => remove.click());
    expect(container.querySelector('#play')?.getAttribute('aria-label')).toBe(t('播放', 'Play'));
    await click('.om-draft-replaced button');
    expect(controls()).toHaveLength(8);
    expect(starts).toHaveLength(2);
    expect(container.querySelector('textarea')?.value).toBe('Compare these');
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
  } finally { await destroy(); }
});

it.each(['button', 'Space', 'recording'])('cancels startup from the main transport via %s without a late start', async action => {
  const { addModule, container, mount, destroy, detail, invoke, click } = practiceWorkspace('en');
  const audio = action === 'recording';
  if (audio) detail.recording = { id: 'test-recording', runId: 'test-run', durationSeconds: 4 };
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  if (!audio) addModule.mockReturnValueOnce(held);
  try {
    await mount('cancel-transport-' + action);
    if (audio) invoke.mockImplementationOnce(async () => { await held; return []; });
    await click('#play');
    const button = container.querySelector<HTMLButtonElement>('#play')!;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('Cancel playback');
    if (action === 'Space') await act(async () => {
      for (const type of ['keydown', 'keyup']) button.dispatchEvent(new KeyboardEvent(type, {
        key: ' ', code: 'Space', bubbles: true, cancelable: true, composed: true,
      }));
    });
    else await click('#play');
    expect(button.getAttribute('aria-label')).toBe('Play');
    expect(button.getAttribute('aria-busy')).toBe('false');
    await act(async () => { finish(); await held; });
    expect(starts).toHaveLength(0);
    expect(container.querySelector('[role="alert"]')?.textContent).toBeFalsy();
    if (audio) {
      expect(invoke).toHaveBeenCalledWith('music.clearPreview', { projectId: 'practice' });
    } else {
      await click('#play');
      expect(starts).toHaveLength(1);
      expect(addModule).toHaveBeenCalledOnce();
    }
  } finally { finish(); await destroy(); }
});

it('shows the score when locating an attachment and switches audio sources without starting the recording', async () => {
  const { container, mount, destroy, detail, invoke, click } = practiceWorkspace('en');
  const score = detail.revisions[0];
  const passage = captureScoreContext(score, score.id, {
    partId: score.song.parts[0].partId, startMeasure: 0, endMeasure: 0,
  })!;
  detail.composerDraft = { id: 'recording-chat', kind: 'edit', prompt: 'Adjust this', context: [passage] };
  detail.recording = { id: 'test-recording', runId: 'test-run', durationSeconds: 4 };
  try {
    await mount('chat-with-recording');
    const source = container.querySelector<HTMLSelectElement>('#recording-source')!;
    const recordingMode = async () => act(async () => {
      source.value = 'recording';
      source.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(source.value).toBe('recording');
    await click('.om-context-locate');
    expect(source.value).toBe('score');
    expect(starts).toHaveLength(0);
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Measure 1');
    await recordingMode();
    await click('.om-context-audition');
    expect(source.value).toBe('score');
    expect(starts).toEqual([expect.objectContaining({ loop: [0, 2000] })]);
    await recordingMode();
    expect(container.querySelector('.om-context-audition')?.getAttribute('aria-label')).toContain('Loop passage');
    expect(invoke).not.toHaveBeenCalledWith('music.preview', expect.anything());
  } finally { await destroy(); }
});

it('locates a reference on its saved score even when that revision opens on its recording', async () => {
  const { container, mount, destroy, detail, click } = practiceWorkspace('en');
  const current = detail.revisions[0];
  const saved = { ...current, id: 'earlier', musicRunId: 'recorded' };
  detail.revisions.push(saved);
  detail.recording = { id: 'reference-recording', runId: 'recorded', durationSeconds: 4 };
  detail.composerDraft = { id: 'history-chat', kind: 'ask', prompt: 'Earlier passage', context: [
    captureScoreContext(saved, saved.id, { partId: saved.song.parts[0].partId, startMeasure: 1, endMeasure: 1 })!,
    captureScoreContext(current, current.id, { partId: current.song.parts[0].partId, startMeasure: 0, endMeasure: 0 })!,
  ] };
  try {
    await mount('history-attachment');
    await click('.om-context-chip.is-stale .om-context-locate');
    await act(async () => vi.dynamicImportSettled());
    expect(container.querySelector<HTMLSelectElement>('.om-preview-slot #recording-source')?.value).toBe('score');
    expect(container.querySelector('.om-preview-slot #score')?.shadowRoot?.querySelector('.score-context-range')).toBeTruthy();
    expect(container.querySelector('.om-composer .om-context-audition')).toBeNull();
    await click('.om-context-chip:not(.is-stale) .om-context-locate');
    expect(container.querySelector('.om-preview-slot')).toBeNull();
    expect(container.querySelector<HTMLSelectElement>('#recording-source')?.value).toBe('score');
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Measure 1');
    expect(starts).toHaveLength(0);
  } finally { await destroy(); }
});

it.each(['cancel', 'keyboard cancel', 'transport', 'switch passage', 'switch version', 'recording', 'leave', 'retry'])('keeps a preview interactive during candidate playback: %s', async action => {
  const { addModule, container, mount, destroy, detail, invoke, click } = practiceWorkspace('en');
  const base = detail.revisions[0]!;
  const part = base.identity!.entities[base.song.parts[0]!.partId]!;
  if (action === 'recording') detail.recording = { id: 'audio', runId: 'source', durationSeconds: 4 };
  detail.revisions.push({
    ...base, id: 'candidate', parentId: base.id, source: 'ai-edit', status: 'candidate',
    musicRunId: detail.recording?.runId,
    changedPassages: part.measures.map(measure => ({ partId: part.id, measureIds: [measure.id] })),
  });
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  if (action === 'retry') addModule.mockRejectedValueOnce(new Error('Audio module unavailable'));
  else addModule.mockReturnValueOnce(held);
  try {
    await mount('preview-loop-' + action);
    await click('.om-score-versions button:nth-child(2)');
    await act(async () => vi.dynamicImportSettled());
    const controls = () => [...container.querySelectorAll<HTMLButtonElement>('.om-candidate-passages button')];
    const first = controls()[0]!;
    const version = container.querySelector<HTMLButtonElement>('.om-candidate-actions button[aria-pressed=true]')!;
    const loopKey = async () => {
      const event = new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true });
      await act(async () => { version.focus(); version.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    // Several changed passages and no explicit choice yet.
    if (action === 'keyboard cancel') expect(await loopKey()).toBe(false);
    first.focus();
    await act(async () => first.click());
    expect(first.disabled).toBe(false);
    expect(document.activeElement).toBe(first);
    if (action === 'retry') {
      expect(container.textContent).toContain('Audio module unavailable');
      expect(first.getAttribute('aria-label')).toBe('Loop Bass · Measure 1');
      await act(async () => first.click());
      expect(first.getAttribute('aria-label')).toBe('Pause Bass · Measure 1');
      expect(container.textContent).not.toContain('Audio module unavailable');
      expect(starts).toHaveLength(1);
    } else {
      expect(first.getAttribute('aria-busy')).toBe('true');
      expect(first.getAttribute('aria-label')).toBe('Cancel audition · Bass · Measure 1');
      expect(container.querySelector('.om-preview-slot')?.hasAttribute('inert')).toBe(false);
      if (action === 'cancel') await act(async () => first.click());
      if (action === 'keyboard cancel') expect(await loopKey()).toBe(true);
      if (action === 'transport') {
        await click('.om-preview-slot #play');
        expect(first.getAttribute('aria-label')).toBe('Loop Bass · Measure 1');
      }
      if (action === 'switch passage') await act(async () => controls()[1]!.click());
      if (action === 'switch version') await click('.om-candidate-actions .om-segment button:first-child');
      if (action === 'leave') await click('.om-score-versions button:first-child');
      const source = container.querySelector<HTMLSelectElement>('.om-preview-slot #recording-source');
      if (action === 'recording') await act(async () => {
        expect(source?.value).toBe('score');
        source!.value = 'recording';
        source!.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => { finish(); await held; });
      if (action === 'transport') expect(first.hasAttribute('aria-current')).toBe(false);
      if (action === 'recording') {
        expect(source?.value).toBe('recording');
        expect(first.hasAttribute('aria-current')).toBe(false);
      }
      if (action === 'switch passage') {
        expect(starts).toEqual([expect.objectContaining({ loop: [2000, 4000] })]);
        expect(controls()[1]!.getAttribute('aria-label')).toBe('Pause Bass · Measure 2');
        expect(await loopKey()).toBe(true);
        expect(controls()[1]!.getAttribute('aria-label')).toBe('Loop Bass · Measure 2');
        expect(await loopKey()).toBe(true);
        expect(starts.map(start => start.loop)).toEqual([[2000, 4000], [2000, 4000]]);
      } else expect(starts).toHaveLength(0);
      if (action === 'leave') expect(container.querySelector('.om-preview-slot')).toBeNull();
      else expect(first.getAttribute('aria-label')).toBe('Loop Bass · Measure 1');
      if (action === 'switch version') expect(container.querySelector('.om-candidate-actions .om-segment button:first-child')?.getAttribute('aria-pressed')).toBe('true');
    }
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
    expect(container.querySelector('[role="alert"]')?.textContent).toBeFalsy();
  } finally { finish(); await destroy(); }
});

it('creates a local dynamics preview, compares the same passage on both players and reopens the adopted score', async () => {
  const { createBackend } = await import('../apps/desktop/src/backend/index');
  const directory = await mkdtemp(join(tmpdir(), 'openmusic-local-dynamics-'));
  const resolveProvider = vi.fn(async () => { throw new Error('Unexpected provider access'); });
  const options = { dataRoot: join(directory, 'data'), projectsDirectory: join(directory, 'projects'),
    assetRoot: join(directory, 'assets'), emit: vi.fn(), resolveProvider };
  let backend = await createBackend(options);
  const { container, mount, destroy, click, enterRange } = practiceWorkspace('zh-CN');
  const pending = new Set<Promise<unknown>>();
  vi.stubGlobal('openMusic', {
    subscribe: () => () => {},
    invoke: (method: string, input: unknown) => {
      const task = backend.invoke(method, input);
      pending.add(task);
      void task.then(() => pending.delete(task), () => pending.delete(task));
      return task;
    },
  });
  const activate = async (item: HTMLElement) => {
    await act(async () => {
      item.click();
      do {
        await Promise.allSettled([...pending]);
        await new Promise<void>(resolve => setImmediate(resolve));
      } while (pending.size);
    });
    await act(async () => vi.dynamicImportSettled());
    expect(container.querySelector('[role=alert]')?.textContent).toBeFalsy();
  };
  try {
    const opened = await backend.importFile({ name: 'practice.json', bytes: new TextEncoder().encode(JSON.stringify(scoreFixture())) });
    const projectId = opened.project.id;
    const source = opened.revisions[0];
    await mount('dynamics', opened);
    await click('.om-locate-measures');
    const field = await enterRange('2');
    await act(async () => field.form!.requestSubmit());
    const score = container.querySelector('#score')!.shadowRoot!;
    const notation = score.querySelector('[data-selectable=true]')!;
    await vi.waitFor(() => expect(score.activeElement).toBe(notation));
    await act(async () => {
      notation.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', composed: true, bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('menuitem'));
    await activate([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('减弱一档'))!);
    expect(container.querySelector('.om-preview-slot #score')?.shadowRoot?.querySelector('[data-selectable=false]')).toBeTruthy();
    expect(container.querySelector('.om-candidate-changes')?.textContent).toContain('减弱一档 · f → mf');
    expect(starts).toHaveLength(0);
    expect((await backend.invoke('projects.open', { projectId })).project.currentRevisionId).toBe(source.id);
    const audition = container.querySelector<HTMLButtonElement>('.om-candidate-passages button')!;
    await vi.waitFor(() => expect(document.activeElement).toBe(audition));
    const original = container.querySelector<HTMLButtonElement>('.om-candidate-actions .om-segment button:first-child')!;
    const candidate = container.querySelector<HTMLButtonElement>('.om-candidate-actions .om-segment button:last-child')!;
    const press = async (button: HTMLButtonElement, key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      await act(async () => { button.focus(); button.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    for (const init of [{ metaKey: true }, { altKey: true }, { isComposing: true }, { repeat: true }]) {
      expect(await press(audition, 'l', init)).toBe(false);
    }
    expect(await press(container.querySelector('.om-candidate-actions [data-variant=default]')!, 'l')).toBe(false);
    expect(starts).toHaveLength(0);
    expect(await press(audition, 'l')).toBe(true);
    expect(audition.getAttribute('aria-label')).toContain('暂停');
    expect(await press(audition, 'ArrowLeft')).toBe(true);
    expect(document.activeElement).toBe(original);
    expect(audition.getAttribute('aria-label')).toContain('暂停');
    expect(container.querySelector('.om-candidate-changes')?.textContent).toContain('减弱一档 · f → mf');
    expect(await press(original, 'ArrowRight')).toBe(true);
    expect(document.activeElement).toBe(candidate);
    expect(starts).toHaveLength(3);
    for (const request of starts) expect(request.loop).toEqual([2000, 4000]);
    expect(await press(candidate, 'l')).toBe(true);
    expect(starts).toHaveLength(3);
    expect(audition.getAttribute('aria-label')).toContain('循环试听');
    expect(audition.getAttribute('aria-current')).toBe('true');
    await activate(container.querySelector('.om-candidate-actions .om-segment button:first-child')!);
    await activate(container.querySelector('.om-candidate-actions .om-segment button:last-child')!);
    expect(starts).toHaveLength(3);
    expect(audition.getAttribute('aria-label')).toContain('循环试听');
    await activate(audition);
    expect(starts).toHaveLength(4);
    await activate(container.querySelector('.om-preview-slot #play')!);
    expect(audition.getAttribute('aria-label')).toContain('循环试听');
    await activate(container.querySelector('.om-preview-slot #play')!);
    expect(audition.getAttribute('aria-label')).toContain('暂停');
    expect(starts).toHaveLength(5);
    await activate(container.querySelector('.om-candidate-actions [data-variant=default]')!);
    expect(container.querySelector('.om-preview-slot')).toBeNull();
    expect(container.querySelector('.om-context-range')?.textContent).toContain('第 2 小节');
    await vi.waitFor(() => expect(score.activeElement).toBe(notation));
    expect(starts).toHaveLength(5);
    await backend.close();
    backend = await createBackend(options);
    const saved = await backend.invoke('projects.open', { projectId, compact: true });
    expect(saved.revisions[0]).toMatchObject({ dynamicsShift: -1, status: 'accepted', parentId: source.id });
    const velocities = (song: typeof source.song) => compilePerformance(song).events.flatMap(event => event.type === 'note' ? [event.velocity] : []);
    expect(velocities(saved.revisions[0].song)).toEqual(velocities(source.song).map((value, index) => index < 4 ? value : value - 16));
    expect(resolveProvider).not.toHaveBeenCalled();
  } finally {
    await destroy();
    await backend.close();
    await rm(directory, { recursive: true, force: true });
  }
});
