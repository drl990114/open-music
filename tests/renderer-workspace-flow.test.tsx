// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiMethod, AppEvent, Artifact, ProjectDetail, Run, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';
import { scoreFixture } from './score-fixture';
import { createDocument } from '../packages/engine/src/core/identity';

const playerContext = vi.hoisted(() => ({
  select: vi.fn(),
  focusScore: vi.fn(),
  playContextSelectionLoop: vi.fn<(selection?: { partId: number; startMeasure: number; endMeasure: number }, speed?: number) => Promise<void>>(),
  switchPreview: vi.fn<(snapshot: ScoreSnapshot, selection?: { partId: number; startMeasure: number; endMeasure: number }) => Promise<boolean>>(),
}));
vi.mock('../apps/desktop/src/renderer/PlayerPane', async () => {
  const React = await import('react');
  return { PlayerPane: React.forwardRef(function ProductPlayer({ initial, onContextSelection, preview }: {
    initial: ScoreSnapshot; preview?: boolean;
    onContextSelection?: (selection?: { partId: number; startMeasure: number; endMeasure: number }) => void;
  }, ref) {
    React.useImperativeHandle(ref, () => ({ snapshot: () => initial, restore: vi.fn(), pause: vi.fn(), mix: () => undefined,
      currentPractice: () => ({ trackId: initial.song.parts[0]!.partId, speed: 100, scoreSpeed: 100 }),
      focusScore: playerContext.focusScore,
      selectContext: (selection?: { partId: number; startMeasure: number; endMeasure: number }) => {
        if (playerContext.select(selection) === false) return false;
        onContextSelection?.(selection);
        return true;
      },
      playContextSelectionLoop: playerContext.playContextSelectionLoop,
      switchPreview: playerContext.switchPreview,
    }), [initial, onContextSelection]);
    return preview ? <p>Read-only score</p> : <>
      <button onClick={() => onContextSelection?.({ partId: initial.song.parts[0]!.partId, startMeasure: 0, endMeasure: 1 })}>Select measures 1–2</button>
      {initial.song.parts[0]!.measures.length >= 1025 && [1024, 1025].map(count =>
        <button key={count} onClick={() => onContextSelection?.({ partId: initial.song.parts[0]!.partId, startMeasure: 0, endMeasure: count - 1 })}>Select {count}</button>)}
    </>;
  }) };
});
import { Workspace, type WorkspaceHandle } from '../apps/desktop/src/renderer/Workspace';
import { summaryOf } from '../apps/desktop/src/renderer/workspace/workspace-data';
import { BOOKMARK_LIMIT, bookmarkKey, readScoreBookmarks } from '../apps/desktop/src/renderer/workspace/score-bookmarks';

let root: Root;
let container: HTMLDivElement;
let detail: ProjectDetail;
let invoke: ReturnType<typeof vi.fn>;
let listeners: Set<(event: AppEvent) => void>;
const workspace = createRef<WorkspaceHandle>();
const t = (_zh: string, en: string) => en;
const settings = { projectsDirectory: '/fixture', language: 'en' as const, theme: 'light' as const };
const profiles = [{ id: 'provider', name: 'Fixture API', provider: 'openai' as const, model: 'fixture', outputMode: 'schema' as const, hasKey: true, keyStorage: 'session' as const }];

function fixture(): ProjectDetail {
  const song = scoreFixture();
  const { song: _song, ...identity } = createDocument(song, 'workspace-test');
  const score: ScoreSnapshot = { song, identity, editorRevision: 0 };
  return {
    project: { id: 'p1', title: 'Current project', directory: '/fixture/p1', createdAt: '2026-10-29', updatedAt: '2026-10-29', currentRevisionId: 'current', constraints: 'Keep the key', template: 'guitar' },
    revisions: [
      { ...score, id: 'current', projectId: 'p1', createdAt: '2026-10-29', source: 'import', status: 'accepted', hash: 'first', summary: 'Original melody' },
      { ...score, id: 'candidate', parentId: 'current', projectId: 'p1', createdAt: '2026-10-30', source: 'ai-edit', status: 'candidate', hash: 'second', summary: 'Lighter accompaniment' },
    ], messages: [], runs: [], artifacts: [],
  };
}
function run(status: Run['status'] = 'running'): Run {
  return { id: 'run', projectId: 'p1', profileId: 'provider', kind: 'compose', prompt: 'Fixture', status, stage: 'compose 1/4', createdAt: '2026-10-29', updatedAt: '2026-10-29', usage: { calls: 2, inputTokens: 20, outputTokens: 10 }, maxCalls: 8 };
}
function artifact(): Artifact {
  return { id: 'export', projectId: 'p1', revisionId: 'old', format: 'mid', name: 'Old melody.mid', createdAt: '2026-10-28', sha256: 'fixture', path: '/fixture/melody.mid' };
}
beforeEach(() => {
  playerContext.select.mockReset();
  playerContext.focusScore.mockReset().mockReturnValue(true);
  playerContext.playContextSelectionLoop.mockReset().mockResolvedValue(undefined);
  playerContext.switchPreview.mockReset().mockResolvedValue(true);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  localStorage.clear();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  detail = fixture(); listeners = new Set();
  invoke = vi.fn(async (method: ApiMethod, input: Record<string, unknown>) => {
    if (method === 'projects.open') return structuredClone(detail);
    if (method === 'runs.events') return [];
    if (method === 'drafts.save') return input.draft;
    if (method === 'revisions.adopt') { const applied = { ...detail.revisions.find(revision => revision.id === input.revisionId)!, status: 'accepted' as const }; detail.project.currentRevisionId = applied.id; detail.revisions = detail.revisions.map(revision => revision.id === applied.id ? applied : revision); return applied; }
    if (method === 'projects.update') { detail.project = { ...detail.project, title: String(input.title), constraints: String(input.constraints) }; return detail.project; }
    if (method === 'revisions.discard') { detail.revisions[1]!.status = 'discarded'; return detail.revisions[1]; }
    if (method === 'runs.cancel') { detail.runs[0] = { ...detail.runs[0]!, stage: 'cancelling' }; return detail.runs[0]; }
    if (method === 'runs.resume') { detail.runs[0] = { ...detail.runs[0]!, status: 'running' }; return detail.runs[0]; }
    if (method === 'exports.create') { const created = { ...artifact(), revisionId: detail.project.currentRevisionId!, format: input.format as Artifact['format'] }; detail.artifacts.push(created); return created; }
    if (method === 'exports.saveAs') return true;
    return {};
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, subscribe: (listener: (event: AppEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); } } });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
async function mount(configurations = profiles, onSettings = vi.fn()) { await act(async () => root.render(<Workspace ref={workspace} initial={detail} profiles={configurations} settings={settings} theme="light" t={t} onImport={vi.fn()} onSettings={onSettings} onProjectsChanged={vi.fn()} />)); }
function button(label: string, scope: ParentNode = document): HTMLButtonElement {
  const element = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === label || item.textContent?.trim() === label);
  expect(element, `button: ${label}`).toBeDefined(); return element!;
}
function input(label: string): HTMLInputElement {
  const element = [...document.querySelectorAll<HTMLInputElement>('input')].find(item => item.getAttribute('aria-label') === label || item.closest('label')?.textContent?.trim() === label);
  expect(element, `input: ${label}`).toBeDefined(); return element!;
}
function composer() { return container.querySelector<HTMLTextAreaElement>('.om-composer textarea')!; }
async function click(element: HTMLElement) { await act(async () => element.click()); }
async function change(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function select(label: string, choice: string) {
  await act(async () => {
    document.querySelector(`[aria-label="${label}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(0);
  });
  const option = [...document.querySelectorAll('[role="option"]')].find(item => item.textContent?.trim() === choice)!;
  await act(async () => { option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await vi.advanceTimersByTimeAsync(0); });
}
async function setBookmarkSpeed(label: string, speed: string) {
  await act(async () => {
    button('Bookmark speed ' + label).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(0);
  });
  const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === speed)!;
  await click(option);
  await act(async () => vi.advanceTimersByTimeAsync(0));
}
async function externalBookmarks(items: ReturnType<typeof readScoreBookmarks>, projectId = 'p1') {
  const key = bookmarkKey(projectId);
  const newValue = items?.length ? JSON.stringify(items) : null;
  await act(async () => {
    if (newValue) localStorage.setItem(key, newValue);
    else localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
  });
}

describe('first composition', () => {
  beforeEach(() => {
    const blank = detail.revisions[0]!;
    blank.source = 'manual';
    blank.summary = '创建空白曲谱';
    blank.song = structuredClone(blank.song);
    blank.song.parts[0]!.measures = Array.from({ length: 4 }, () => ({
      signature: [4, 4], voices: [{ beats: [{ type: 1, duration: [1, 1], rest: true, notes: [{ rest: true }] }] }],
    }));
    detail.revisions = [blank];
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'A winter melody' };
  });

  async function progress(next: Run) {
    detail.runs = [next];
    await act(async () => {
      for (const listener of listeners) listener({ seq: 1, type: 'run', projectId: 'p1', runId: next.id, payload: next });
    });
  }

  it('keeps the silent template out of the player until it is explicitly requested', async () => {
    await mount();
    expect(container.querySelector('.om-locate-measures')).toBeNull();
    expect(container.querySelector('.om-first-score')).not.toBeNull();
    expect(container.querySelector('.om-player-slot')?.textContent).not.toContain('Select measures');
    expect(button('Export').disabled).toBe(true);
    expect(composer().value).toBe('A winter melody');
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    await click(button('Open blank score'));
    expect(button('Select measures 1–2')).toBeDefined();
    expect(button('Export').disabled).toBe(false);
  });

  it('keeps the brief and stops animating if registration fails', async () => {
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    invoke.mockImplementation(async (method, input) => {
      if (method === 'runs.create') throw new Error('Unable to start');
      return original(method, input);
    });
    await mount();
    await click(button('Start composing'));
    expect(invoke.mock.calls.filter(([method]) => method === 'runs.create')).toHaveLength(1);
    expect(container.querySelector('[role=alert]')?.textContent).toContain('Unable to start');
    expect(container.querySelector('.om-first-score.is-composing')).toBeNull();
    expect(composer().value).toBe('A winter melody');
    expect(button('Start composing').disabled).toBe(false);
  });

  it('only offers direct composition for a visible, valid request', async () => {
    localStorage.setItem('openmusic.chat-collapsed', 'true');
    await mount();
    await click(button('Edit your request'));
    expect(button('Start composing')).toBeDefined();
    await change(composer(), 'a'.repeat(8001));
    expect(button('Send').disabled).toBe(true);
    expect(container.querySelector('.om-first-score')?.textContent).not.toContain('Start composing');
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
  });

  it('shows live composition stages until the first candidate opens for review, without adopting it', async () => {
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    let register!: (run: Run) => void;
    const pending = new Promise<Run>(resolve => { register = resolve; });
    invoke.mockImplementation((method, input) => method === 'runs.create' ? pending : original(method, input));
    await mount();
    await click(button('Send'));
    const stage = () => container.querySelector('.om-first-score');
    expect(stage()?.textContent).toContain('Preparing');
    const running = { ...run(), stage: 'plan', baseRevisionId: 'current',
      composition: { durationSeconds: 35, instruments: ['钢琴', '贝斯'], difficulty: 'easy' as const } };
    detail.runs = [running];
    await act(async () => register(running));
    expect(stage()?.textContent).toContain('Planning structure');
    expect(stage()?.textContent).toContain('Piano');
    expect(stage()?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(container.querySelector('.om-workspace-next')).toBeNull();
    expect(container.querySelector('.om-score-area')?.textContent).not.toContain('Select measures');
    await click(button('Collapse conversation'));
    await progress({ ...running, stage: 'compose 2/5' });
    expect(stage()?.textContent).toContain('Composing music 2/5');
    expect(stage()?.querySelector('[aria-current="step"]')?.textContent).toBe('Arrange');
    expect(stage()?.querySelectorAll('.is-done')).toHaveLength(2);
    const generated = { ...fixture().revisions[1]!, source: 'generation' as const, runId: running.id };
    detail.pages = {};
    detail.revisionSummaries = [...detail.revisions, generated].map(summaryOf);
    let release!: () => void;
    const loading = new Promise<void>(resolve => { release = resolve; });
    let loadScore!: () => void;
    const score = new Promise<void>(resolve => { loadScore = resolve; });
    invoke.mockImplementation(async (method, input) => {
      if (method === 'projects.open') await loading;
      if (method === 'revisions.get') { await score; return generated; }
      if (method === 'revisions.adopt') {
        detail.revisions = [generated];
        detail.revisionSummaries = [summaryOf({ ...generated, status: 'accepted' })];
      }
      return original(method, input);
    });
    await progress({ ...running, status: 'completed', stage: 'completed', candidateRevisionId: generated.id });
    expect(stage()?.classList.contains('is-composing')).toBe(true);
    await act(async () => release());
    expect(stage()?.textContent).toContain('Opening your first score');
    expect(stage()?.querySelectorAll('.is-done')).toHaveLength(4);
    await act(async () => loadScore());
    expect(container.querySelector('.om-preview-slot')?.textContent).toContain('Read-only score');
    expect(container.querySelector('.om-candidate-actions .om-segment')).toBeNull();
    expect(invoke.mock.calls.some(([method]) => method === 'revisions.adopt')).toBe(false);
    await click(button('New score'));
    expect(stage()?.textContent).toContain('Your first score is ready');
    await click(button('Review candidate', stage()!));
    expect(invoke.mock.calls.filter(([method]) => method === 'revisions.get')).toHaveLength(1);
    await click(button('Apply'));
    expect(invoke).toHaveBeenCalledWith('revisions.adopt', { projectId: 'p1', revisionId: 'candidate', expectedCurrentRevisionId: 'current' });
    expect(button('Select measures 1–2')).toBeDefined();
    expect(container.querySelector('[role=alert]')).toBeNull();
    expect(stage()).toBeNull();
  });

  it('reopens the first pending composition, then returns to the start after discard', async () => {
    detail.composerDraft = undefined;
    detail.revisions.push({ ...fixture().revisions[1]!, source: 'generation', runId: 'run' });
    detail.runs = [{ ...run('completed'), candidateRevisionId: 'candidate' }];
    await mount();
    expect(container.querySelector('.om-preview-slot')?.textContent).toContain('Read-only score');
    await click(button('Discard'));
    await click(button('Confirm discard'));
    expect(container.querySelector('.om-preview-slot')).toBeNull();
    expect(container.querySelector('.om-first-score')?.textContent).toContain('Start with a musical idea');
    expect(button('Export').disabled).toBe(true);
  });

  it.each(['cancelled', 'interrupted', 'failed'] as const)('stops the animation when %s and allows resuming', async status => {
    detail.runs = [run()];
    await mount();
    expect(container.querySelector('.om-first-score.is-composing')).not.toBeNull();
    await progress({ ...run(status), stage: status });
    expect(container.querySelector('.om-first-score.is-composing')).toBeNull();
    expect(container.querySelector('.om-score-area')?.textContent).not.toContain('Select measures');
    await click(button('Resume', container.querySelector('.om-score-area')!));
    expect(invoke).toHaveBeenCalledWith('runs.resume', { projectId: 'p1', runId: 'run' });
    expect(container.querySelector('.om-first-score.is-composing')).not.toBeNull();
  });

  it.each(['imported silence', 'manual music', 'editing'] as const)('keeps the player for %s', async situation => {
    if (situation === 'imported silence') detail.revisions[0]!.source = 'import';
    if (situation === 'manual music') detail.revisions[0]!.song = scoreFixture();
    detail.runs = [{ ...run(), kind: situation === 'editing' ? 'edit' : 'compose' }];
    await mount();
    expect(button('Select measures 1–2')).toBeDefined();
    expect(container.querySelector('.om-first-score')).toBeNull();
    expect(container.querySelector('.om-workspace-next')?.textContent).toContain('listen to the current score');
  });
});

describe('continued creation, review and export flow', () => {
  it('keeps the single-score view compact when the conversation is collapsed', async () => {
    detail.revisions = detail.revisions.slice(0, 1);
    await mount();
    expect(container.querySelector('.om-score-tabs')).toBeNull();
    await click(button('Collapse conversation'));
    expect(container.querySelector('.om-workspace-next')).toBeNull();
    expect(button('Expand conversation')).toBeDefined();
    expect(button('Select measures 1–2')).toBeDefined();
  });

  it('suppresses only the score title that repeats the project name across previews', async () => {
    detail.project.title = 'Café';
    const [current, candidate] = detail.revisions;
    current!.song = { ...current!.song, title: ' Cafe\u0301 ' };
    candidate!.song = { ...candidate!.song, title: 'Evening arrangement' };
    await mount();
    expect(container.querySelector('h1')?.textContent).toBe('Café');
    expect(container.querySelector('.om-player-slot[data-duplicate-score-title]')).not.toBeNull();
    await click(button('Candidate 1'));
    expect(container.querySelector('.om-preview-slot')?.hasAttribute('data-duplicate-score-title')).toBe(false);
    await click(button('Original'));
    expect(container.querySelector('.om-preview-slot')?.hasAttribute('data-duplicate-score-title')).toBe(true);
  });

  it('loops the changed track and measures and keeps that passage when comparing the original', async () => {
    const [original, candidate] = detail.revisions;
    const part = candidate!.identity!.entities[3]!;
    candidate!.changedPassages = [{ partId: part.id, measureIds: part.measures.map(measure => measure.id) }];
    await mount();
    await click(button('Candidate 1'));
    const loop = button('Loop Bass · 1–2 measures');
    expect(loop.hasAttribute('aria-current')).toBe(false);
    await click(loop);
    expect(loop.getAttribute('aria-current')).toBe('true');
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledExactlyOnceWith({ partId: 3, startMeasure: 0, endMeasure: 1 });
    await click(button('Original'));
    expect(playerContext.switchPreview).toHaveBeenCalledExactlyOnceWith(original, { partId: 3, startMeasure: 0, endMeasure: 1 });
    expect(loop.getAttribute('aria-current')).toBe('true');
  });

  it('uses the displayed revision for moved passage labels and disables candidate-only measures in the original', async () => {
    movePassageInCandidate();
    const candidate = detail.revisions[1]!;
    const part = candidate.identity!.entities[3]!;
    candidate.changedPassages = [
      { partId: part.id, measureIds: [part.measures[0]!.id] },
      { partId: part.id, measureIds: [part.measures[1]!.id] },
    ];
    await mount();
    await click(button('Candidate 1'));
    const moved = button('Loop New bass · Measure 2');
    await click(moved);
    expect(playerContext.playContextSelectionLoop).toHaveBeenLastCalledWith({ partId: 3, startMeasure: 1, endMeasure: 1 });
    await click(button('Original'));
    expect(playerContext.switchPreview).toHaveBeenLastCalledWith(detail.revisions[0], { partId: 3, startMeasure: 0, endMeasure: 0 });
    expect(button('Loop Bass · Measure 1')).toBe(moved);
    const missing = button('New bass · Measure 1 · Candidate only');
    expect(missing.disabled).toBe(true);
    await click(missing);
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledTimes(1);
    await click(moved);
    expect(playerContext.playContextSelectionLoop).toHaveBeenLastCalledWith({ partId: 3, startMeasure: 0, endMeasure: 0 });
    await click(button('Candidate'));
    expect(button('Loop New bass · Measure 2')).toBe(moved);
    expect(button('Loop New bass · Measure 1').disabled).toBe(false);
  });

  it('keeps the changed measure numbers visible for older candidates', async () => {
    detail.revisions[1]!.changedMeasures = [0, 1];
    await mount(); await click(button('Candidate 1'));
    expect(container.querySelector('.om-candidate-measures')?.textContent).toBe('Changed measures · 1, 2');
    expect(container.querySelector('.om-candidate-passages')).toBeNull();
  });

  it('locates a valid measure range, retries a pending player and only changes the selection', async () => {
    await mount();
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    expect(document.activeElement).toBe(field);
    expect(document.querySelector('.om-measure-navigator [aria-haspopup="menu"]')).toBeNull();
    expect(button('Go and select').disabled).toBe(true);
    await change(field, '2-3');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    await click(button('Go and select'));
    expect(playerContext.select).not.toHaveBeenCalled();
    await change(field, '１–２');
    playerContext.select.mockReturnValueOnce(false);
    await click(button('Go and select'));
    expect(document.querySelector('.om-measure-navigator [role="alert"]')?.textContent).toContain('not ready');
    await click(button('Go and select'));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(playerContext.select).toHaveBeenLastCalledWith({ partId: 3, startMeasure: 0, endMeasure: 1 });
    expect(playerContext.focusScore).toHaveBeenCalledOnce();
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Bass · 1–2 measures');
    expect(container.querySelector('.om-context-attachments')).toBeNull();
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('loops only the typed range on the chosen track and returns focus to the score', async () => {
    const { parts } = detail.revisions[0]!.song;
    parts.push({ ...structuredClone(parts[0]!), partId: 22, name: 'Other' });
    let finish!: () => void;
    playerContext.playContextSelectionLoop.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    await mount();
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    const loop = button('Loop range');
    expect(loop.type).toBe('button');
    expect(loop.disabled).toBe(true);
    await change(field, '2–3');
    await click(loop);
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
    await select('Track', 'Other');
    await change(field, '１ 至 ２');
    await act(async () => { loop.click(); loop.click(); });
    expect(loop.disabled).toBe(true);
    expect(loop.getAttribute('aria-busy')).toBe('true');
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledExactlyOnceWith({ partId: 22, startMeasure: 0, endMeasure: 1 });
    await act(async () => finish());
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(document.querySelector('.om-measure-navigator')).toBeNull();
    expect(playerContext.focusScore).toHaveBeenCalledOnce();
    expect(playerContext.select).not.toHaveBeenCalled();
    expect(readScoreBookmarks('p1')).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps the typed measure for retry after a loop fails without changing the previous selection', async () => {
    playerContext.playContextSelectionLoop.mockRejectedValueOnce(new Error('The score is still loading.'));
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    await change(field, '2');
    await click(button('Loop range'));
    expect(document.querySelector('.om-measure-navigator [role="alert"]')?.textContent).toContain('still loading');
    expect(field.value).toBe('2');
    expect(container.querySelector('.om-context-range')?.textContent).toContain('1–2 measures');
    await click(button('Loop range'));
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledTimes(2);
    expect(playerContext.playContextSelectionLoop).toHaveBeenLastCalledWith({ partId: 3, startMeasure: 1, endMeasure: 1 });
    expect(document.querySelector('.om-measure-navigator, [role="alert"]')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps ordinary range submission for selection without playback', async () => {
    await mount();
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    await change(field, '1-2');
    expect(field.form!.querySelector('button[type="submit"]')).toBe(button('Go and select'));
    await act(async () => field.form!.requestSubmit());
    expect(playerContext.select).toHaveBeenCalledExactlyOnceWith({ partId: 3, startMeasure: 0, endMeasure: 1 });
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
  });

  it('does not close a reopened picker when an earlier loop finishes starting', async () => {
    let finish!: () => void;
    playerContext.playContextSelectionLoop.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    await mount();
    await click(button('Go to measure'));
    await change(document.querySelector<HTMLInputElement>('.om-measure-navigator input')!, '2');
    await click(button('Loop range'));
    await click(button('Close', document.querySelector('.om-measure-navigator')!));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    await act(async () => finish());
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(document.activeElement).toBe(field);
    expect(playerContext.focusScore).not.toHaveBeenCalled();
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledOnce();
  });

  it('still reports a playback failure after the range picker was dismissed', async () => {
    let fail!: (error: Error) => void;
    playerContext.playContextSelectionLoop.mockReturnValueOnce(new Promise<void>((_, reject) => { fail = reject; }));
    await mount();
    await click(button('Go to measure'));
    await change(document.querySelector<HTMLInputElement>('.om-measure-navigator input')!, '2');
    await click(button('Loop range'));
    await click(button('Close', document.querySelector('.om-measure-navigator')!));
    await act(async () => fail(new Error('Playback failed')));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Playback failed');
    expect(document.querySelector('.om-measure-navigator')).toBeNull();
  });

  it('selects a named section directly on the chosen track without submitting the typed range', async () => {
    const score = detail.revisions[0]!.song;
    const part = score.parts[0]!;
    part.measures[0]!.marker = { text: 'Intro' };
    score.parts.push({ ...structuredClone(part), partId: 22, name: 'Other' });
    await mount();
    await click(button('Go to measure'));
    await select('Track', 'Other');
    await change(document.querySelector<HTMLInputElement>('.om-measure-navigator input')!, '1');
    await act(async () => {
      button('Sections').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    const items = document.querySelectorAll<HTMLElement>('[role="menuitem"]');
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain('1–2 measures');
    await click(items[0]!);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(playerContext.select).toHaveBeenCalledExactlyOnceWith({ partId: 22, startMeasure: 0, endMeasure: 1 });
    expect(playerContext.focusScore).toHaveBeenCalledOnce();
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Other · 1–2 measures');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('bookmarks the score selection once from the toolbar and stays in sync with the navigator', async () => {
    await mount();
    expect(container.querySelector('[aria-label="Bookmark selection"]')).toBeNull();
    await click(button('Select measures 1–2'));
    const add = button('Bookmark selection');
    await act(async () => { add.click(); add.click(); });
    expect(readScoreBookmarks('p1')).toEqual([expect.objectContaining({
      revisionId: 'current', startMeasure: 1, endMeasure: 2, label: 'Bass',
      measureIds: detail.revisions[0]!.identity!.entities[3]!.measures.map(measure => measure.id),
    })]);
    expect(button('Selection bookmarked').getAttribute('aria-disabled')).toBe('true');
    expect(document.querySelector('.om-measure-navigator')).toBeNull();
    expect(playerContext.select).not.toHaveBeenCalled();
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
    expect(invoke.mock.calls).toEqual([['settings.flushLocalStorage', undefined]]);
    await click(button('Go to measure'));
    expect(button('Bookmarked').getAttribute('aria-disabled')).toBe('true');
    await click(button('Remove bookmark Bass · 1–2 measures'));
    expect(button('Bookmark selection').getAttribute('aria-disabled')).not.toBe('true');
    await click(button('Undo removal'));
    await click(button('Cancel', document.querySelector('.om-measure-navigator')!));
    expect(button('Selection bookmarked').getAttribute('aria-disabled')).toBe('true');
    expect(readScoreBookmarks('p1')).toHaveLength(1);
    await click(button('Candidate 1'));
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
  });

  it('keeps a score selection and lets the user retry after a toolbar bookmark write fails', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    const add = button('Bookmark selection');
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Quota exceeded'); });
    try { await click(add); } finally { write.mockRestore(); }
    expect(container.querySelector('[role=alert]')?.textContent).toContain('Could not save');
    expect(readScoreBookmarks('p1')).toEqual([]);
    expect(playerContext.select).not.toHaveBeenCalled();
    await click(add);
    expect(container.querySelector('[role=alert]')).toBeNull();
    expect(readScoreBookmarks('p1')).toHaveLength(1);
  });

  it('keeps a project error visible after bookmarking, moving and retrying a passage loop', async () => {
    const part = detail.revisions[0]!.song.parts[0]!;
    part.measures.push(...structuredClone(part.measures));
    await mount();
    await click(button('Project settings'));
    invoke.mockRejectedValueOnce(new Error('Project folder unavailable'));
    await click(button('Save'));
    await click(button('Cancel', document.querySelector('[role=dialog]')!));
    const banner = () => container.querySelector('.om-banner[role=alert]')?.textContent;
    expect(banner()).toContain('Project folder unavailable');
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    expect(banner()).toContain('Project folder unavailable');
    await click(button('Next passage'));
    expect(banner()).toContain('Project folder unavailable');
    playerContext.playContextSelectionLoop.mockRejectedValueOnce(new Error('Loop unavailable'));
    await click(button('Loop selection'));
    expect(banner()).toContain('Loop unavailable');
    await click(button('Loop selection'));
    expect(banner()).toContain('Project folder unavailable');
    await click(button('Dismiss error'));
    expect(banner()).toBeUndefined();
  });

  it('protects unreadable and full bookmark collections in the selection toolbar', async () => {
    const key = bookmarkKey('p1');
    localStorage.setItem(key, 'damaged');
    await mount();
    await click(button('Select measures 1–2'));
    const add = button('Bookmark selection');
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.title).toContain('Could not read');
    await click(add);
    expect(container.querySelector('[role=alert]')?.textContent).toContain('Could not read');
    expect(localStorage.getItem(key)).toBe('damaged');
    const full = JSON.stringify(Array.from({ length: BOOKMARK_LIMIT }, (_, index) => ({
      id: String(index), revisionId: 'old', documentHash: 'old', partId: 'old',
      label: 'Bass', startMeasure: 1, endMeasure: 1, measureIds: ['first'],
    })));
    await act(async () => {
      localStorage.setItem(key, full);
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: full }));
    });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.title).toContain('limit');
    await click(add);
    expect(container.querySelector('[role=alert]')?.textContent).toContain('Bookmark limit reached');
    expect(localStorage.getItem(key)).toBe(full);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('steps to adjacent passages on the selected track without playing, editing or writing bookmarks', async () => {
    const parts = detail.revisions[0]!.song.parts;
    const longer = { ...structuredClone(parts[0]!), partId: 22, name: 'Second guitar' };
    longer.measures = Array.from({ length: 5 }, () => structuredClone(longer.measures[0]!));
    parts.push(longer);
    await mount();
    await click(button('Select measures 1–2'));
    expect(button('Previous passage').disabled).toBe(true);
    expect(button('Next passage').disabled).toBe(true);
    await click(button('Go to measure'));
    await select('Track', 'Second guitar');
    await click(button('Go and select'));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(button('Next passage').title).toContain('3–4');
    await click(button('Next passage'));
    expect(playerContext.select).toHaveBeenLastCalledWith({ partId: 22, startMeasure: 2, endMeasure: 3 });
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Second guitar · 3–4 measures');
    expect(button('Next passage').disabled).toBe(true);
    expect(button('Next passage').getAttribute('aria-description')).toContain('Only 1 of 2 measures available');
    await click(button('Next passage'));
    await click(button('Previous passage'));
    expect(playerContext.select).toHaveBeenLastCalledWith({ partId: 22, startMeasure: 0, endMeasure: 1 });
    expect(playerContext.select).toHaveBeenCalledTimes(3);
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
    expect(readScoreBookmarks('p1')).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('distinguishes two tracks with the same name, range and separate bookmark speeds', async () => {
    const source = scoreFixture();
    const bass = source.parts[0]!;
    bass.measures.push(...structuredClone(bass.measures));
    source.parts.push({ ...structuredClone(bass), partId: 0 });
    const { song, ...identity } = createDocument(source, 'same-name');
    Object.assign(detail.revisions[0]!, { song, identity });
    await mount();
    await click(button('Select measures 1–2'));
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Track 1 · Bass');
    await click(button('Bookmark selection'));
    await click(button('Go to measure'));
    await setBookmarkSpeed('Track 1 · Bass · 1–2 measures', '75%');
    await select('Track', 'Track 2 · Bass');
    await click(button('Go and select'));
    await click(button('Bookmark selection'));
    await click(button('Next passage'));
    expect(playerContext.select).toHaveBeenLastCalledWith({ partId: 0, startMeasure: 2, endMeasure: 3 });
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Track 2 · Bass · 3–4 measures');
    await click(button('Go to measure'));
    await click(button('Find bookmarks'));
    await change(input('Find bookmarks'), 'track 2');
    expect(document.querySelectorAll('.om-bookmark-locate')).toHaveLength(1);
    expect(button('Track 2 · Bass · 1–2 measures').disabled).toBe(false);
    await change(input('Find bookmarks'), 'Bass');
    await setBookmarkSpeed('Track 2 · Bass · 1–2 measures', '125%');
    expect(button('Bookmark speed Track 1 · Bass · 1–2 measures').textContent).toBe('75%');
    await click(button('Loop bookmark Track 2 · Bass · 1–2 measures'));
    expect(playerContext.playContextSelectionLoop).toHaveBeenLastCalledWith({ partId: 0, startMeasure: 0, endMeasure: 1 }, 125);
    await click(button('Go to measure'));
    await click(button('Loop bookmark Track 1 · Bass · 1–2 measures'));
    expect(playerContext.playContextSelectionLoop).toHaveBeenLastCalledWith({ partId: 3, startMeasure: 0, endMeasure: 1 }, 75);
    expect(readScoreBookmarks('p1')!.map(item => [item.label, item.speed])).toEqual([['Bass', 125], ['Bass', 75]]);
  });

  it('keeps the selection when the player is unavailable and blocks passage changes during loop startup', async () => {
    const part = detail.revisions[0]!.song.parts[0]!;
    part.measures = [...part.measures, ...structuredClone(part.measures)];
    await mount();
    await click(button('Select measures 1–2'));
    playerContext.select.mockReturnValueOnce(false);
    await click(button('Next passage'));
    expect(container.querySelector('[role=alert]')?.textContent).toContain('not ready');
    expect(container.querySelector('.om-context-range')?.textContent).toContain('1–2 measures');
    let finish!: () => void;
    playerContext.playContextSelectionLoop.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    await click(button('Loop selection'));
    expect(button('Next passage').disabled).toBe(true);
    await click(button('Next passage'));
    expect(playerContext.select).toHaveBeenCalledOnce();
    await act(async () => finish());
    await click(button('Next passage'));
    expect(container.querySelector('.om-context-range')?.textContent).toContain('3–4 measures');
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('saves the typed range independently of the selection and recalls its name on reopen', async () => {
    await mount();
    await click(button('Go to measure'));
    expect(button('Bookmark range').getAttribute('aria-disabled')).toBe('true');
    await change(document.querySelector<HTMLInputElement>('.om-measure-navigator input')!, '1-2');
    await click(button('Bookmark range'));
    await click(button('Bookmarked'));
    expect(readScoreBookmarks('p1')).toHaveLength(1);
    await click(button('Rename bookmark Bass · 1–2 measures'));
    await change(input('Bookmark name'), '  Check timing  ');
    await click(button('Save bookmark name'));
    expect(readScoreBookmarks('p1')?.[0]?.name).toBe('Check timing');
    await click(button('Cancel', document.querySelector('.om-measure-navigator')!));
    expect(playerContext.select).not.toHaveBeenCalled();
    expect(invoke.mock.calls).toEqual([['settings.flushLocalStorage', undefined], ['settings.flushLocalStorage', undefined]]);
    invoke.mockClear();
    await click(button('Go to measure'));
    await click(button('Check timing · Bass · 1–2 measures'));
    expect(playerContext.select).toHaveBeenCalledExactlyOnceWith({ partId: 3, startMeasure: 0, endMeasure: 1 });
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('handles shortcut, rename, removal and keyboard selection by bookmark identity when filtered', async () => {
    await mount();
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    expect(document.querySelector('[aria-label="Find bookmarks"]')).toBeNull();
    for (const position of ['1', '2']) {
      await change(field, position);
      await click(button('Bookmark range'));
    }
    const press = async (target: Element, key: string, options: KeyboardEventInit = {}) => {
      await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...options })); });
    };
    await press(field, 'f', { ctrlKey: true, isComposing: true });
    expect(document.querySelector('.om-score-bookmarks input')).toBeNull();
    await press(field, 'f', { metaKey: true });
    const search = input('Find bookmarks');
    expect(document.activeElement).toBe(search);
    await change(search, '1');
    await click(button('Rename bookmark Bass · Measure 1'));
    await change(input('Bookmark name'), 'First');
    await click(button('Save bookmark name'));
    expect(readScoreBookmarks('p1')?.map(item => item.name)).toEqual([undefined, 'First']);
    await click(button('Remove bookmark First · Bass · Measure 1'));
    expect(readScoreBookmarks('p1')?.map(item => item.startMeasure)).toEqual([2]);
    expect(document.activeElement).toBe(search);
    await press(search, 'Enter');
    expect(playerContext.select).not.toHaveBeenCalled();
    await change(search, '2');
    await press(search, 'Enter', { isComposing: true });
    expect(playerContext.select).not.toHaveBeenCalled();
    await press(search, 'Enter');
    expect(playerContext.select).toHaveBeenCalledExactlyOnceWith({ partId: 3, startMeasure: 1, endMeasure: 1 });
  });

  it('restores the last filtered removal in place, including after a failed storage write', async () => {
    await mount();
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    for (const range of ['1', '1-2', '2']) {
      await change(field, range);
      await click(button('Bookmark range'));
    }
    await click(button('Rename bookmark Bass · 1–2 measures'));
    await change(input('Bookmark name'), 'Review');
    await click(button('Save bookmark name'));
    const before = readScoreBookmarks('p1')!;
    await click(button('Find bookmarks'));
    await change(input('Find bookmarks'), 'Review');
    await click(button('Remove bookmark Review · Bass · 1–2 measures'));
    expect(readScoreBookmarks('p1')).toEqual([before[0], before[2]]);
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('full'); });
    try {
      await click(button('Undo removal'));
      expect(document.querySelector('.om-bookmark-undo [role=alert]')?.textContent).toContain('Could not save');
      expect(readScoreBookmarks('p1')).toEqual([before[0], before[2]]);
    } finally { set.mockRestore(); }
    await click(button('Undo removal'));
    expect(readScoreBookmarks('p1')).toEqual(before);
    expect(input('Find bookmarks').value).toBe('Review');
    expect(document.querySelector('.om-bookmark-undo')).toBeNull();
    expect(playerContext.select).not.toHaveBeenCalled();
  });

  it('does not substitute a measure match when the user removes the exact bookmark name', async () => {
    await mount();
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    for (const value of ['1', '2']) {
      await change(field, value);
      await click(button('Bookmark range'));
      await click(button(`Rename bookmark Bass · Measure ${value}`));
      await change(input('Bookmark name'), value === '1' ? 'Review A' : 'Review 1');
      await click(button('Save bookmark name'));
    }
    await click(button('Find bookmarks'));
    await change(input('Find bookmarks'), 'Review 1');
    await click(button('Remove bookmark Review 1 · Bass · Measure 2'));
    expect(document.querySelector('.om-bookmark-locate')).toBeNull();
    await change(input('Find bookmarks'), '1');
    expect(button('Review A · Bass · Measure 1')).toBeDefined();
    await click(button('Undo removal'));
    expect(readScoreBookmarks('p1')?.map(item => item.name)).toEqual(['Review 1', 'Review A']);
  });

  it('expires undo on the next successful bookmark change or closing the dialog', async () => {
    await mount();
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    for (const range of ['1', '2']) {
      await change(field, range);
      await click(button('Bookmark range'));
    }
    await click(button('Remove bookmark Bass · Measure 2'));
    await click(button('Rename bookmark Bass · Measure 1'));
    expect(button('Undo removal').disabled).toBe(true);
    await change(input('Bookmark name'), 'Intro');
    await click(button('Save bookmark name'));
    expect(document.querySelector('.om-bookmark-undo')).toBeNull();
    await click(button('Remove bookmark Intro · Bass · Measure 1'));
    expect(button('Undo removal').disabled).toBe(false);
    await click(button('Cancel', document.querySelector('.om-measure-navigator')!));
    await click(button('Go to measure'));
    expect(document.querySelector('.om-bookmark-undo')).toBeNull();
    expect(readScoreBookmarks('p1')).toEqual([]);
  });

  it('expires stale undo when another window saves a new bookmark speed, but ignores unrelated projects', async () => {
    await mount();
    await click(button('Go to measure'));
    const range = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    for (const value of ['1', '2']) {
      await change(range, value);
      await click(button('Bookmark range'));
    }
    await click(button('Remove bookmark Bass · Measure 2'));
    const remaining = readScoreBookmarks('p1')![0]!;
    const undo = button('Undo removal');
    await externalBookmarks([remaining], 'p2');
    expect(undo.isConnected).toBe(true);
    await externalBookmarks([{ ...remaining, speed: 80 }]);
    expect(document.querySelector('.om-bookmark-undo')).toBeNull();
    expect(button('Bookmark speed Bass · Measure 1').textContent).toBe('80%');
    expect(readScoreBookmarks('p1')).toEqual([{ ...remaining, speed: 80 }]);
  });

  it('protects another window’s rename while retaining the typed name for review', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    await externalBookmarks([{ ...readScoreBookmarks('p1')![0]!, name: 'Intro theme' }]);
    await click(button('Go to measure'));
    await click(button('Find bookmarks'));
    await change(input('Find bookmarks'), 'Intro theme');
    await click(button('Rename bookmark Intro theme · Bass · 1–2 measures'));
    await change(input('Bookmark name'), 'Local draft');
    const other = { ...readScoreBookmarks('p1')![0]!, name: 'From another window', speed: 90 };
    await externalBookmarks([other]);
    await click(button('Save bookmark name'));
    expect(readScoreBookmarks('p1')).toEqual([other]);
    expect(input('Bookmark name').value).toBe('Local draft');
    expect(document.querySelector('.om-score-bookmarks [role=alert]')?.textContent).toContain('changed');
    await click(button('Cancel rename'));
    expect(input('Find bookmarks').readOnly).toBe(false);
    await change(input('Find bookmarks'), '');
    expect(button('Bookmark speed From another window · Bass · 1–2 measures').textContent).toBe('90%');
  });

  it('keeps a speed saved by another window while renaming a bookmark without a name conflict', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    await click(button('Go to measure'));
    await click(button('Rename bookmark Bass · 1–2 measures'));
    await change(input('Bookmark name'), 'Verse');
    const original = readScoreBookmarks('p1')![0]!;
    await externalBookmarks([{ ...original, speed: 75 }]);
    await click(button('Save bookmark name'));
    expect(readScoreBookmarks('p1')).toEqual([{ ...original, name: 'Verse', speed: 75 }]);
  });

  it('explains attachment limits before adding a long selection while preserving loop playback', async () => {
    const score = detail.revisions[0]!;
    const part = score.song.parts[0]!;
    part.measures = Array.from({ length: 1025 }, () => structuredClone(part.measures[0]!));
    const { song: _song, ...identity } = createDocument(score.song, 'long-selection');
    score.identity = identity;
    await mount();
    const add = () => container.querySelector<HTMLButtonElement>('.om-context-add')!;
    await click(button('Select 1025'));
    expect(add().getAttribute('aria-disabled')).toBe('true');
    expect(add().getAttribute('aria-description')).toContain('1,024');
    expect(button('Loop selection').disabled).toBe(false);
    await click(add());
    expect(container.querySelector('.om-composer .om-context-chip')).toBeNull();
    await click(button('Select 1024'));
    expect(add().getAttribute('aria-disabled')).not.toBe('true');
    await click(add());
    expect(container.querySelector('.om-composer .om-context-chip')).toBeTruthy();
  });

  it('reports a failed bookmark storage read without blaming another window and allows a retry', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => { throw new Error('read blocked'); });
    try { await click(button('Bookmark selection')); } finally { read.mockRestore(); }
    expect(readScoreBookmarks('p1')).toEqual([]);
    expect(container.textContent).toContain('Check local storage');
    await click(button('Bookmark selection'));
    expect(readScoreBookmarks('p1')).toHaveLength(1);
  });

  it('refuses a stale bookmark write before another window’s storage event is delivered', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    await click(button('Go to measure'));
    const oldButton = button('Remove bookmark Bass · 1–2 measures');
    const other = [{ ...readScoreBookmarks('p1')![0]!, name: 'Saved elsewhere', speed: 90 }];
    localStorage.setItem(bookmarkKey('p1'), JSON.stringify(other));
    invoke.mockClear();
    await click(oldButton);
    expect(readScoreBookmarks('p1')).toEqual(other);
    expect(document.querySelector('.om-score-bookmarks [role=alert]')?.textContent).toContain('changed in another window');
    expect(button('Bookmark speed Saved elsewhere · Bass · 1–2 measures').textContent).toBe('90%');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('unlocks bookmark search after another window removes the item being renamed', async () => {
    await mount();
    await click(button('Go to measure'));
    const range = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    for (const value of ['1', '2']) {
      await change(range, value);
      await click(button('Bookmark range'));
    }
    await click(button('Find bookmarks'));
    await click(button('Rename bookmark Bass · Measure 2'));
    expect(input('Find bookmarks').readOnly).toBe(true);
    await externalBookmarks(readScoreBookmarks('p1')!.slice(1));
    expect(input('Find bookmarks').readOnly).toBe(false);
    expect(document.querySelector('.om-bookmark-edit')).toBeNull();
    expect(readScoreBookmarks('p1')).toHaveLength(1);
  });

  it('marks stale bookmarks unavailable and permits their removal without using their old numbers', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Go to measure'));
    await click(button('Bookmark range'));
    await click(button('Cancel', document.querySelector('.om-measure-navigator')!));
    const first = readScoreBookmarks('p1')![0]!;
    localStorage.setItem(bookmarkKey('p1'), JSON.stringify([{ ...first, revisionId: 'obsolete' }]));
    await click(button('Go to measure'));
    expect(button('Bass · 1–2 measures, unavailable in this revision').disabled).toBe(true);
    expect(document.querySelector('.om-bookmark-update, [aria-label^="Loop bookmark"]')).toBeNull();
    await click(button('Remove bookmark Bass · 1–2 measures'));
    expect(readScoreBookmarks('p1')).toEqual([]);
    await click(button('Undo removal'));
    expect(button('Bass · 1–2 measures, unavailable in this revision').disabled).toBe(true);
    expect(playerContext.select).not.toHaveBeenCalled();
    expect(container.querySelector('.om-context-range')?.textContent).toContain('1–2 measures');
  });

  function movePassageInCandidate() {
    const candidate = structuredClone(detail.revisions[1]!);
    detail.revisions[1] = candidate;
    const track = candidate.song.parts[0]!;
    track.name = 'New bass';
    track.measures.unshift(structuredClone(track.measures[0]!));
    candidate.identity!.entities[3]!.measures.unshift({ id: 'intro', voices: [] });
  }

  it('keeps both versions when a moved passage is already bookmarked at a different speed', async () => {
    movePassageInCandidate();
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    await click(button('Go to measure'));
    await setBookmarkSpeed('Bass · 1–2 measures', '75%');
    await click(button('Rename bookmark Bass · 1–2 measures'));
    await change(input('Bookmark name'), 'Phrase');
    await click(button('Save bookmark name'));
    await click(button('Cancel', document.querySelector('.om-measure-navigator')!));
    const [old] = readScoreBookmarks('p1')!;
    await click(button('Candidate 1'));
    await click(button('Apply'));
    await click(button('Go to measure'));
    await change(document.querySelector<HTMLInputElement>('.om-measure-navigator input')!, '2-3');
    await click(button('Go and select'));
    await click(button('Bookmark selection'));
    await click(button('Go to measure'));
    await setBookmarkSpeed('New bass · 2–3 measures', '90%');
    const [current] = readScoreBookmarks('p1')!;
    expect(current).toMatchObject({ revisionId: 'candidate', speed: 90 });
    await click(button('Find bookmarks'));
    await change(input('Find bookmarks'), 'Phrase');
    const locate = document.querySelector<HTMLButtonElement>('.om-bookmark-update')!;
    invoke.mockClear();
    playerContext.select.mockClear();
    await click(locate);
    expect(readScoreBookmarks('p1')).toEqual([current, old]);
    expect(invoke).not.toHaveBeenCalled();
    expect(locate.getAttribute('aria-label')).toBe('Go to existing bookmark New bass · 2–3 measures');
    expect(playerContext.select).toHaveBeenCalledExactlyOnceWith({ partId: 3, startMeasure: 1, endMeasure: 2 });
    expect(button('Previous passage').disabled).toBe(true);
    expect(button('Next passage').disabled).toBe(true);
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
    await click(button('Go to measure'));
    await click(button('Loop bookmark New bass · 2–3 measures'));
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledExactlyOnceWith({ partId: 3, startMeasure: 1, endMeasure: 2 }, 90);
    await click(button('Go to measure'));
    await click(button('Remove bookmark New bass · 2–3 measures'));
    await click(button('Update and go to Phrase · New bass · 2–3 measures'));
    expect(readScoreBookmarks('p1')).toEqual([{ ...old, documentHash: current.documentHash, revisionId: 'candidate',
      speed: 75, name: 'Phrase', label: 'New bass', startMeasure: 2, endMeasure: 3 }]);
  });

  it('keeps the known edit lineage for bookmarks and attachments when history search returns no matches', async () => {
    movePassageInCandidate();
    detail.pages = {};
    detail.revisionSummaries = detail.revisions.map(summaryOf);
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    invoke.mockImplementation(async (method, input) => {
      if (method === 'projects.page') return { revisions: [] };
      if (method === 'projects.open') return {
        ...detail, revisions: detail.revisions.filter(item => item.id === detail.project.currentRevisionId),
        revisionSummaries: detail.revisions.map(summaryOf),
      };
      return original(method, input);
    });
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    await click(button('Add to conversation'));
    await click(button('Candidate 1'));
    await click(button('Apply'));
    expect(button('Update to current version')).toBeDefined();
    await click(button('History'));
    await change(input('Search version history'), 'Not here');
    await act(async () => vi.advanceTimersByTimeAsync(181));
    expect(invoke).toHaveBeenCalledWith('projects.page', expect.objectContaining({ query: 'Not here' }));
    expect(document.querySelectorAll('.om-history article')).toHaveLength(0);
    await click(button('Close'));
    expect(button('Update to current version')).toBeDefined();
    await click(button('Go to measure'));
    expect(button('Update and go to New bass · 2–3 measures')).toBeDefined();
  });

  it('offers a moved bookmark only on confirmation and preserves the saved entry and selection on write failure', async () => {
    movePassageInCandidate();
    await mount();
    await click(button('Go to measure'));
    await change(document.querySelector<HTMLInputElement>('.om-measure-navigator input')!, '1-2');
    await click(button('Bookmark range'));
    await click(button('Rename bookmark Bass · 1–2 measures'));
    await change(input('Bookmark name'), 'Phrase');
    await click(button('Save bookmark name'));
    await click(button('Cancel', document.querySelector('.om-measure-navigator')!));
    const [old] = readScoreBookmarks('p1')!;
    await click(button('Candidate 1'));
    await click(button('Apply'));
    await click(button('Go to measure'));
    await click(button('Find bookmarks'));
    await change(input('Find bookmarks'), 'Phrase');
    expect(document.querySelector('[aria-label^="Loop bookmark"]')).toBeNull();
    const update = button('Update and go to Phrase · New bass · 2–3 measures');
    expect(update.textContent).toContain('2–3 measures');
    await act(async () => {
      input('Find bookmarks').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(readScoreBookmarks('p1')).toEqual([old]);
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    try {
      await click(update);
      expect(document.querySelector('.om-score-bookmarks [role=alert]')?.textContent).toContain('Could not save');
      expect(readScoreBookmarks('p1')).toEqual([old]);
      expect(playerContext.select).not.toHaveBeenCalled();
    } finally { write.mockRestore(); }
    await click(update);
    expect(playerContext.select).toHaveBeenCalledExactlyOnceWith({ partId: 3, startMeasure: 1, endMeasure: 2 });
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
    expect(readScoreBookmarks('p1')).toEqual([{ ...old, documentHash: expect.any(String), revisionId: 'candidate',
      label: 'New bass', startMeasure: 2, endMeasure: 3 }]);
    await click(button('Go to measure'));
    expect(button('Phrase · New bass · 2–3 measures').disabled).toBe(false);
    expect(document.querySelector('.om-bookmark-update')).toBeNull();
  });

  it('saves and updates speed for a single bookmark, applying it only to explicit loop playback', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    await click(button('Go to measure'));
    await change(document.querySelector<HTMLInputElement>('.om-measure-navigator input')!, '2');
    await click(button('Bookmark range'));
    const label = 'Bass · 1–2 measures';
    await setBookmarkSpeed(label, '85%');
    expect(button('Bookmark speed ' + label).textContent).toBe('85%');
    expect(readScoreBookmarks('p1')!.map(item => item.speed)).toEqual([undefined, 85]);
    await click(button(label));
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
    await click(button('Go to measure'));
    await setBookmarkSpeed(label, '90%');
    await click(button('Loop bookmark ' + label));
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledExactlyOnceWith({ partId: 3, startMeasure: 0, endMeasure: 1 }, 90);
    await click(button('Go to measure'));
    await setBookmarkSpeed(label, 'Use score speed · 100%');
    expect(readScoreBookmarks('p1')!.map(item => item.speed)).toEqual([undefined, undefined]);
    await click(button('Loop bookmark ' + label));
    expect(playerContext.playContextSelectionLoop).toHaveBeenLastCalledWith({ partId: 3, startMeasure: 0, endMeasure: 1 });
    expect(invoke.mock.calls.every(([method]) => method === 'settings.flushLocalStorage')).toBe(true);
  });

  it.each(['removed', 'renamed'] as const)('returns to search when the bookmark with an open speed menu is %s elsewhere', async action => {
    await mount();
    await click(button('Go to measure'));
    for (const range of ['1', '2']) {
      await change(document.querySelector<HTMLInputElement>('.om-measure-navigator input')!, range);
      await click(button('Bookmark range'));
    }
    const [second, first] = readScoreBookmarks('p1')!;
    const other = { ...first, speed: 95 };
    await externalBookmarks([{ ...second, name: 'Intro', speed: 75 }, other]);
    await click(button('Find bookmarks'));
    const query = input('Find bookmarks');
    await change(query, 'Intro');
    const trigger = button('Bookmark speed Intro · Bass · Measure 2');
    await act(async () => {
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    const item = document.querySelector<HTMLElement>('[role=menuitem]')!;
    await act(async () => item.focus());
    expect(document.activeElement).toBe(item);
    invoke.mockClear();
    const updated = action === 'removed' ? [other] : [{ ...second, name: 'Outro', speed: 80 }, other];
    await externalBookmarks(updated);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(document.querySelector('[role=menu]')).toBeNull();
    expect(document.activeElement === query).toBe(true);
    expect(query.value).toBe('Intro');
    await change(query, '1');
    expect(button('Bookmark speed Bass · Measure 1').textContent).toBe('95%');
    expect(readScoreBookmarks('p1')).toEqual(updated);
    expect(invoke).not.toHaveBeenCalled();
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
  });

  it('retains the search focus when the highlighted result disappears before opening its menu', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    const original = readScoreBookmarks('p1')!;
    await click(button('Go to measure'));
    await click(button('Find bookmarks'));
    const query = input('Find bookmarks');
    await change(query, 'Bass');
    await act(async () => {
      query.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement === button('Bass · 1–2 measures')).toBe(true);
    await externalBookmarks([]);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(document.activeElement === query).toBe(true);
    expect(query.value).toBe('Bass');
    expect(document.querySelector('.om-score-bookmarks')?.textContent).toContain('No matching bookmarks');
    await externalBookmarks(original);
    const range = document.querySelector<HTMLInputElement>('.om-measure-navigator form input')!;
    await act(async () => {
      button('Bass · 1–2 measures').focus();
      range.focus();
    });
    await externalBookmarks([]);
    expect(document.activeElement === range).toBe(true);
  });

  it('dismisses the speed menu before the active bookmark search or navigator on Escape', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    await click(button('Go to measure'));
    await click(button('Find bookmarks'));
    await change(input('Find bookmarks'), 'Bass');
    const trigger = button('Bookmark speed Bass · 1–2 measures');
    const key = async (element: Element, value: string) => {
      await act(async () => {
        element.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }));
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => vi.advanceTimersByTimeAsync(0));
    };
    await key(trigger, 'Enter');
    await key(document.querySelector('[role=menuitem]')!, 'Escape');
    expect(document.querySelector('[role=menu]')).toBeNull();
    expect(input('Find bookmarks').value).toBe('Bass');
    expect(document.activeElement).toBe(trigger);
    expect(readScoreBookmarks('p1')![0].speed).toBeUndefined();
    await key(trigger, 'Escape');
    expect(document.querySelector('.om-score-bookmarks input')).toBeNull();
    expect(button('Find bookmarks').isConnected).toBe(true);
    await key(button('Find bookmarks'), 'Escape');
    expect(document.querySelector('.om-measure-navigator')).toBeNull();
  });

  it('keeps the saved bookmark speed visible after failing to update it', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Bookmark selection'));
    await click(button('Go to measure'));
    const label = 'Bass · 1–2 measures';
    await setBookmarkSpeed(label, '80%');
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('full'); });
    try { await setBookmarkSpeed(label, '100%'); } finally { write.mockRestore(); }
    expect(document.querySelector('.om-score-bookmarks [role=alert]')?.textContent).toContain('Could not save');
    expect(button('Bookmark speed ' + label).textContent).toBe('80%');
    expect(readScoreBookmarks('p1')?.[0]?.speed).toBe(80);
  });

  it('loops the bookmarked range instead of the typed range, without starting twice or saving project changes', async () => {
    let finish!: () => void;
    playerContext.playContextSelectionLoop.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    await mount();
    await click(button('Go to measure'));
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    await change(field, '2');
    await click(button('Bookmark range'));
    await change(field, '1');
    invoke.mockClear();
    const loop = button('Loop bookmark Bass · Measure 2');
    await act(async () => { loop.click(); loop.click(); await vi.advanceTimersByTimeAsync(0); });
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledExactlyOnceWith({ partId: 3, startMeasure: 1, endMeasure: 1 });
    expect(playerContext.focusScore).toHaveBeenCalledOnce();
    expect(playerContext.select).not.toHaveBeenCalled();
    expect(document.querySelector('.om-measure-navigator')).toBeNull();
    await click(button('Go to measure'));
    expect(button('Loop bookmark Bass · Measure 2').disabled).toBe(true);
    expect(button('Bass · Measure 2').disabled).toBe(true);
    await act(async () => {
      document.querySelector('.om-measure-navigator input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    expect(document.querySelector('.om-score-bookmarks[data-searching]')).toBeNull();
    await act(async () => finish());
    expect(button('Loop bookmark Bass · Measure 2').disabled).toBe(false);
    expect(button('Bass · Measure 2').disabled).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('respects editing, composition and preview mode and keeps the selection on cancel', async () => {
    await mount();
    const shortcut = async (target: EventTarget, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'g', ctrlKey: true, ...init });
      await act(async () => { target.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(await shortcut(composer())).toBe(false);
    expect(await shortcut(window, { isComposing: true })).toBe(false);
    expect(await shortcut(window, { shiftKey: true })).toBe(false);
    await click(button('Select measures 1–2'));
    expect(await shortcut(window, { ctrlKey: false, metaKey: true })).toBe(true);
    const field = document.querySelector<HTMLInputElement>('.om-measure-navigator input')!;
    expect(field.value).toBe('1-2');
    await change(field, '2');
    await click(button('Cancel', document.querySelector('.om-measure-navigator')!));
    expect(playerContext.select).not.toHaveBeenCalled();
    expect(container.querySelector('.om-context-range')?.textContent).toContain('1–2 measures');
    await click(button('Candidate 1'));
    expect(container.querySelector('.om-locate-measures')).toBeNull();
    expect(await shortcut(window)).toBe(false);
  });

  it('keeps selection separate from document saving and explicitly attaches it to the composer', async () => {
    await mount();
    const header = container.querySelector('.om-score-tabs')!;
    expect(header.textContent).toContain('Current score');
    expect(header.textContent).not.toContain('tracks');
    expect(header.querySelector('.om-score-edit')).toBeNull();
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
    await click(button('Select measures 1–2'));
    expect(container.querySelector('.om-context-toolbar')?.textContent).toContain('Bass · 1–2 measures');
    expect(container.querySelector('.om-composer .om-context-attachments')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    await click(button('Add to conversation'));
    expect(container.querySelector('.om-composer .om-context-attachments')?.textContent).toContain('Bass · 1–2 measures');
    expect(playerContext.select).toHaveBeenLastCalledWith(undefined);
    expect(document.activeElement).toBe(composer());
    await act(async () => workspace.current!.flush());
    expect(invoke.mock.calls.filter(([method]) => method === 'revisions.save')).toHaveLength(0);
    expect(invoke).toHaveBeenCalledWith('drafts.save', expect.objectContaining({ draft: expect.objectContaining({ context: [expect.objectContaining({ revisionId: 'current', label: 'Bass', startMeasure: 1, endMeasure: 2 })] }) }));
  });

  it('can cancel a pending selection loop from the same button without writing to the project', async () => {
    let finish!: () => void;
    playerContext.playContextSelectionLoop.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    await mount();
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
    await click(button('Select measures 1–2'));

    const loop = button('Loop selection');
    await click(loop);
    expect(loop.disabled).toBe(false);
    expect(loop).toBe(button('Cancel audition'));
    await click(loop);
    expect(loop).toBe(button('Loop selection'));
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledOnce();
    await act(async () => finish());
    expect(loop.disabled).toBe(false);
    expect(container.querySelector('.om-composer .om-context-attachments')).toBeNull();
    expect(playerContext.select).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();

    await click(button('Candidate 1'));
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
    await click(button('Current score'));
    await click(button('Clear score selection'));
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
  });

  it('reports an unplayable selection and allows retrying the same passage', async () => {
    const message = 'The selected measures are not consecutive in playback order.';
    playerContext.playContextSelectionLoop.mockRejectedValueOnce(new Error(message));
    await mount();
    await click(button('Select measures 1–2'));

    const loop = button('Loop selection');
    await click(loop);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect(loop.disabled).toBe(false);
    await click(loop);

    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  async function openDynamicsMenu() {
    await act(async () => {
      button('Adjust dynamics').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    return document.querySelector<HTMLElement>('[role="menu"]')!;
  }
  async function chooseDynamics(option: string) {
    await openDynamicsMenu();
    const choice = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes(option));
    expect(choice).toBeDefined();
    await click(choice!);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  }

  it.each(['ppp', 'fff', 'rest'])('prevents ineffective local edits on a %s selection without submitting a candidate', async marking => {
    const part = detail.revisions[0]!.song.parts[0]!;
    for (const bar of part.measures) {
      if (marking === 'rest') bar.rest = true;
      else for (const beat of bar.voices[0]!.beats) beat.velocity = marking;
    }
    await mount();
    await click(button('Select measures 1–2'));
    const menu = await openDynamicsMenu();
    const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const disabled = items.filter(item => item.getAttribute('aria-disabled') === 'true');
    expect(disabled).toHaveLength(marking === 'rest' ? 4 : 2);
    if (marking === 'rest') {
      const hint = document.getElementById(menu.getAttribute('aria-describedby')!);
      expect(hint?.textContent).toContain('No note attacks');
    }
    else {
      expect(disabled.every(item => item.textContent?.includes(marking === 'ppp' ? 'Softer' : 'Louder'))).toBe(true);
      expect(menu.textContent).toContain(`8 notes · ${marking}`);
      expect(menu.textContent).toContain(marking === 'ppp' ? '→ pp' : '→ ff');
    }
    await click(disabled[0]!);
    expect(invoke).not.toHaveBeenCalled();
    expect(container.querySelector('.om-preview-slot')).toBeNull();
  });

  it('opens a local dynamics candidate on the selected track without a provider, then compares and applies it', async () => {
    const base = detail.revisions[0]!;
    const track = base.identity!.entities[3]!;
    const measureIds = track.measures.map(bar => bar.id);
    detail.composerDraft = { id: 'draft', prompt: 'Keep this question', kind: 'ask' };
    detail.revisions = [base];
    detail.revisionSummaries = [summaryOf(base)];
    await mount([]);
    expect(container.querySelector('[aria-label="Adjust dynamics"]')).toBeNull();
    await click(button('Select measures 1–2'));
    invoke.mockImplementationOnce(async () => {
      const candidate = {
        ...base, id: 'local-change', source: 'manual' as const, status: 'candidate' as const,
        parentId: base.id, dynamicsShift: -1 as const, summary: '力度 -1 档 · 第 1–2 小节 · Bass',
        changedPassages: [{ partId: track.id, measureIds }],
      };
      detail.revisions = [...detail.revisions, candidate];
      return candidate;
    });
    await chooseDynamics('Softer by 1 level');
    expect(invoke).toHaveBeenCalledWith('revisions.adjustDynamics', {
      projectId: 'p1', steps: -1, passage: expect.objectContaining({ revisionId: 'current', partId: track.id, measureIds, startMeasure: 1, endMeasure: 2 }),
    });
    expect(container.querySelector('.om-candidate-banner')?.textContent).toContain('Softer by 1 level');
    expect(container.querySelector('.om-candidate-changes')?.textContent).toContain('Softer by 1 level');
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
    expect(button('Candidate').getAttribute('aria-pressed')).toBe('true');
    expect(composer().value).toBe('Keep this question');
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('Loop Bass · 1–2 measures'));
    await click(button('Loop Bass · 1–2 measures'));
    const target = { partId: 3, startMeasure: 0, endMeasure: 1 };
    expect(playerContext.playContextSelectionLoop).toHaveBeenCalledWith(target);
    button('Candidate').focus();
    await act(async () => button('Candidate').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true })));
    expect(playerContext.switchPreview).not.toHaveBeenCalled();
    await act(async () => button('Candidate').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(document.activeElement).toBe(button('Original'));
    expect(playerContext.switchPreview).toHaveBeenCalledWith(base, target);
    await act(async () => button('Original').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(document.activeElement).toBe(button('Candidate'));
    expect(button('Candidate').getAttribute('aria-pressed')).toBe('true');
    await click(button('Apply'));
    expect(invoke).toHaveBeenCalledWith('revisions.adopt', { projectId: 'p1', revisionId: 'local-change', expectedCurrentRevisionId: 'current' });
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    expect(composer().value).toBe('Keep this question');
    expect(playerContext.select).toHaveBeenLastCalledWith(target);
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Bass · 1–2 measures');
    expect(playerContext.focusScore).toHaveBeenCalledOnce();
  });

  function markDynamicsChange() {
    const [base, next] = detail.revisions;
    const track = base!.identity!.entities[3]!;
    next!.source = 'manual';
    next!.dynamicsShift = 1;
    next!.changedPassages = [{ partId: track.id, measureIds: [track.measures[0]!.id] }];
    return next!;
  }

  it('keeps focus in the chat if the user starts typing before a dynamics request returns', async () => {
    const next = markDynamicsChange();
    detail.revisions = detail.revisions.slice(0, 1);
    await mount();
    await click(button('Select measures 1–2'));
    let finish!: () => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(next); }));
    await chooseDynamics('Louder by 1 level');
    composer().focus();
    await change(composer(), 'Keep typing');
    await act(async () => finish());
    expect(button('Candidate').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(composer());
    expect(composer().value).toBe('Keep typing');
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
  });

  it.each(['stale base', 'changed ID', 'no marking'] as const)('never carries over a local range with %s', async reason => {
    const next = markDynamicsChange();
    if (reason === 'stale base') next.parentId = 'older';
    if (reason === 'changed ID') next.changedPassages![0]!.measureIds = ['removed-measure'];
    if (reason === 'no marking') delete next.dynamicsShift;
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Candidate 1'));
    await click(button('Apply'));
    if (reason === 'stale base') await click(button('Confirm applying candidate'));
    expect(container.querySelector('.om-candidate-banner')).toBeNull();
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
    expect(playerContext.select).not.toHaveBeenCalled();
  });

  it('finishes adopting a saved revision even if reselecting the passage fails', async () => {
    markDynamicsChange();
    await mount();
    await click(button('Candidate 1'));
    playerContext.select.mockImplementationOnce(() => { throw new Error('Cannot reveal'); });
    await click(button('Apply'));
    expect(container.querySelector('.om-candidate-banner')).toBeNull();
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
    expect(container.textContent).toContain('select the passage again');
    expect(detail.project.currentRevisionId).toBe('candidate');
    expect(invoke.mock.calls.filter(([method]) => method === 'revisions.adopt')).toHaveLength(1);
  });

  it('restores the original selection and keyboard focus after discarding a local change', async () => {
    markDynamicsChange();
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Candidate 1'));
    await click(button('Discard'));
    button('Confirm discard').focus();
    await click(button('Confirm discard'));
    expect(playerContext.focusScore).toHaveBeenCalledOnce();
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Bass · 1–2 measures');
    expect(detail.project.currentRevisionId).toBe('current');
    expect(playerContext.playContextSelectionLoop).not.toHaveBeenCalled();
  });

  it('retains the range and allows retry after an unavailable dynamics change', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    invoke.mockRejectedValueOnce(new Error('片段没有可调整的起音，或力度已到极限。请更换片段或方向。'));
    await chooseDynamics('Louder by 2 levels');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Try a different passage');
    expect(container.querySelector('.om-context-range')?.textContent).toContain('Bass · 1–2 measures');
    expect(button('Adjust dynamics').disabled).toBe(false);
    expect(container.querySelector('.om-preview-slot')).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('keeps candidate and historical previews passive with no manual editing entry', async () => {
    await mount();
    const header = container.querySelector('.om-score-tabs')!;
    expect(header.querySelector('.om-score-edit')).toBeNull();
    await click(button('Candidate 1', header));
    expect(header.querySelector('.om-score-edit')).toBeNull();
    expect(container.querySelector('.om-context-toolbar')).toBeNull();
    expect(container.querySelector('.om-preview-slot')?.textContent).toContain('Read-only score');
    await click(button('Current score', header));
    expect(header.querySelector('.om-score-edit')).toBeNull();
    await click(button('History'));
    await click(button('Preview', document.querySelector('[role="dialog"]')!));
    expect(header.querySelector('.om-score-edit')).toBeNull();
    expect(container.querySelector('.om-history-preview-banner')).not.toBeNull();
    expect(playerContext.select).not.toHaveBeenCalled();
  });

  it('loads candidate scores on demand and requests additional candidate summaries by cursor', async () => {
    const revisions = structuredClone(detail.revisions);
    detail.revisionSummaries = revisions.map(({ song: _song, identity: _identity, editorRevision: _editor, selection: _selection, ...summary }) => summary);
    detail.revisions = [revisions[0]!];
    detail.pages = { candidates: { nextCursor: '100' } };
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    invoke.mockImplementation(async (method, input) => {
      if (method === 'revisions.get') return revisions.find(revision => revision.id === input.revisionId);
      if (method === 'projects.page') return { candidates: [{ ...detail.revisionSummaries![1]!, id: 'older-candidate', summary: 'Older candidate' }] };
      return original(method, input);
    });
    await mount();
    expect(invoke.mock.calls.some(([method]) => method === 'revisions.get')).toBe(false);
    await click(button('Review latest candidate'));
    expect(invoke).toHaveBeenCalledWith('revisions.get', { projectId: 'p1', revisionId: 'candidate' });
    await click(button('Load more candidates'));
    expect(invoke).toHaveBeenCalledWith('projects.page', expect.objectContaining({ projectId: 'p1', collection: 'candidates', cursor: '100', limit: 20 }));
    expect(container.querySelector('.om-candidate-list')?.textContent).toContain('Older candidate');
    expect(invoke.mock.calls.filter(([method]) => method === 'revisions.get')).toHaveLength(1);
  });

  it.each(['candidate', 'parent', 'error'])('ignores a late %s after returning to the current score', async result => {
    const other = { ...detail.revisions[1]!, id: 'other', parentId: result === 'parent' ? 'missing' : 'current' };
    detail.revisionSummaries = [...detail.revisions, other].map(({ song: _song, identity: _identity, editorRevision: _editor, selection: _selection, ...summary }) => summary);
    if (result === 'parent') detail.revisions.push(other);
    await mount();
    await click(button('Candidate 1'));
    let finish!: () => void;
    invoke.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => result === 'error' ? reject(new Error('Old preview failed'))
        : resolve(result === 'parent' ? { ...detail.revisions[0], id: 'missing' } : other);
    }));
    await click(button('Candidate 2'));
    expect(invoke).toHaveBeenCalledWith('revisions.get', { projectId: 'p1', revisionId: result === 'parent' ? 'missing' : 'other' });
    await click(button('Return to current score'));
    expect(container.querySelector('.om-preview-slot')).toBeNull();
    await act(async () => finish());
    expect(button('Current score').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.om-preview-slot')).toBeNull();
    expect(container.textContent).not.toContain('Old preview failed');
  });

  it('lets a newer preview replace a pending read without the old reply releasing its lock', async () => {
    const other = { ...detail.revisions[1]!, id: 'other', summary: 'Most recent edit' };
    const revisions = [...detail.revisions, other];
    detail.revisionSummaries = revisions.map(({ song: _song, identity: _identity, editorRevision: _editor, selection: _selection, ...summary }) => summary);
    detail.revisions = [revisions[0]!];
    await mount();
    let first!: () => void, second!: () => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { first = () => resolve(revisions[1]); }));
    invoke.mockImplementationOnce(() => new Promise(resolve => { second = () => resolve(other); }));
    await click(button('Candidate 1'));
    expect(button('Current score').disabled).toBe(false);
    await click(button('Candidate 2'));
    await act(async () => first());
    expect(button('Candidate 2').getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('.om-preview-slot')).toBeNull();
    await act(async () => second());
    expect(button('Candidate 2').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.om-candidate-banner')?.textContent).toContain('Most recent edit');
    expect(button('Apply').disabled).toBe(false);
  });

  it('keeps a discarded score read-only when reopened from a message after a compact refresh', async () => {
    detail.pages = {};
    detail.revisionSummaries = detail.revisions.map(summaryOf);
    detail.messages = [{ id: 'reply', projectId: 'p1', role: 'assistant', text: 'Edit', revisionId: 'candidate', createdAt: '' }];
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    invoke.mockImplementation(async (method, input) => {
      if (method === 'revisions.discard') return;
      if (method === 'projects.open') return { ...detail, revisions: [detail.revisions[0]], revisionSummaries: [detail.revisionSummaries![0]] };
      return original(method, input);
    });
    await mount();
    await click(button('Review candidate'));
    await click(button('Discard'));
    await click(button('Confirm discard'));
    await click(button('View this revision'));
    expect(container.querySelector('.om-preview-slot')).not.toBeNull();
    expect(container.querySelector('.om-candidate-actions')).toBeNull();
    expect(container.querySelector('.om-history-preview-banner')).not.toBeNull();
    expect(button('View this revision')).toBeDefined();
    expect(invoke).not.toHaveBeenCalledWith('revisions.adopt', expect.anything());
  });

  it.each(['apply', 'discard'])('does not revive a candidate after %s when a pending page arrives late', async action => {
    const [base, candidate] = detail.revisions;
    const stale = summaryOf(candidate!);
    const sibling = { ...stale, id: 'older', summary: 'Another edit' };
    detail.pages = { candidates: { nextCursor: 'previous' } };
    detail.revisionSummaries = [summaryOf(base!)];
    detail.revisions = [base!];
    detail.messages = [{ id: 'reply', projectId: 'p1', role: 'assistant', text: 'Edit', revisionId: 'candidate', createdAt: '' }];
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    let finish!: () => void;
    invoke.mockImplementation(async (method, input) => {
      if (method === 'projects.page' && input.collection === 'revisions') return { revisions: [] };
      if (method === 'projects.page') return new Promise(resolve => { finish = () => resolve({ candidates: [stale, sibling] }); });
      if (method === 'revisions.get') return candidate;
      if (method === 'revisions.discard') return;
      if (method === 'revisions.adopt') {
        const adopted = { ...candidate!, status: 'accepted' as const };
        detail.project = { ...detail.project, currentRevisionId: adopted.id };
        detail.revisions = [adopted];
        detail.revisionSummaries = [summaryOf(base!), summaryOf(adopted)];
        return adopted;
      }
      return original(method, input);
    });
    await mount();
    await click(button('Load more candidates'));
    await click(button('View this revision'));
    if (action === 'apply') await click(button('Apply'));
    else { await click(button('Discard')); await click(button('Confirm discard')); }
    expect(button('View this revision')).toBeDefined();
    await click(button('History'));
    await change(input('Search version history'), 'unmatched term');
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(invoke).toHaveBeenCalledWith('projects.page', expect.objectContaining({ collection: 'revisions', query: 'unmatched term' }));
    await click(button('Close'));
    await act(async () => finish());
    expect(container.querySelector('.om-candidate-list')?.textContent).toContain('Another edit');
    expect(container.querySelector('.om-candidate-list')?.textContent).not.toContain(stale.summary);
    expect(button('View this revision')).toBeDefined();
  });

  it('retains a touched cached candidate when loading its parent fills the revision cache', async () => {
    const candidate = { ...detail.revisions[1]!, parentId: 'uncached-parent' };
    detail.revisions = [detail.revisions[0]!, candidate, ...Array.from({ length: 6 }, (_, index) => ({ ...detail.revisions[0]!, id: `cached-${index}` }))];
    detail.revisionSummaries = detail.revisions.map(({ song: _song, identity: _identity, editorRevision: _editor, selection: _selection, ...summary }) => summary);
    detail.pages = {};
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    invoke.mockImplementation(async (method, input) => method === 'revisions.get' ? { ...detail.revisions[0]!, id: 'uncached-parent' } : original(method, input));
    await mount(); await click(button('Review latest candidate'));
    expect(container.querySelector('.om-candidate-banner')?.textContent).toContain('Lighter accompaniment');
    expect(container.querySelector('.om-preview-slot')?.textContent).toContain('Read-only score');
  });

  it('updates active run progress without reopening every project revision', async () => {
    detail.pages = {};
    await mount();
    await act(async () => { [...listeners].forEach(listener => listener({ seq: 1, type: 'run', projectId: 'p1', runId: 'run', payload: { ...run(), stage: 'arrange 2/4', usage: { calls: 3, inputTokens: 20, outputTokens: 10 } } })); await vi.advanceTimersByTimeAsync(130); });
    expect(container.querySelector('.om-run-card')?.textContent).toContain('Arranging parts 2/4');
    expect(invoke.mock.calls.some(([method]) => method === 'projects.open')).toBe(false);
    await act(async () => { [...listeners].forEach(listener => listener({ seq: 2, type: 'run', projectId: 'p1', runId: 'run', payload: run('completed') })); await vi.advanceTimersByTimeAsync(130); });
    expect(invoke).toHaveBeenCalledWith('projects.open', { projectId: 'p1', compact: true });
  });

  it('debounces history and export filters independently when they change close together', async () => {
    detail.pages = { revisions: { nextCursor: '100' }, artifacts: { nextCursor: '90' } };
    detail.artifacts = [artifact()];
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    invoke.mockImplementation(async (method, input) => method === 'projects.page' ? {} : original(method, input));
    await mount(); await click(button('History'));
    await change(input('Search version history'), 'Needle');
    await click(button('Close'));
    await click(button('Export'));
    await change(input('Search exports'), 'Audio');
    const search = input('Search exports');
    search.focus();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(invoke).toHaveBeenCalledWith('projects.page', expect.objectContaining({ collection: 'revisions', query: 'Needle', source: 'all' }));
    expect(invoke).toHaveBeenCalledWith('projects.page', expect.objectContaining({ collection: 'artifacts', query: 'Audio', format: 'all' }));
    expect(document.activeElement).toBe(search);
    await click(button('Close'));
    await click(button('Export'));
    expect(input('Search exports').value).toBe('Audio');
    await click(button('Clear export filters'));
    expect(input('Search exports').value).toBe('');
  });

  it('preserves the consumed history cursor across project refreshes', async () => {
    detail.revisionSummaries = detail.revisions.map(({ song: _song, identity: _identity, editorRevision: _editor, selection: _selection, ...summary }) => summary);
    detail.pages = { revisions: { nextCursor: '100' } };
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    invoke.mockImplementation(async (method, input) => method === 'projects.page' ? { revisions: [], nextCursor: '50' } : original(method, input));
    await mount(); await click(button('History')); await click(button('Load earlier revisions'));
    await click(button('Close'));
    await act(async () => { [...listeners].forEach(listener => listener({ seq: 1, type: 'project', projectId: 'p1', payload: {} })); await vi.advanceTimersByTimeAsync(130); });
    await click(button('History')); await click(button('Load earlier revisions'));
    expect(invoke.mock.calls.filter(([method]) => method === 'projects.page').map(([, input]) => input.cursor)).toEqual(['100', '50']);
  });

  it('waits for an in-flight project update before allowing navigation or native close to flush', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const original = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => unknown;
    invoke.mockImplementation(async (method, input) => { if (method === 'projects.update') await gate; return original(method, input); });
    await mount(); await click(button('Project settings'));
    await change(input('Project name'), 'Renamed after save');
    await click(button('Save'));
    let flushed = false;
    const flushing = workspace.current!.flush().then(() => { flushed = true; });
    await act(async () => Promise.resolve());
    expect(flushed).toBe(false);
    await act(async () => { release(); await flushing; });
    expect(flushed).toBe(true);
    expect(container.querySelector('h1')?.textContent).toBe('Renamed after save');
  });
  it('remembers the conversation layout and restores the composer through its explicit action', async () => {
    localStorage.setItem('openmusic.chat-collapsed', 'true');
    detail.revisions = [];
    detail.project.currentRevisionId = undefined;
    await mount();
    expect(container.querySelector('#openmusic-chat')?.hasAttribute('hidden')).toBe(true);
    await click(button('Describe your music'));
    expect(container.querySelector('#openmusic-chat')?.hasAttribute('hidden')).toBe(false);
    expect(document.activeElement).toBe(composer());
    expect(localStorage.getItem('openmusic.chat-collapsed')).toBe('false');
    await click(button('Collapse conversation'));
    expect(localStorage.getItem('openmusic.chat-collapsed')).toBe('true');
  });

  it('returns focus to the conversation toggle when the assistant hides itself', async () => {
    await mount();
    const hide = button('Hide assistant');
    hide.focus();
    await click(hide);
    const reopen = button('Expand conversation');
    expect(container.querySelector('#openmusic-chat')?.hasAttribute('hidden')).toBe(true);
    expect(document.activeElement).toBe(reopen);
    await click(reopen);
    expect(container.querySelector('#openmusic-chat')?.hasAttribute('hidden')).toBe(false);
  });

  it('takes the next action to the newest waiting candidate without applying it', async () => {
    detail.revisions.push({ ...detail.revisions[1]!, id: 'latest', createdAt: '2026-11-01', summary: 'Newest arrangement' });
    await mount();
    expect(container.querySelector('.om-workspace-next')?.textContent).toContain('2 candidates ready');
    await click(button('Review latest candidate'));
    expect(container.querySelector('.om-candidate-banner')?.textContent).toContain('Newest arrangement');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('shows the saved project brief beside the conversation', async () => {
    detail.project.constraints = 'Keep the original key.\nPlayable by beginners.';
    await mount();
    const brief = container.querySelector('.om-workspace-brief')!;
    expect(brief.querySelector('summary')?.textContent).toBe('Creative brief');
    expect(brief.querySelector('p')?.textContent).toBe(detail.project.constraints);
  });

  it('shows the exact request and lets users reuse it without losing their unsent draft', async () => {
    detail.runs.push({ ...run('failed'), prompt: 'Make the bass softer', kind: 'edit' });
    detail.messages.push({ id: 'request', projectId: 'p1', role: 'user', text: 'Make the bass softer', runId: 'run', createdAt: '2026-10-29' });
    invoke.mockImplementationOnce(async method => method === 'runs.request' ? { run: detail.runs[0], message: detail.messages[0] } : undefined);
    detail.composerDraft = { id: 'mine', kind: 'compose', prompt: 'An idea for later' };
    await mount();
    expect(container.querySelector('.om-run-request')?.textContent).toContain('Edit score');
    expect(container.querySelector('.om-run-request p')?.textContent).toBe('Make the bass softer');
    await click(button('Edit request'));
    expect(composer().value).toBe('Make the bass softer');
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    await change(composer(), 'Make the bass and guitar softer');
    await click(button('Undo replacement'));
    expect(composer().value).toBe('An idea for later');
  });

  it('shows where to repair a missing key before submitting the draft', async () => {
    const settingsAction = vi.fn();
    await mount([{ ...profiles[0]!, hasKey: false }], settingsAction);
    await change(composer(), 'Soften the bass');
    expect(button('Send').disabled).toBe(true);
    expect(container.querySelector('.om-composer [role="alert"]')?.textContent).toContain('“Fixture API” needs an API key.');
    await click(button('Manage models'));
    expect(settingsAction).toHaveBeenCalledOnce();
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    expect(composer().value).toBe('Soften the bass');
  });

  it('looks up the original range of an older request before replacing the current draft', async () => {
    detail.runs.push({ ...run('failed'), kind: 'edit', prompt: 'Soften the bass' });
    detail.composerDraft = { id: 'mine', kind: 'edit', prompt: 'A new draft', execution: { durationSeconds: 30, difficulty: 'intermediate', maxCalls: 64 } };
    const original = detail.revisions[0]!;
    const part = original.identity!.entities[3]!;
    const context = [{ id: 'previous', revisionId: original.id, documentHash: 'original-hash', partId: part.id, label: 'Bass', startMeasure: 1, endMeasure: 1, measureIds: [part.measures[0]!.id] }];
    await mount();

    invoke.mockResolvedValueOnce(null);
    await click(button('Reuse this request'));
    expect(composer().value).toBe('A new draft');
    expect(container.querySelector('.om-banner.om-error')?.textContent).toContain('score scope could not be restored');

    invoke.mockResolvedValueOnce({ run: detail.runs[0], message: { id: 'request', projectId: 'p1', role: 'user', runId: 'run', text: 'Soften the bass', context } });
    await click(button('Reuse this request'));
    expect(invoke).toHaveBeenCalledWith('runs.request', { projectId: 'p1', runId: 'run' });
    expect(composer().value).toBe('Soften the bass');
    expect(container.querySelector('.om-composer .om-context-chip')?.textContent).toContain('Bass');
    expect(button('Send').disabled).toBe(true);
    await click(button('Undo replacement'));
    expect(composer().value).toBe('A new draft');
  });

  it('keeps edits made during an older request lookup and allows an explicit retry', async () => {
    const previous = { ...run('failed'), kind: 'edit' as const, prompt: 'Old request' };
    detail.runs.push(previous);
    detail.composerDraft = { id: 'mine', kind: 'edit', prompt: 'New draft' };
    await mount();
    const result = { run: previous, message: { id: 'request', projectId: 'p1', role: 'user', runId: 'run', text: previous.prompt, context: [] } };
    let finish!: () => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(result); }));
    await click(button('Reuse this request'));
    await change(composer(), 'Latest draft');
    await act(async () => finish());
    expect(composer().value).toBe('Latest draft');
    expect(container.querySelector('.om-draft-replaced')).toBeNull();
    await act(async () => workspace.current!.flush());
    expect(invoke).toHaveBeenCalledWith('drafts.save', expect.objectContaining({ draft: expect.objectContaining({ prompt: 'Latest draft' }) }));
    invoke.mockResolvedValueOnce(result);
    await click(button('Reuse this request'));
    expect(composer().value).toBe('Old request');
    await click(button('Undo replacement'));
    expect(composer().value).toBe('Latest draft');
  });

  it('opens the next empty draft in edit mode after adopting a composition', async () => {
    detail.composerDraft = { id: 'mine', kind: 'compose', prompt: '' };
    await mount();
    await click(button('Candidate 1'));
    await click(button('Apply'));
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toContain('Edit score');
    await act(async () => workspace.current!.flush());
    expect(invoke).toHaveBeenCalledWith('drafts.save', expect.objectContaining({ draft: expect.objectContaining({ kind: 'edit', prompt: '' }) }));
  });

  it('keeps a new draft editable while a saved-version preview blocks score-bound requests', async () => {
    await mount(); await click(button('Candidate 1'));
    await change(composer(), 'Edit this passage');
    expect(button('Send').disabled).toBe(true);
    await act(async () => composer().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })));
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    await click(button('Current score'));
    expect(composer().value).toBe('Edit this passage');
    expect(button('Send').disabled).toBe(false);
  });

  it('returns to the latest messages after the user sends from an older reading position', async () => {
    await mount();
    const scroll = container.querySelector<HTMLElement>('.om-chat-scroll')!;
    Object.defineProperties(scroll, { scrollHeight: { value: 1000 }, clientHeight: { value: 200 } });
    await act(async () => { scroll.scrollTop = 10; scroll.dispatchEvent(new Event('scroll', { bubbles: true })); });
    await change(composer(), 'Try a different ending');
    await click(button('Send'));
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ prompt: 'Try a different ending' }));
    expect(scroll.scrollTop).toBe(scroll.scrollHeight);
  });

  it('prevents another stop request while cancellation is already pending', async () => {
    detail.runs.push(run()); await mount();
    await click(button('Stop generation'));
    expect(button('Stopping generation').disabled).toBe(true);
    await click(button('Stopping generation'));
    expect(invoke.mock.calls.filter(([method]) => method === 'runs.cancel')).toHaveLength(1);
  });

  it('compares candidate and original track and measure counts', async () => {
    const candidate = detail.revisions[1]!;
    candidate.song = { ...candidate.song, parts: [candidate.song.parts[0]!, { ...candidate.song.parts[0]!, partId: 7, measures: [candidate.song.parts[0]!.measures[0]!] }] };
    await mount(); await click(button('Candidate 1'));
    expect(container.querySelector('.om-score-overview')?.textContent).toBe('2 tracks · 2 measures · Original: 1 track · 2 measures');
  });

  it('asks before applying a candidate based on an earlier version and supports continuing comparison', async () => {
    detail.revisions[1]!.parentId = 'earlier';
    await mount(); await click(button('Candidate 1')); await click(button('Apply'));
    expect(container.querySelector('.om-candidate-warning')?.textContent).toContain('whole candidate');
    expect(container.querySelector('.om-apply-confirm')).not.toBeNull();
    expect(invoke.mock.calls.some(([method]) => method === 'revisions.adopt')).toBe(false);
    await click(button('Keep comparing'));
    expect(container.querySelector('.om-apply-confirm')).toBeNull();
    expect(container.querySelector('.om-candidate-banner')).not.toBeNull();
  });

  it('binds confirmed candidate replacement to the current saved version', async () => {
    detail.revisions[1]!.parentId = 'earlier';
    await mount(); await click(button('Candidate 1')); await click(button('Apply')); await click(button('Confirm applying candidate'));
    expect(invoke).toHaveBeenCalledWith('revisions.adopt', { projectId: 'p1', revisionId: 'candidate', expectedCurrentRevisionId: 'current', allowStaleBase: true });
    expect(container.querySelector('.om-candidate-banner')).toBeNull();
  });

  it('adopts a candidate without saving a manual revision and marks old context as stale', async () => {
    detail.composerDraft = { id: 'draft', kind: 'edit', prompt: 'Lighter bass' };
    await mount(); await click(button('Select measures 1–2')); await click(button('Add to conversation'));
    await click(button('Candidate 1')); await click(button('Apply'));
    expect(invoke.mock.calls.some(([method]) => method === 'revisions.save')).toBe(false);
    expect(invoke).toHaveBeenCalledWith('revisions.adopt', { projectId: 'p1', revisionId: 'candidate', expectedCurrentRevisionId: 'current' });
    expect(container.querySelector('.om-apply-confirm')).toBeNull();
    expect(container.querySelector('.om-context-chip.is-stale')?.textContent).toContain('select again');
    expect(container.querySelector('#generation-error')?.textContent).toContain('unavailable passages');
    await click(button('Send'));
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
  });

  it('never marks an ordinary candidate adoption as an allowed stale replacement', async () => {
    await mount(); await click(button('Candidate 1')); await click(button('Apply'));
    expect(invoke).toHaveBeenCalledWith('revisions.adopt', { projectId: 'p1', revisionId: 'candidate', expectedCurrentRevisionId: 'current' });
    const adoption = invoke.mock.calls.find(([method]) => method === 'revisions.adopt')!;
    expect(adoption[1]).not.toHaveProperty('allowStaleBase');
  });

  it('requires an explicit confirmation even when the current revision is absent', async () => {
    detail.project.currentRevisionId = undefined;
    await mount(); await click(button('Candidate 1')); await click(button('Apply'));
    expect(container.querySelector('.om-apply-confirm')).not.toBeNull();
    expect(invoke.mock.calls.some(([method]) => method === 'revisions.adopt')).toBe(false);
    await click(button('Confirm applying candidate'));
    expect(invoke).toHaveBeenCalledWith('revisions.adopt', { projectId: 'p1', revisionId: 'candidate', expectedCurrentRevisionId: undefined, allowStaleBase: true });
  });

  it('filters history by source without losing its search term', async () => {
    detail.revisions.push({ ...detail.revisions[0]!, id: 'manual', source: 'manual', summary: 'Bass refined' });
    await mount(); await click(button('History')); await change(input('Search version history'), 'Bass');
    await select('Filter revision source', 'Manual edits');
    expect(document.querySelectorAll('.om-history article')).toHaveLength(1);
    expect(document.querySelector('.om-history')?.textContent).toContain('Bass refined');
    await select('Filter revision source', 'Imported scores');
    expect(document.querySelectorAll('.om-history article')).toHaveLength(0);
    expect(input('Search version history').value).toBe('Bass');
  });

  it('pages long revision histories and resets the visible page when searching', async () => {
    detail.revisions = Array.from({ length: 25 }, (_, index) => ({ ...detail.revisions[0]!, id: index === 0 ? 'current' : `r-${index}`, summary: `Revision ${index}` }));
    await mount(); await click(button('History'));
    expect(document.querySelectorAll('.om-history article')).toHaveLength(20);
    await click(button('Show more revisions (5 remaining)'));
    expect(document.querySelectorAll('.om-history article')).toHaveLength(25);
    await change(input('Search version history'), 'Revision');
    expect(document.querySelectorAll('.om-history article')).toHaveLength(20);
  });

  it('finds exports by filename and format and offers recovery from an empty result', async () => {
    detail.artifacts = [{ ...artifact(), id: 'midi' }, { ...artifact(), id: 'audio', format: 'wav', name: 'New melody.wav' }];
    await mount(); await click(button('Export'));
    await select('Filter export format', 'WAV');
    expect(document.querySelectorAll('.om-artifact-item')).toHaveLength(1);
    expect(document.querySelector('.om-artifact-item')?.textContent).toContain('New melody.wav');
    await change(input('Search exports'), 'not there');
    expect(document.querySelectorAll('.om-artifact-item')).toHaveLength(0);
    await click(button('Clear export filters'));
    expect(document.querySelectorAll('.om-artifact-item')).toHaveLength(2);
  });

  it('pages previously exported files', async () => {
    detail.artifacts = Array.from({ length: 24 }, (_, index) => ({ ...artifact(), id: `a-${index}`, name: `melody-${index}.mid` }));
    await mount(); await click(button('Export'));
    expect(document.querySelectorAll('.om-artifact-item')).toHaveLength(20);
    await click(button('Show more exports (4 remaining)'));
    expect(document.querySelectorAll('.om-artifact-item')).toHaveLength(24);
  });

  it('keeps a generated artifact retryable when the system save fails', async () => {
    await mount(); await click(button('Export'));
    const normal = invoke.getMockImplementation()! as (method: ApiMethod, value: Record<string, unknown>) => Promise<unknown>;
    invoke.mockImplementation(async (method: ApiMethod, value: Record<string, unknown>) => {
      if (method === 'exports.saveAs') throw new Error('Destination is unavailable');
      return normal(method, value);
    });
    await click(document.querySelector<HTMLElement>('.om-export-grid button')!);
    expect(document.querySelector('.om-artifact-item')?.textContent).toContain('Old melody.mid');
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('Retry saving from Previous exports');
    invoke.mockImplementation(normal);
    await click(document.querySelector<HTMLElement>('.om-artifact-item button')!);
    expect(invoke.mock.calls.filter(([method]) => method === 'exports.create')).toHaveLength(1);
    expect(document.querySelector('.om-export-notice')?.textContent).toContain('File saved as requested');
  });

  it.each(['new', 'previous'] as const)('reports the sample credits when saving a %s WAV export', async source => {
    const rendered: Artifact = {
      ...artifact(), format: 'wav', name: 'Melody.wav', path: '/fixture/Melody.wav',
      credits: { filename: 'Melody.credits.txt', sha256: 'credits-fixture', bytes: 128 },
    };
    if (source === 'previous') detail.artifacts.push(rendered);
    const normal = invoke.getMockImplementation()! as (method: ApiMethod, input: Record<string, unknown>) => Promise<unknown>;
    invoke.mockImplementation(async (method: ApiMethod, input: Record<string, unknown>) => {
      if (method !== 'exports.create') return normal(method, input);
      detail.artifacts.push(rendered);
      return rendered;
    });
    await mount(); await click(button('Export'));
    const saveButton = source === 'previous' ? button('Melody.wav')
      : [...document.querySelectorAll<HTMLButtonElement>('.om-export-grid button')].find(item => item.textContent?.startsWith('WAV'))!;
    await click(saveButton);
    expect(invoke).toHaveBeenCalledWith('exports.saveAs', { projectId: 'p1', artifactId: 'export' });
    expect(document.querySelector('.om-export-notice')?.textContent).toContain('sample credits (.credits.txt) were saved to the selected folder');
  });

  it('names the format being exported and blocks duplicate format actions', async () => {
    await mount(); await click(button('Export'));
    let complete!: (value: Artifact) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const wav = [...document.querySelectorAll<HTMLButtonElement>('.om-export-grid button')].find(item => item.textContent?.startsWith('WAV'))!;
    await click(wav);
    expect(document.querySelector('.om-export-grid')?.getAttribute('aria-busy')).toBe('true');
    expect(wav.textContent).toContain('Exporting');
    expect(wav.disabled).toBe(true);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Preparing your WAV export');
    await act(async () => complete({ ...artifact(), format: 'wav' }));
    expect(document.querySelector('.om-export-grid')?.getAttribute('aria-busy')).toBe('false');
  });

  it('keeps attached score context visible through settings and sends stable references with the request', async () => {
    detail.composerDraft = { id: 'draft', kind: 'edit', prompt: 'Softer bass' };
    const part = detail.revisions[0]!.identity!.entities[3]!;
    await mount(); await click(button('Select measures 1–2')); await click(button('Add to conversation'));
    await click(button('Creation settings')); await click(button('Done'));
    expect(document.querySelector('.om-generation-options')).toBeNull();
    expect(container.querySelector('.om-composer .om-context-attachments')?.textContent).toContain('Bass · 1–2 measures');
    await click(button('Bass · 1–2 measures'));
    expect(playerContext.select).toHaveBeenLastCalledWith({ partId: 3, startMeasure: 0, endMeasure: 1 });
    await click(button('Send'));
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ kind: 'edit', prompt: 'Softer bass', baseRevisionId: 'current', context: [expect.objectContaining({ revisionId: 'current', partId: part.id, measureIds: part.measures.map(measure => measure.id) })] }));
    expect(invoke.mock.calls.some(([method]) => method === 'revisions.save')).toBe(false);
  });

  it('distinguishes unsent draft persistence from score saving', async () => {
    await mount(); await change(composer(), 'A new unsent idea');
    expect(container.querySelector('.om-composer-context')?.textContent).toContain('Saving draft');
    await act(async () => workspace.current!.flush());
    expect(container.querySelector('.om-composer-context')?.textContent).toContain('Draft saved locally');
    expect(composer().value).toBe('A new unsent idea');
  });
});
