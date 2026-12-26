// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiMethod, AppEvent, Artifact, ProjectDetail, Run, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';
import { scoreFixture } from './score-fixture';
import { createDocument } from '../packages/engine/src/core/identity';
import { documentHash } from '../packages/engine/src/document';
import { bookmarkKey } from '../apps/desktop/src/renderer/workspace/score-bookmarks';
import { captureScoreContext } from '../apps/desktop/src/renderer/score-context';

const playerContext = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock('../apps/desktop/src/renderer/PlayerPane', async () => {
  const React = await import('react');
  return { PlayerPane: React.forwardRef(function ProductPlayer({ initial, onContextSelection, preview }: {
    initial: ScoreSnapshot; preview?: boolean;
    onContextSelection?: (selection?: { partId: number; startMeasure: number; endMeasure: number }) => void;
  }, ref) {
    React.useImperativeHandle(ref, () => ({ snapshot: () => initial, restore: vi.fn(), pause: vi.fn(), mix: () => undefined,
      selectContext: (selection?: { partId: number; startMeasure: number; endMeasure: number }) => { playerContext.select(selection); onContextSelection?.(selection); },
    }));
    return preview ? <p>Read-only score</p> : <button onClick={() => onContextSelection?.({ partId: initial.song.parts[0]!.partId, startMeasure: 0, endMeasure: 1 })}>Select measures 1–2</button>;
  }) };
});
import { Workspace, type WorkspaceHandle } from '../apps/desktop/src/renderer/Workspace';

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
function singleMeasurePassages(count: number) {
  const score = detail.revisions[0]!;
  const part = score.song.parts[0]!;
  part.measures = Array.from({ length: count }, () => structuredClone(part.measures[0]!));
  const { song: _song, ...identity } = createDocument(score.song, 'workspace-test');
  score.identity = identity;
  return Array.from({ length: count }, (_, index) => captureScoreContext(score, score.id, {
    partId: part.partId, startMeasure: index, endMeasure: index,
  })!);
}
function run(status: Run['status'] = 'running'): Run {
  return { id: 'run', projectId: 'p1', profileId: 'provider', kind: 'compose', prompt: 'Fixture', status, stage: 'compose 1/4', createdAt: '2026-10-29', updatedAt: '2026-10-29', usage: { calls: 2, inputTokens: 20, outputTokens: 10 }, maxCalls: 8 };
}
function artifact(): Artifact {
  return { id: 'export', projectId: 'p1', revisionId: 'old', format: 'mid', name: 'Old melody.mid', createdAt: '2026-10-28', sha256: 'fixture', path: '/fixture/melody.mid' };
}
beforeEach(() => {
  playerContext.select.mockReset();
  localStorage.removeItem('openmusic.chat-collapsed');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  detail = fixture(); listeners = new Set();
  invoke = vi.fn(async (method: ApiMethod, input: Record<string, unknown>) => {
    if (method === 'projects.open') return structuredClone(detail);
    if (method === 'runs.events') return [];
    if (method === 'drafts.save') return input.draft;
    if (method === 'projects.update') { detail.project = { ...detail.project, title: String(input.title), constraints: String(input.constraints) }; return detail.project; }
    if (method === 'revisions.discard') { detail.revisions[1]!.status = 'discarded'; return detail.revisions[1]; }
    if (method === 'runs.cancel') { detail.runs[0] = { ...detail.runs[0]!, stage: 'cancelling' }; return detail.runs[0]; }
    if (method === 'runs.resume') { detail.runs[0] = { ...detail.runs[0]!, status: 'running' }; return detail.runs[0]; }
    if (method === 'runs.request') {
      const run = detail.runs.find(item => item.id === input.runId);
      const message = detail.messages.find(item => item.runId === input.runId && item.role === 'user');
      return run && message ? { run, message } : null;
    }
    if (method === 'exports.create') return artifact();
    if (method === 'exports.saveAs') return true;
    return {};
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, subscribe: (listener: (event: AppEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); } } });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
async function mount(availableProfiles = profiles, onSettings = vi.fn()) { await act(async () => root.render(<Workspace ref={workspace} initial={detail} profiles={availableProfiles} settings={settings} theme="light" t={t} onImport={vi.fn()} onSettings={onSettings} onProjectsChanged={vi.fn()} />)); }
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
async function shortcut(options: KeyboardEventInit = {}) { await act(async () => composer().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true, ...options }))); }
async function emitRefresh() { await act(async () => { for (const listener of listeners) listener({ seq: 1, type: 'backend', payload: {} }); }); }
async function openCreationSettings() {
  const trigger = button('Creation settings');
  trigger.focus();
  await click(trigger);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}
async function closeCreationSettings() {
  await click(button('Done'));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}
async function selectMode(label: string) {
  await act(async () => {
    container.querySelector('[aria-label="Creation mode"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(0);
  });
  const option = [...document.querySelectorAll('[role="option"]')].find(item => item.textContent?.trim() === label)!;
  await act(async () => { option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await vi.advanceTimersByTimeAsync(0); });
}

describe('workspace product interactions', () => {
  it('starts new band generation with a visible style and the exact selected ensemble', async () => {
    detail.project.template = 'band';
    detail.composerDraft = { id: 'band-draft', kind: 'compose', prompt: 'A warm groove' };
    await mount();
    expect(container.querySelector('[aria-label="Music style"]')).not.toBeNull();
    expect(container.querySelector('.om-generation-instruments summary')?.textContent).toContain('4 selected');
    await click(container.querySelector<HTMLElement>('.om-generation-instruments summary')!);
    await click(button('Rhythm guitar'));
    await click(button('Keyboard'));
    await act(async () => {
      button('Music style').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      const jazz = [...document.querySelectorAll('[role="option"]')].find(item => item.textContent?.trim() === 'Jazz')!;
      jazz.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => workspace.current!.flush());
    expect(invoke.mock.calls.filter(([method]) => method === 'drafts.save').at(-1)![1]).toMatchObject({ draft: { execution: { styleId: 'jazz', instruments: ['主音吉他', '贝斯', '鼓', '键盘'] } } });
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ styleId: 'jazz', instruments: ['主音吉他', '贝斯', '鼓', '键盘'] }));
    expect(container.querySelector('[aria-label="Music style"]')?.textContent).toBe('Jazz');
  });

  it('restores a custom instrument and style without replacing them with the current score tracks', async () => {
    detail.composerDraft = { id: 'restored', kind: 'compose', prompt: 'Keep the duet', version: 2, execution: {
      profileId: 'provider', durationSeconds: 30, difficulty: 'intermediate', maxCalls: 64, styleId: 'folk', instruments: ['手风琴', '原声吉他'],
    } };
    await mount();
    expect(button('手风琴').getAttribute('aria-checked')).toBe('true');
    expect(button('Acoustic guitar').getAttribute('aria-checked')).toBe('true');
    await click(container.querySelector<HTMLElement>('.om-generation-instruments summary')!);
    await click(button('手风琴'));
    expect(button('手风琴').getAttribute('aria-checked')).toBe('false');
    await click(button('手风琴'));
    expect(button('手风琴').getAttribute('aria-checked')).toBe('true');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ styleId: 'folk', instruments: ['原声吉他', '手风琴'] }));
  });

  it('persists an empty ensemble as an unfinished draft and blocks submission until an instrument is chosen', async () => {
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'A solo' };
    await mount();
    await click(container.querySelector<HTMLElement>('.om-generation-instruments summary')!);
    await click(button('Clear', container.querySelector('.om-generation-preferences')!));
    expect(button('Send').disabled).toBe(true);
    await shortcut();
    await act(async () => workspace.current!.flush());
    expect(invoke.mock.calls.filter(([method]) => method === 'drafts.save').at(-1)![1]).toMatchObject({ draft: { execution: { instruments: [] } } });
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    expect(container.textContent).toContain('Choose at least one instrument.');
    await click(button('Keyboard'));
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ instruments: ['键盘'] }));
  });

  it.each([['piano', '钢琴', 'Piano'], ['guitar', '吉他', 'Guitar']] as const)('keeps %s defaults available for older drafts even after deselection', async (template, instrument, label) => {
    detail.project.template = template;
    detail.composerDraft = { id: 'legacy', kind: 'compose', prompt: 'An older solo' };
    await mount();
    await click(container.querySelector<HTMLElement>('.om-generation-instruments summary')!);
    await click(button(label));
    expect(button(label).getAttribute('aria-checked')).toBe('false');
    expect(button('Send').disabled).toBe(true);
    await selectMode('Edit score');
    expect(container.querySelector('.om-generation-preferences')).toBeNull();
    await selectMode('Compose');
    expect(button(label).getAttribute('aria-checked')).toBe('false');
    await click(container.querySelector<HTMLElement>('.om-generation-instruments summary')!);
    await click(button(label));
    expect(button(label).getAttribute('aria-checked')).toBe('true');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ styleId: 'auto', instruments: [instrument] }));
  });

  it('shows run preferences and restores them on reuse while undo brings back the current draft choices', async () => {
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'My current idea', execution: { profileId: 'provider', durationSeconds: 30, difficulty: 'advanced', maxCalls: 64, styleId: 'rock', instruments: ['贝斯'] } };
    detail.runs = [{ ...run('completed'), prompt: 'Previous jazz piece', composition: { styleId: 'jazz', durationSeconds: 45, difficulty: 'easy', instruments: ['键盘', '萨克斯'] } }];
    await mount();
    expect(container.querySelector('.om-run-composition')?.textContent).toContain('Jazz · 45s');
    expect(container.querySelector('.om-run-composition')?.textContent).toContain('Keyboard · Saxophone');
    await click(button('Reuse this request'));
    expect(composer().value).toBe('Previous jazz piece');
    expect(button('Music style').textContent).toBe('Jazz');
    await act(async () => workspace.current!.flush());
    expect(invoke.mock.calls.filter(([method]) => method === 'drafts.save').at(-1)![1]).toMatchObject({ draft: { execution: { styleId: 'jazz', difficulty: 'beginner', durationSeconds: 45, instruments: ['键盘', '萨克斯'] } } });
    await click(button('Undo replacement'));
    expect(composer().value).toBe('My current idea');
    expect(button('Music style').textContent).toBe('Rock');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ styleId: 'rock', instruments: ['贝斯'], difficulty: 'advanced' }));
  });

  it.each([true, false])('reuses the original request context and clears unrelated draft references (saved context: %s)', async hasSavedContext => {
    const score = detail.revisions[0]!;
    const part = score.identity!.entities[3]!;
    const reference = (id: string, measure: number) => ({ id, revisionId: 'current', documentHash: documentHash(score.song), partId: part.id,
      measureIds: [part.measures[measure]!.id], label: 'Bass', startMeasure: measure + 1, endMeasure: measure + 1 });
    const currentContext = [reference('current-reference', 0)];
    const originalContext = hasSavedContext ? [reference('original-reference', 1)] : [];
    detail.composerDraft = { id: 'draft', kind: 'edit', prompt: 'My current idea', context: currentContext };
    detail.runs = [{ ...run('completed'), kind: 'edit', prompt: 'Older request' }];
    detail.messages = [{ id: 'old-request', projectId: 'p1', role: 'user', text: 'Older request', runId: 'run', createdAt: '2026-10-29',
      ...(hasSavedContext ? { context: originalContext } : {}) }];
    await mount();
    expect(container.querySelector('.om-composer .om-context-attachments')?.textContent).toContain('Bass · Measure 1');
    await click(button('Reuse this request'));
    expect(composer().value).toBe('Older request');
    const attachments = container.querySelector('.om-composer .om-context-attachments');
    if (hasSavedContext) expect(attachments?.textContent).toContain('Bass · Measure 2');
    else expect(attachments).toBeNull();
    await click(button('Undo replacement'));
    expect(composer().value).toBe('My current idea');
    expect(container.querySelector('.om-composer .om-context-attachments')?.textContent).toContain('Bass · Measure 1');
    await click(button('Reuse this request')); await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ kind: 'edit', prompt: 'Older request', context: originalContext }));
  });

  it('restores a context-only draft after inserting an example for a new score', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Add to conversation'));
    await click(button('Make the accompaniment lighter'));
    expect(container.querySelector('.om-composer .om-context-chip')).not.toBeNull();
    await click(button('Undo replacement'));
    expect(composer().value).toBe('');
    await click(button('Write a warm piece'));
    expect(container.querySelector('.om-composer .om-context-chip')).toBeNull();
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toBe('Compose');
    await click(button('Undo replacement'));
    expect(composer().value).toBe('');
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toBe('Edit score');
    expect(container.querySelector('.om-composer .om-context-chip')?.textContent).toContain('Bass · 1–2 measures');
  });

  it('labels an existing attachment on the score and lets keyboard users remove and re-add it', async () => {
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Add to conversation'));
    await click(button('Bass · 1–2 measures'));
    await click(button('Attached, go to draft'));
    expect(container.querySelectorAll('.om-composer .om-context-chip')).toHaveLength(1);
    await click(button('Remove passage: Bass · 1–2 measures'));
    expect(document.activeElement).toBe(composer());
    await click(button('Add to conversation'));
    expect(container.querySelectorAll('.om-composer .om-context-chip')).toHaveLength(1);
  });

  it('keeps two recent attachments visible without truncating the submitted scope or hiding message history', async () => {
    const context = singleMeasurePassages(8);
    detail.composerDraft = { id: 'next', kind: 'edit', prompt: 'Lighter', context };
    detail.messages = [{ id: 'previous', projectId: 'p1', role: 'user', text: 'Previous', context, createdAt: '' }];
    await mount();
    const visible = () => [...container.querySelectorAll('.om-composer .om-context-locate')].map(item => item.textContent);
    expect(visible()).toEqual(['Bass · Measure 7', 'Bass · Measure 8']);
    expect(container.querySelectorAll('.om-message .om-context-chip')).toHaveLength(8);
    expect(button('Add passage').disabled).toBe(true);
    const show = button('Show 6 more passages');
    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(show.getAttribute('aria-controls')!)).toBe(container.querySelector('.om-composer .om-context-attachments'));
    await click(show);
    expect(show.getAttribute('aria-expanded')).toBe('true');
    expect(visible()).toHaveLength(8);
    const first = button('Edit passage: Bass · Measure 1');
    first.focus();
    await act(async () => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true, cancelable: true })));
    expect(visible()).toHaveLength(8);
    expect(document.activeElement).toBe(first);
    await act(async () => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(show);
    expect(visible()).toHaveLength(2);
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ context }));
  });

  it('undoes range changes in order without restoring old text or intercepting text undo', async () => {
    const context = singleMeasurePassages(2);
    detail.composerDraft = { id: 'next', kind: 'edit', prompt: 'First', context };
    await mount();
    await click(button('Remove passage: Bass · Measure 1'));
    await click(button('Edit passage: Bass · Measure 2'));
    await change(input('Measure or range'), '1-2');
    await click(button('Replace passage'));
    await change(composer(), 'Keep my new prompt');
    await openCreationSettings();
    await change(input('Maximum calls'), '15');
    await closeCreationSettings();
    const key = new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true });
    await act(async () => composer().dispatchEvent(key));
    expect(key.defaultPrevented).toBe(false);
    expect(button('Edit passage: Bass · 1–2 measures')).toBeDefined();
    await click(button('Undo passage change'));
    expect(document.activeElement).toBe(composer());
    expect(button('Edit passage: Bass · Measure 2')).toBeDefined();
    expect(container.querySelectorAll('.om-composer .om-context-chip')).toHaveLength(1);
    await click(button('Undo removal'));
    expect(container.querySelectorAll('.om-composer .om-context-chip')).toHaveLength(2);
    expect(composer().value).toBe('Keep my new prompt');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ prompt: 'Keep my new prompt', maxCalls: 15, context }));
    expect(container.querySelector('.om-draft-replaced')).toBeNull();
  });

  it('requires an explicit whole-score edit after removing the last passage and drops obsolete undo actions', async () => {
    const context = singleMeasurePassages(1);
    detail.composerDraft = { id: 'next', kind: 'edit', prompt: 'Lighter', context };
    await mount();
    await click(button('Remove passage: Bass · Measure 1'));
    expect(button('Send').disabled).toBe(true);
    await click(button('Undo removal'));
    expect(button('Send').disabled).toBe(false);
    await click(button('Remove passage: Bass · Measure 1'));
    await click(button('Edit whole score'));
    expect(container.textContent).not.toContain('Undo removal');
    expect(button('Send').disabled).toBe(false);
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ kind: 'edit', context: [] }));
  });

  it('updates only unambiguous stale attachments together, preserving order, collisions and undo', async () => {
    const context = singleMeasurePassages(7);
    const [first, second, third] = context;
    const previous = context.slice(0, 4).map(item => ({ ...item, revisionId: 'older' }));
    previous[3] = { ...previous[3]!, documentHash: 'unrelated' };
    const duplicate = { ...third!, id: 'other', revisionId: 'also-older' };
    const passages = [...previous, duplicate, ...context.slice(4)];
    detail.composerDraft = { id: 'next', kind: 'edit', prompt: 'Lighter', context: passages };
    await mount();
    expect(container.querySelectorAll('.om-composer .om-context-chip.is-stale')).toHaveLength(5);
    expect(button('Send').disabled).toBe(true);
    await click(button('Update 2 passages to current version'));
    expect(container.querySelectorAll('.om-composer .om-context-chip.is-stale')).toHaveLength(3);
    expect(button('Send').disabled).toBe(true);
    await act(async () => workspace.current!.flush());
    expect(invoke).toHaveBeenCalledWith('drafts.save', expect.objectContaining({
      draft: expect.objectContaining({ context: [first, second, ...passages.slice(2)] }),
    }));
    await click(button('Undo passage update'));
    expect(container.querySelectorAll('.om-composer .om-context-chip.is-stale')).toHaveLength(5);
    expect(button('Update 2 passages to current version')).toBeDefined();
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
  });

  it('retires a previous mode undo after a new passage has been attached', async () => {
    const [first] = singleMeasurePassages(2);
    detail.composerDraft = { id: 'choose', kind: 'edit', context: [first], prompt: 'Only the new passage' };
    await mount();
    await selectMode('Compose');
    expect(button('Undo mode change')).toBeDefined();
    await selectMode('Edit score');
    await click(button('Add passage'));
    await change(input('Measure or range'), '2');
    await click(button('Add passage', document.querySelector('.om-passage-picker')!));
    expect(container.querySelector('.om-composer .om-context-locate')?.textContent).toContain('Measure 2');
    expect(container.querySelector('.om-composer')?.textContent).not.toContain('Undo mode change');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({
      context: [expect.objectContaining({ startMeasure: 2, endMeasure: 2 })],
    }));
  });

  it('can undo switching an in-progress composition draft to a passage edit', async () => {
    detail.composerDraft = { id: 'next', kind: 'compose', prompt: 'A draft in progress' };
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Add for editing'));
    expect(composer().value).toBe('A draft in progress');
    expect(container.querySelector('.om-context-chip')).toBeTruthy();
    await change(composer(), 'My updated idea');
    await openCreationSettings();
    await change(input('Maximum calls'), '15');
    await closeCreationSettings();
    await click(button('Undo mode change'));
    expect(composer().value).toBe('My updated idea');
    expect(container.querySelector('.om-context-chip')).toBeNull();
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toContain('Compose');
    await act(async () => workspace.current!.flush());
    expect(invoke).toHaveBeenCalledWith('drafts.save', expect.objectContaining({
      draft: expect.objectContaining({ kind: 'compose', prompt: 'My updated idea', execution: expect.objectContaining({ maxCalls: 15 }) }),
    }));
  });

  it('keeps a repeated draft passage visible for correction, with a single audition and no duplicate submission', async () => {
    const context = singleMeasurePassages(4);
    const duplicate = { ...context[0]!, id: 'extra' };
    detail.composerDraft = { id: 'mine', kind: 'edit', prompt: 'Fix this', context: [context[0]!, duplicate, ...context.slice(1)] };
    await mount();
    const warning = container.querySelector('.om-composer .om-context-chip.is-stale')!;
    expect(warning?.textContent).toContain('Already attached');
    expect(warning.querySelector('.om-context-audition')).toBeNull();
    expect(button('Send').disabled).toBe(true);
    await shortcut();
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
    await click(button('Remove passage: Bass · Measure 1', warning));
    expect(button('Send').disabled).toBe(false);
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ context }));
  });

  it.each([true, false])('preserves the passage requirement across Compose and reopening (removed first: %s)', async remove => {
    const context = singleMeasurePassages(1);
    detail.composerDraft = { id: 'mine', kind: 'edit', prompt: 'Only this bar', context };
    await mount();
    if (remove) await click(button('Remove passage: Bass · Measure 1'));
    await selectMode('Compose');
    expect(button('Send').disabled).toBe(false);
    await act(async () => workspace.current!.flush());
    const saved = invoke.mock.calls.filter(([method]) => method === 'drafts.save').at(-1)![1] as { draft: ProjectDetail['composerDraft'] };
    await act(async () => root.render(null));
    detail.composerDraft = saved.draft;
    await mount();
    await selectMode('Edit score');
    expect(button('Send').disabled).toBe(true);
    await shortcut();
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
    await click(button('Edit whole score'));
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ kind: 'edit', context: [], prompt: 'Only this bar' }));
  });

  it('does not silently merge an outdated passage into another attached range', async () => {
    const score = detail.revisions[0]!;
    const current = captureScoreContext(score, 'current', { partId: 3, startMeasure: 0, endMeasure: 0 })!;
    const older = { ...current, id: 'older', revisionId: 'earlier' };
    detail.composerDraft = { id: 'next', kind: 'edit', prompt: 'Lighter still', context: [older, current] };
    await mount();
    expect(container.textContent).not.toContain('Update to current version');
    expect(container.querySelectorAll('.om-composer .om-context-chip')).toHaveLength(2);
    expect(container.textContent).toContain('Already attached');
    expect(button('Send').disabled).toBe(true);
    await click(button('Remove passage: Bass · Measure 1', container.querySelector('.om-context-chip.is-stale')!));
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ context: [current] }));
  });

  it('offers the score selection explicitly across tracks without saving until confirmed', async () => {
    const score = detail.revisions[0]!;
    score.song.parts.push({ ...structuredClone(score.song.parts[0]!), partId: 4 });
    const { song: _song, ...identity } = createDocument(score.song, 'two-tracks');
    score.identity = identity;
    const original = captureScoreContext(score, score.id, { partId: 4, startMeasure: 1, endMeasure: 1 })!;
    detail.composerDraft = { id: 'next', kind: 'edit', prompt: 'Keep my notes', context: [original] };
    await mount();
    await click(button('Select measures 1–2'));
    const edit = button('Edit passage: Track 2 · Bass · Measure 2');
    await click(edit);
    expect(input('Measure or range').value).toBe('2');
    const use = button('Use score selection');
    expect(use.getAttribute('aria-description')).toBe('Track 1 · Bass · 1–2 measures');
    await click(use);
    expect(input('Measure or range').value).toBe('1-2');
    expect(document.activeElement).toBe(input('Measure or range'));
    expect(button('Track').textContent).toContain('Track 1 · Bass');
    expect(edit.isConnected).toBe(true);
    await click(button('Cancel', document.querySelector('.om-passage-picker')!));
    expect(composer().value).toBe('Keep my notes');
    await click(edit);
    expect(input('Measure or range').value).toBe('2');
    await click(button('Use score selection'));
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    await click(button('Replace passage'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(document.activeElement).toBe(composer());
    const updated = button('Edit passage: Track 1 · Bass · 1–2 measures');
    updated.focus();
    await act(async () => { frames.forEach(callback => callback(16)); });
    expect(document.activeElement).toBe(updated);
    await change(composer(), 'Keep my newer notes');
    await click(button('Undo passage change'));
    expect(composer().value).toBe('Keep my newer notes');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ context: [original] }));
  });

  it('ignores an unchanged passage even on form submission and never offers a duplicate score selection', async () => {
    const score = detail.revisions[0]!;
    const context = [captureScoreContext(score, score.id, { partId: 3, startMeasure: 0, endMeasure: 1 })!,
      captureScoreContext(score, score.id, { partId: 3, startMeasure: 1, endMeasure: 1 })!];
    detail.composerDraft = { id: 'same', kind: 'ask', prompt: 'Keep this', context };
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Edit passage: Bass · Measure 2'));
    const form = document.querySelector<HTMLFormElement>('.om-passage-picker')!;
    expect(form.textContent).not.toContain('Use score selection');
    expect(button('Replace passage').disabled).toBe(true);
    await change(input('Measure or range'), '２ 至 ２');
    expect(button('Replace passage').disabled).toBe(true);
    await act(async () => form.requestSubmit());
    expect(form.isConnected).toBe(true);
    await click(button('Cancel', form));
    expect(container.querySelector('.om-draft-replaced')).toBeNull();
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ draftId: 'same', context }));
  });

  it('shows the score range before replacing a lost passage and leaves it unselected until requested', async () => {
    const score = detail.revisions[0]!;
    const lost = { ...captureScoreContext(score, 'earlier', { partId: 3, startMeasure: 1, endMeasure: 1 })!,
      measureIds: ['removed-measure'] };
    detail.composerDraft = { id: 'lost', kind: 'edit', prompt: 'Keep my request', context: [lost] };
    await mount();
    await click(button('Select measures 1–2'));
    await click(button('Reselect passage'));
    const picker = document.querySelector<HTMLFormElement>('.om-passage-picker')!;
    expect(input('Measure or range').value).toBe('');
    expect(button('Replace passage').disabled).toBe(true);
    expect(picker.querySelector('[role=status]')?.textContent).toContain('Bass · 1–2 measures');
    await act(async () => picker.requestSubmit());
    expect(picker.isConnected).toBe(true);
    await click(button('Use score selection'));
    expect(input('Measure or range').value).toBe('1-2');
    expect(picker.querySelector('[role=status]')?.textContent).not.toContain('Bass · 1–2 measures');
    await click(button('Replace passage'));
    expect(button('Send').disabled).toBe(false);
    await click(button('Undo passage change'));
    expect(button('Send').disabled).toBe(true);
    expect(button('Reselect passage')).toBeDefined();
    expect(composer().value).toBe('Keep my request');
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
  });

  it('adjusts one attached passage in place without following an unrelated score selection', async () => {
    const score = detail.revisions[0]!;
    const first = captureScoreContext(score, 'current', { partId: 3, startMeasure: 0, endMeasure: 0 })!;
    const second = captureScoreContext(score, 'current', { partId: 3, startMeasure: 1, endMeasure: 1 })!;
    detail.composerDraft = { id: 'next', kind: 'ask', prompt: 'Why here?', context: [first, second] };
    detail.messages = [{ id: 'previous', projectId: 'p1', role: 'user', text: 'Past', context: [first], createdAt: '' }];
    await mount();
    await click(button('Select measures 1–2'));
    expect(container.querySelector('.om-message [aria-label^="Edit passage"]')).toBeNull();
    const edit = button('Edit passage: Bass · Measure 2');
    edit.focus();
    await click(edit);
    expect(input('Measure or range').value).toBe('2');
    expect(document.activeElement).toBe(input('Measure or range'));
    await change(input('Measure or range'), '1');
    expect(button('Replace passage').disabled).toBe(true);
    expect(document.querySelector('.om-passage-picker [role="status"]')?.textContent).toContain('already attached');
    await change(input('Measure or range'), '１ 至 ２');
    await click(button('Replace passage'));
    expect(composer().value).toBe('Why here?');
    expect(container.querySelectorAll('.om-composer .om-context-chip')).toHaveLength(2);
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({
      kind: 'ask', prompt: 'Why here?', context: [first, expect.objectContaining({
        id: second.id, startMeasure: 1, endMeasure: 2, measureIds: [...first.measureIds, ...second.measureIds],
      })],
    }));
  });

  it('retains the attachment, input and keyboard focus when cancelling a range change', async () => {
    await mount();
    await change(composer(), 'Stay in the draft');
    await click(button('Select measures 1–2'));
    await click(button('Add to conversation'));
    const edit = button('Edit passage: Bass · 1–2 measures');
    edit.focus();
    await click(edit);
    await change(input('Measure or range'), '1–3');
    expect(button('Replace passage').disabled).toBe(true);
    await click(button('Cancel', document.querySelector('.om-passage-picker')!));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(document.activeElement).toBe(edit);
    expect(composer().value).toBe('Stay in the draft');
    expect(button('Bass · 1–2 measures')).toBeDefined();
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
  });

  it('keeps the typed range between same-name tracks and flags a shorter track instead of silently truncating', async () => {
    const score = detail.revisions[0]!;
    const bass = score.song.parts[0]!;
    score.song.parts.push({ ...structuredClone(bass), partId: 4 }, { ...structuredClone(bass), partId: 5, measures: bass.measures.slice(0, 1) });
    const { song: _song, ...identity } = createDocument(score.song, 'tracks');
    score.identity = identity;
    const context = captureScoreContext(score, 'current', { partId: 3, startMeasure: 1, endMeasure: 1 })!;
    detail.composerDraft = { id: 'next', kind: 'edit', prompt: 'Softer', context: [context] };
    await mount();
    await click(button('Edit passage: Track 1 · Bass · Measure 2'));
    const choose = async (name: string) => {
      await act(async () => {
        button('Track').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        await vi.advanceTimersByTimeAsync(0);
      });
      const option = [...document.querySelectorAll('[role="option"]')].find(item => item.textContent?.trim() === name)!;
      await act(async () => { option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await vi.advanceTimersByTimeAsync(0); });
    };
    await choose('Track 3 · Bass');
    expect(input('Measure or range').value).toBe('2');
    expect(button('Replace passage').disabled).toBe(true);
    expect(input('Measure or range').getAttribute('aria-invalid')).toBe('true');
    await choose('Track 2 · Bass');
    expect(input('Measure or range').value).toBe('2');
    await click(button('Replace passage'));
    await click(button('Track 2 · Bass · Measure 2'));
    expect(playerContext.select).toHaveBeenLastCalledWith({ partId: 4, startMeasure: 1, endMeasure: 1 });
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({
      context: [expect.objectContaining({ id: context.id, partId: identity.entities[4]!.id, startMeasure: 2, endMeasure: 2 })],
    }));
  });

  it('reuses the passages of an earlier edit on the current version and keeps the new prompt', async () => {
    const score = detail.revisions[0]!;
    const context = captureScoreContext(score, 'earlier', { partId: 3, startMeasure: 1, endMeasure: 1 })!;
    detail.composerDraft = { id: 'next-draft', kind: 'edit', prompt: 'Lighter still' };
    detail.messages = [{ id: 'previous-edit', projectId: 'p1', role: 'user', text: 'Soften the bass', createdAt: '2026-10-28', context: [context] }];
    await mount();
    await click(button('Reuse passages'));
    expect(composer().value).toBe('Lighter still');
    expect(container.querySelector('.om-composer .om-context-chip.is-stale')).toBeNull();
    expect(container.querySelector('.om-composer .om-context-chip')?.textContent).toContain('Bass · Measure 2');
    await click(button('Reuse passages'));
    expect(container.querySelectorAll('.om-composer .om-context-chip')).toHaveLength(1);
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({
      kind: 'edit', prompt: 'Lighter still', context: [expect.objectContaining({ revisionId: 'current', measureIds: context.measureIds })],
    }));
  });

  it('comes back from a stale saved draft only after an explicit update to its matching passages', async () => {
    const score = detail.revisions[0]!;
    const context = captureScoreContext(score, 'earlier', { partId: 3, startMeasure: 0, endMeasure: 1 })!;
    detail.composerDraft = { id: 'next-draft', kind: 'edit', prompt: 'Lighter still', context: [context] };
    await mount();
    expect(button('Send').disabled).toBe(true);
    await click(button('Update to current version'));
    expect(button('Send').disabled).toBe(false);
    expect(container.querySelector('.om-composer .om-context-chip.is-stale')).toBeNull();
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({
      kind: 'edit', prompt: 'Lighter still', context: [{ ...context, revisionId: 'current' }],
    }));
  });

  it('keeps available historical passages and lets the user replace an unavailable passage', async () => {
    const score = detail.revisions[0]!;
    const context = captureScoreContext(score, 'earlier', { partId: 3, startMeasure: 0, endMeasure: 0 })!;
    detail.composerDraft = { id: 'next-draft', kind: 'edit', prompt: 'Lighter still' };
    detail.messages = [{ id: 'previous-edit', projectId: 'p1', role: 'user', text: 'Soften the bass', createdAt: '2026-10-28', context: [context, {
      ...context, id: 'missing', measureIds: ['removed-measure'], startMeasure: 2, endMeasure: 2,
    }] }];
    await mount();
    await click(button('Reuse passages'));
    expect(composer().value).toBe('Lighter still');
    expect(container.querySelectorAll('.om-composer .om-context-chip')).toHaveLength(2);
    expect(container.querySelectorAll('.om-composer .om-context-chip.is-stale')).toHaveLength(1);
    expect(button('Send').disabled).toBe(true);
    await click(button('Reselect passage'));
    expect(input('Measure or range').value).toBe('');
    expect(button('Replace passage').disabled).toBe(true);
    await change(input('Measure or range'), '2');
    const picker = document.querySelector<HTMLFormElement>('.om-passage-picker')!;
    await act(async () => picker.requestSubmit());
    expect(container.querySelectorAll('.om-composer .om-context-chip')).toHaveLength(2);
    expect(container.querySelector('.om-composer .om-context-chip.is-stale')).toBeNull();
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ context: [
      expect.objectContaining({ revisionId: 'current', startMeasure: 1, endMeasure: 1 }),
      expect.objectContaining({ revisionId: 'current', startMeasure: 2, endMeasure: 2 }),
    ] }));
  });

  it('keeps newly reused custom instruments selectable and resets available names for another project', async () => {
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'Current ensemble', execution: { profileId: 'provider', durationSeconds: 30, difficulty: 'intermediate', maxCalls: 64, instruments: ['贝斯'] } };
    detail.runs = [{ ...run('completed'), composition: { styleId: 'folk', durationSeconds: 30, difficulty: 'easy', instruments: ['手风琴'] } }];
    await mount();
    expect(container.querySelector('[aria-label="手风琴"]')).toBeNull();
    await click(button('Reuse this request'));
    await click(container.querySelector<HTMLElement>('.om-generation-instruments summary')!);
    await click(button('手风琴'));
    expect(button('手风琴').getAttribute('aria-checked')).toBe('false');
    await click(button('手风琴'));
    expect(button('手风琴').getAttribute('aria-checked')).toBe('true');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ styleId: 'folk', instruments: ['手风琴'] }));
    await act(async () => workspace.current!.flush());
    await act(async () => root.unmount());
    root = createRoot(container);
    detail = fixture();
    detail.project = { ...detail.project, id: 'another-project', template: 'band' };
    detail.composerDraft = { id: 'new-project-draft', kind: 'compose', prompt: '' };
    await mount();
    expect(container.querySelector('[aria-label="手风琴"]')).toBeNull();
    expect(button('Lead guitar').getAttribute('aria-checked')).toBe('true');
  });

  it('locks generation preferences while a run is active and keeps them out of edit requests', async () => {
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'A groove' };
    detail.runs = [run()];
    await mount();
    expect(button('Music style').disabled).toBe(true);
    expect(button('Bass').disabled).toBe(true);
    await selectMode('Edit score');
    expect(container.querySelector('.om-generation-preferences')).toBeNull();
    detail.runs = [];
    await emitRefresh();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    await shortcut();
    const submitted = invoke.mock.calls.find(([method]) => method === 'runs.create')![1];
    expect(submitted).toMatchObject({ kind: 'edit' });
    expect(submitted).not.toHaveProperty('styleId');
    expect(submitted).not.toHaveProperty('instruments');
  });

  it('keeps the composer compact and preserves settings when its dialog is reopened', async () => {
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'An evening melody' };
    await mount();
    expect(container.querySelector('.om-composer [aria-label="Creation mode"]')).not.toBeNull();
    expect(container.querySelector('.om-composer [aria-label="AI profile"]')).toBeNull();
    expect(document.querySelector('.om-generation-options')).toBeNull();
    expect(button('Send').disabled).toBe(false);
    await openCreationSettings();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Creation settings');
    expect(document.querySelector('[role="dialog"] [aria-label="AI profile"]')).not.toBeNull();
    await change(input('Duration (s)'), '45');
    await change(input('Maximum calls'), '12');
    await closeCreationSettings();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(composer().value).toBe('An evening melody');
    await openCreationSettings();
    expect(input('Duration (s)').value).toBe('45');
    expect(input('Maximum calls').value).toBe('12');
    await closeCreationSettings();
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ durationSeconds: 45, maxCalls: 12, prompt: 'An evening melody' }));
  });

  it('closes creation settings with Escape and returns focus to its toolbar button', async () => {
    await mount(); await openCreationSettings();
    await act(async () => {
      input('Maximum calls').focus();
      input('Maximum calls').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button('Creation settings'));
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
  });

  it('migrates the saved stable range into a visible context attachment while restoring execution settings', async () => {
    const identity = detail.revisions[0]!.identity!.entities[3]!;
    detail.composerDraft = { id: 'restored', version: 2, kind: 'edit', prompt: 'Only this range', execution: {
      profileId: 'provider', durationSeconds: 88, difficulty: 'advanced', maxCalls: 8, scopeEnabled: true,
      scope: { partId: identity.id, measureIds: identity.measures.map(measure => measure.id) },
    } };
    await mount(); await openCreationSettings();
    expect(input('Duration (s)').value).toBe('88');
    expect(input('Maximum calls').value).toBe('8');
    expect(document.querySelector('[role="dialog"] [aria-label="AI profile"]')?.textContent).toBe('Fixture API');
    expect(document.querySelector('[role="dialog"] [aria-label="Difficulty"]')?.textContent).toBe('Advanced');
    await closeCreationSettings();
    expect(container.querySelector('.om-composer .om-context-attachments')?.textContent).toContain('Bass · 1–2 measures');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ profileId: 'provider', difficulty: 'advanced', maxCalls: 8, context: [expect.objectContaining({ revisionId: 'current', partId: identity.id, label: 'Bass', measureIds: identity.measures.map(measure => measure.id), startMeasure: 1, endMeasure: 2 })] }));
    expect(invoke.mock.calls.find(([method]) => method === 'runs.create')![1]).not.toHaveProperty('scope');
    expect(invoke).toHaveBeenCalledWith('drafts.save', expect.objectContaining({ draft: expect.objectContaining({ context: [expect.objectContaining({ partId: identity.id })], execution: expect.not.objectContaining({ scopeEnabled: true }) }) }));
  });

  it.each([undefined, { partId: 'deleted-part', measureIds: ['deleted-measure'] }])('does not widen an unavailable saved range to the whole score (%s)', async scope => {
    detail.composerDraft = { id: 'restored', version: 2, kind: 'edit', prompt: 'Only this range', execution: {
      profileId: 'provider', durationSeconds: 30, difficulty: 'intermediate', maxCalls: 8, scopeEnabled: true, scope,
    } };
    await mount(); await shortcut();
    expect(container.querySelector('#generation-error')?.textContent).toContain('saved range is unavailable');
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    await act(async () => workspace.current!.flush());
  });

  it('requires a new model choice when the saved profile has been removed', async () => {
    detail.composerDraft = { id: 'restored', version: 2, kind: 'compose', prompt: 'Quiet melody', execution: { profileId: 'removed', durationSeconds: 30, difficulty: 'intermediate', maxCalls: 8 } };
    await mount(); await shortcut();
    expect(container.querySelector('#generation-error')?.textContent).toContain('saved model profile is unavailable');
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
  });

  it('uses a single connection action when no models are configured', async () => {
    const openSettings = vi.fn();
    detail.composerDraft = { id: 'restored', version: 2, kind: 'compose', prompt: 'Quiet melody', execution: { profileId: 'removed', durationSeconds: 30, difficulty: 'intermediate', maxCalls: 8 } };
    await mount([], openSettings);
    expect(container.querySelector('#generation-error')).toBeNull();
    await click(button('Connect model'));
    await shortcut();
    expect(openSettings).toHaveBeenCalledTimes(2);
    expect(composer().value).toBe('Quiet melody');
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
  });

  it('saves incomplete numeric execution input without allowing it to be sent', async () => {
    detail.composerDraft = { id: 'restored', kind: 'compose', prompt: 'Quiet melody' };
    await mount(); await openCreationSettings(); await change(input('Maximum calls'), '');
    await act(async () => workspace.current!.flush());
    const saved = invoke.mock.calls.filter(([method]) => method === 'drafts.save').at(-1)![1] as { draft: { version: number; execution: { maxCalls: number; profileId: string } } };
    expect(saved.draft).toMatchObject({ version: 2, execution: { maxCalls: 0, profileId: 'provider' } });
    await closeCreationSettings();
    await shortcut();
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
  });
  it('does not send while the input method is composing, but retains the normal keyboard shortcut', async () => {
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'A quiet melody' };
    await mount();
    await shortcut({ isComposing: true });
    await shortcut({ keyCode: 229 });
    await shortcut({ shiftKey: true });
    await shortcut({ metaKey: true, ctrlKey: false, shiftKey: true });
    expect(invoke).not.toHaveBeenCalled();
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ prompt: 'A quiet melody' }));
  });

  it.each([['Duration (s)', '0'], ['Duration (s)', '5.5'], ['Maximum calls', '257'], ['Maximum calls', '1.5']])('blocks invalid %s=%s from the keyboard path before IPC', async (label, value) => {
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'A quiet melody' };
    await mount(); await openCreationSettings(); await change(input(label), value);
    expect(input(label).getAttribute('aria-invalid')).toBe('true');
    await closeCreationSettings(); await shortcut();
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    expect(document.querySelector('.om-generation-options')).toBeNull();
    expect(container.querySelector('#generation-error')?.getAttribute('role')).toBe('alert');
    expect(container.querySelector('#generation-error')?.textContent).toBeTruthy();
    expect(button('Send').disabled).toBe(true);
    expect(composer().value).toBe('A quiet melody');
  });

  it('omits composition duration after switching to edit, including a previously cleared value', async () => {
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'A quieter accompaniment' };
    await mount(); await openCreationSettings(); await change(input('Duration (s)'), '');
    await closeCreationSettings(); await selectMode('Edit score'); await openCreationSettings();
    expect(input('Duration (s)').disabled).toBe(true);
    await closeCreationSettings();
    expect(container.querySelector<HTMLFormElement>('.om-composer')!.checkValidity()).toBe(true);
    await shortcut();
    const created = invoke.mock.calls.find(([method]) => method === 'runs.create')![1];
    expect(created).toMatchObject({ kind: 'edit', prompt: 'A quieter accompaniment' });
    expect(created).not.toHaveProperty('durationSeconds');
  });

  it('requires an explicit whole-score choice after removing the last stale edit passage', async () => {
    const score = detail.revisions[0]!;
    const identity = score.identity!.entities[3]!;
    detail.composerDraft = { id: 'draft', kind: 'edit', prompt: 'Lighter bass', context: [{
      id: 'lost-range', revisionId: 'current', documentHash: documentHash(score.song),
      partId: identity.id, measureIds: ['removed-measure'], label: 'Bass', startMeasure: 1, endMeasure: 2,
    }] };
    await mount();
    expect(container.querySelector('.om-context-chip.is-stale')?.textContent).toContain('Bass · 1–2 measures');
    expect(container.querySelector('#generation-error')?.textContent).toContain('unavailable');
    await shortcut();
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    expect(composer().value).toBe('Lighter bass');
    await click(button('Remove passage: Bass · 1–2 measures'));
    expect(container.querySelector('.om-context-chip')).toBeNull();
    expect(button('Send').disabled).toBe(true);
    await shortcut();
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    await click(button('Edit whole score'));
    expect(container.querySelector('#generation-error')).toBeNull();
    expect(container.querySelector('.om-context-help')?.textContent).toContain('Whole score');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ kind: 'edit', context: [], prompt: 'Lighter bass' }));
  });

  it('leaves a discussion draft unchanged if Revise a passage is cancelled and switches only on confirmation', async () => {
    detail.composerDraft = { id: 'discuss', kind: 'ask', prompt: 'Where is the pickup?' };
    await mount();
    const chooseSkill = async () => {
      button('Skills').focus();
      await act(async () => {
        button('Skills').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await vi.advanceTimersByTimeAsync(0);
      });
      await click(document.querySelector<HTMLElement>('[role="menuitem"][aria-label="Revise a passage"]')!);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    };
    await chooseSkill();
    await click(button('Cancel', document.querySelector('.om-passage-picker')!));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toContain('Discuss music');
    expect(composer().value).toBe('Where is the pickup?');
    expect(container.querySelector('#generation-error')).toBeNull();
    await chooseSkill();
    await click(button('Add passage', document.querySelector('.om-passage-picker')!));
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toContain('Edit score');
    expect(container.querySelector('.om-context-chip')).toBeTruthy();
    await click(button('Undo mode change'));
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toContain('Discuss music');
    expect(container.querySelector('.om-context-chip')).toBeNull();
    expect(composer().value).toBe('Where is the pickup?');
  });

  it('opens a range from the composer shortcut without taking over IME or submitting the prompt', async () => {
    await mount();
    await change(composer(), 'Which notes?');
    composer().focus();
    const open = async (options: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key: 'G', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true, ...options });
      await act(async () => composer().dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(await open({ isComposing: true })).toBe(false);
    expect(await open({ repeat: true })).toBe(false);
    expect(await open({ altKey: true })).toBe(false);
    expect(await open({ shiftKey: false })).toBe(false);
    expect(document.querySelector('.om-passage-picker')).toBeNull();
    expect(await open()).toBe(true);
    const field = input('Measure or range');
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    const confirm = button('Add passage', field.form!);
    expect(field.hasAttribute('maxlength')).toBe(false);
    await change(field, '1-' + '0'.repeat(29) + '12');
    expect(confirm.disabled).toBe(true);
    for (const value of ['1e0', '2-1', '1,2', '1-3', '2.0', '']) {
      await change(field, value);
      expect(confirm.disabled, value).toBe(true);
    }
    await change(field, '第 １–２ 小节');
    expect(confirm.disabled).toBe(false);
    const paste = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { getData: () => '1\n2' } });
    await act(async () => field.dispatchEvent(paste));
    expect(paste.defaultPrevented).toBe(true);
    expect(field.value).toBe('第 １–２ 小节');
    const commit = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, keyCode: 229 });
    await act(async () => field.dispatchEvent(commit));
    expect(commit.defaultPrevented).toBe(true);
    await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true })));
    expect(field.isConnected).toBe(true);
    await click(button('Cancel', field.form!));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(document.activeElement).toBe(composer());
    expect(await open({ ctrlKey: false, metaKey: true })).toBe(true);
    await change(input('Measure or range'), '１–２');
    await act(async () => input('Measure or range').form!.requestSubmit());
    expect(container.querySelector('.om-composer .om-context-chip')?.textContent).toContain('1–2 measures');
    expect(composer().value).toBe('Which notes?');
    expect(invoke).not.toHaveBeenCalledWith('runs.create', expect.anything());
  });

  it('prefills from a section or a matching bookmark without editing the bookmark or attaching until confirmed', async () => {
    const score = detail.revisions[0]!;
    const part = score.song.parts[0]!;
    part.measures[0]!.marker = { text: 'Intro' };
    part.measures[1]!.marker = { text: 'Bridge' };
    score.song.parts.push({ ...structuredClone(part), partId: 4, name: 'Guitar' });
    const { song: _song, ...identity } = createDocument(score.song, 'two-tracks');
    score.identity = identity;
    const saved = captureScoreContext(score, 'current', { partId: 4, startMeasure: 0, endMeasure: 1 })!;
    const raw = JSON.stringify([
      { ...saved, name: 'Practice this', speed: 75 },
      { ...saved, id: 'old', revisionId: 'unrelated', name: 'Old version' },
      { ...saved, id: 'wrong', measureIds: ['missing', 'missing2'], name: 'Invalid range' },
    ]);
    localStorage.setItem(bookmarkKey('p1'), raw);
    try {
      await mount();
      await change(composer(), 'Keep this draft');
      await click(button('Add passage'));
      const choose = async (name: string) => {
        await act(async () => {
          button('Sections and bookmarks').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          await vi.advanceTimersByTimeAsync(0);
        });
        const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        expect(items).toHaveLength(3);
        expect(items.map(item => item.textContent).join(' ')).not.toMatch(/Old version|Invalid range/);
        await click(items.find(item => item.textContent?.includes(name))!);
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(document.activeElement).toBe(input('Measure or range'));
        expect(container.querySelector('.om-composer .om-context-chip')).toBeNull();
      };
      await choose('Bridge');
      expect(input('Measure or range').value).toBe('2');
      expect(button('Track').textContent).toContain('Bass');
      await choose('Practice this');
      expect(input('Measure or range').value).toBe('1-2');
      expect(button('Track').textContent).toContain('Guitar');
      await click(button('Add passage', document.querySelector('.om-passage-picker')!));
      expect(composer().value).toBe('Keep this draft');
      await shortcut();
      expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ context: [{ ...saved, id: expect.any(String) }] }));
      expect(localStorage.getItem(bookmarkKey('p1'))).toBe(raw);
    } finally {
      localStorage.removeItem(bookmarkKey('p1'));
    }
  });

  it('keeps the current scope in the creation toolbar and describes it to the prompt field', async () => {
    await mount();
    const toolbar = container.querySelector('[aria-label="Creation toolbar"]')!;
    const scope = () => button('Add passage', toolbar);
    expect(scope().textContent).toContain('Whole score');
    expect(composer().getAttribute('aria-describedby')).toContain('composer-scope');
    expect(composer().rows).toBe(2);
    await click(scope());
    await click(button('Add passage', document.querySelector('.om-passage-picker')!));
    expect(scope().textContent).toContain('1 passage');
    expect(document.querySelector('#composer-scope')?.textContent).toContain('1 passage');
    await selectMode('Discuss music');
    expect(scope().textContent).toContain('1 passage');
    await selectMode('Compose');
    expect(container.querySelector('#composer-scope')).toBeNull();
    expect(composer().getAttribute('aria-describedby')).not.toContain('composer-scope');
  });

  it('rejects an oversized paste in full and accounts for selected text on retry', async () => {
    await mount();
    await change(composer(), 'Keep');
    const paste = async (plain: string) => {
      const event = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
        clipboardData: { getData: () => plain },
      });
      await act(async () => composer().dispatchEvent(event));
      return event.defaultPrevented;
    };
    composer().focus();
    composer().setSelectionRange(4, 4);
    const text = 'a'.repeat(15995) + '🎵';
    expect(await paste(text)).toBe(true);
    expect(composer().value).toBe('Keep');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('16,000');
    expect(document.activeElement).toBe(composer());
    composer().select();
    expect(await paste(text)).toBe(false);
    await change(composer(), text);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(button('Send').disabled).toBe(true);
    await change(composer(), 'Keep');
    expect(await paste('a'.repeat(16001))).toBe(true);
    await click(button('Send'));
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ prompt: 'Keep' }));
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows the send budget without truncating a longer saved draft', async () => {
    detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'x'.repeat(8001) };
    await mount();
    expect(composer().value.length).toBe(8001);
    expect(composer().getAttribute('aria-invalid')).toBe('true');
    expect(container.querySelector('#composer-budget')?.textContent).toContain('8,001 / 8,000');
    expect(button('Send').disabled).toBe(true);
    await change(composer(), 'A shorter brief');
    expect(button('Send').disabled).toBe(false);
    expect(composer().getAttribute('aria-invalid')).toBeNull();
  });

  it('saves a newer draft and its attached passage after a delayed earlier save fails', async () => {
    await mount();
    let fail!: (cause: Error) => void;
    invoke.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    await change(composer(), 'Earlier');
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    await click(button('Select measures 1–2'));
    await click(button('Add to conversation'));
    await change(composer(), 'Keep this instead');
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    await act(async () => { fail(new Error('Old failure')); await vi.advanceTimersByTimeAsync(0); });
    expect(invoke.mock.calls.filter(([method]) => method === 'drafts.save')).toHaveLength(2);
    expect(invoke).toHaveBeenLastCalledWith('drafts.save', expect.objectContaining({
      draft: expect.objectContaining({ prompt: 'Keep this instead', context: [expect.objectContaining({ startMeasure: 1, endMeasure: 2 })] }),
    }));
    expect(container.querySelector('.om-save-state')?.textContent).toContain('Saved');
    expect(container.textContent).not.toContain('Old failure');
    expect(composer().value).toBe('Keep this instead');
  });

  it('retries a failed draft save in place without losing the draft', async () => {
    await mount(); await change(composer(), 'Keep this unsent idea');
    invoke.mockRejectedValueOnce(new Error('Disk temporarily unavailable'));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(container.querySelector('.om-save-state')?.textContent).toContain('Save failed');
    await click(button('Retry saving'));
    expect(container.querySelector('.om-save-state')?.textContent).toContain('Saved');
    expect(composer().value).toBe('Keep this unsent idea');
    expect(invoke.mock.calls.filter(([method]) => method === 'drafts.save')).toHaveLength(2);
  });

  it.each([false, true])('clears only the old draft failure on successful autosave (another error %s)', async otherError => {
    await mount();
    await change(composer(), 'Persist this');
    invoke.mockRejectedValueOnce(new Error('Temporary write failure'));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(container.querySelector('.om-banner[role=alert]')?.textContent).toContain('Temporary write failure');
    if (otherError) {
      invoke.mockRejectedValueOnce(new Error('Could not refresh history'));
      await emitRefresh();
    }
    await change(composer(), 'Persist this newer draft');
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(container.querySelector('.om-save-state')?.textContent).toContain('Saved');
    expect(container.textContent).not.toContain('Temporary write failure');
    if (otherError) expect(container.querySelector('.om-banner[role=alert]')?.textContent).toContain('Could not refresh history');
  });

  it('avoids cloning the same immutable passage IDs on every keystroke', async () => {
    const passage = captureScoreContext(detail.revisions[0]!, 'current', { partId: 3, startMeasure: 0, endMeasure: 1 })!;
    const read = vi.fn(() => passage.measureIds);
    detail.composerDraft = { id: 'prior', kind: 'edit', prompt: '', context: [{ ...passage, get measureIds() { return read(); } }] };
    await mount();
    expect(read).toHaveBeenCalled();
    read.mockClear();
    for (const prompt of ['a', 'ab', 'abc']) await change(composer(), prompt);
    expect(read).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(invoke).toHaveBeenLastCalledWith('drafts.save', expect.objectContaining({
      draft: expect.objectContaining({ prompt: 'abc', context: [passage] }),
    }));
  });

  it('avoids rendering unchanged passage controls while typing and keeps their actions current', async () => {
    const readRange = vi.fn();
    const context = singleMeasurePassages(8).map(passage => ({
      ...passage, get startMeasure() { readRange(); return passage.startMeasure; },
    }));
    detail.composerDraft = { id: 'next', kind: 'edit', prompt: '', context };
    await mount();
    await click(button('Show 6 more passages'));
    expect(readRange).toHaveBeenCalled();
    readRange.mockClear();
    for (const draft of ['a', 'ab', 'abc']) await change(composer(), draft);
    expect(readRange.mock.calls.length).toBe(0);
    await click(button('Remove passage: Bass · Measure 3'));
    expect(composer().value).toBe('abc');
    await shortcut();
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({
      prompt: 'abc', context: context.filter((_, i) => i !== 2),
    }));
  });

  it.each(['typing', 'progress'])('does not reread unchanged history during %s', async activity => {
    const readMessage = vi.fn((index: number) => `Message ${index}`);
    const readPrompt = vi.fn((index: number) => `Request ${index}`);
    detail.messages = Array.from({ length: 64 }, (_, index) => ({
      id: String(index), projectId: 'p1', role: 'assistant',
      get text() { return readMessage(index); },
      createdAt: '2026-10-29',
    }));
    detail.runs = Array.from({ length: 16 }, (_, index) => ({
      ...run('completed'), id: String(index),
      get prompt() { return readPrompt(index); },
    }));
    if (activity === 'progress') detail.runs.push(run());
    await mount();
    expect(container.querySelectorAll('.om-message')).toHaveLength(64);
    expect(readMessage).toHaveBeenCalled();
    expect(readPrompt).toHaveBeenCalled();
    readMessage.mockClear();
    readPrompt.mockClear();
    if (activity === 'typing') {
      for (const draft of ['a', 'ab', 'abc']) await change(composer(), draft);
      expect(composer().value).toBe('abc');
    } else {
      for (const seq of [1, 2, 3]) await act(async () => {
        const update = { ...run(), stage: 'arrange 2/4', usage: { ...run().usage, calls: seq } };
        for (const listener of listeners) listener({ seq, type: 'run', runId: update.id, projectId: 'p1', payload: update });
      });
      expect(container.querySelector('.om-run-card')?.textContent).toContain('3 / 8 calls');
    }
    expect([readMessage.mock.calls.length, readPrompt.mock.calls.length]).toEqual([0, 0]);
  });

  it('signals a new reply on the collapsed chat toggle and clears it when following the latest', async () => {
    detail.messages.push({ id: 'sent', projectId: 'p1', role: 'user', text: 'Question', createdAt: '2026-10-29' });
    await mount();
    await click(button('Hide assistant'));
    const toggle = button('Expand conversation');
    expect(toggle.hasAttribute('data-unread')).toBe(false);
    detail.messages.push({ id: 'reply', projectId: 'p1', role: 'assistant', text: 'Reply', createdAt: '2026-10-30' });
    await emitRefresh();
    expect(toggle.getAttribute('aria-description')).toBe('New messages');
    expect(toggle.hasAttribute('data-unread')).toBe(true);
    expect(document.activeElement).toBe(toggle);
    await click(toggle);
    expect(toggle.hasAttribute('aria-description')).toBe(false);
    await click(toggle);
    expect(toggle.hasAttribute('data-unread')).toBe(false);
  });

  it('preserves the reading anchor if an earlier page and a reply arrive while chat is hidden', async () => {
    detail.messages = [{ id: 'present', projectId: 'p1', role: 'user', text: 'Present', createdAt: '2026-10-29' }];
    detail.pages = { messages: { nextCursor: 'earlier' } };
    await mount();
    const scroll = container.querySelector<HTMLElement>('.om-chat-scroll')!;
    const present = scroll.querySelector<HTMLElement>('.om-message')!;
    const hidden = () => !!scroll.closest('[hidden]');
    Object.defineProperties(scroll, { scrollHeight: { get: () => hidden() ? 0 : 1200 }, clientHeight: { get: () => hidden() ? 0 : 200 } });
    vi.spyOn(present, 'getBoundingClientRect').mockImplementation(() =>
      new DOMRect(0, hidden() ? 0 : 60 + (scroll.querySelector('[data-message-id="past"]') ? 180 : 0) - scroll.scrollTop, 300, 80));
    let finish!: (value: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    scroll.scrollTop = 10;
    await click(button('Load earlier messages'));
    await click(button('Hide assistant'));
    const toggle = button('Expand conversation');
    await act(async () => finish({ messages: [{ id: 'past', projectId: 'p1', role: 'user', text: 'Past', createdAt: '2026-10-28' }] }));
    detail.messages.push({ id: 'next', projectId: 'p1', role: 'assistant', text: 'Reply', createdAt: '2026-10-30' });
    await emitRefresh();
    await act(async () => scroll.dispatchEvent(new Event('scroll')));
    await click(toggle);
    expect(scroll.scrollTop).toBe(190);
    expect(document.activeElement).toBe(toggle);
    await click(button('Latest messages'));
    expect(scroll.scrollTop).toBe(scroll.scrollHeight);
  });

  it.each([0, 180])('keeps the current message in place after prepending a page with %i px of native scroll anchoring', async native => {
    detail.messages = [{ id: 'present', projectId: 'p1', role: 'user', text: 'Present', createdAt: '2026-10-29' }];
    detail.pages = { messages: { nextCursor: 'earlier' } };
    await mount();
    const scroll = container.querySelector<HTMLElement>('.om-chat-scroll')!;
    const present = scroll.querySelector<HTMLElement>('.om-message')!;
    const load = button('Load earlier messages');
    Object.defineProperties(scroll, { scrollHeight: { value: 1300 }, clientHeight: { value: 200 } });
    scroll.scrollTop = 10;
    vi.spyOn(present, 'getBoundingClientRect').mockImplementation(() => {
      const inserted = scroll.querySelectorAll('.om-message').length === 2;
      if (inserted && native && scroll.scrollTop === 10) scroll.scrollTop += native;
      return new DOMRect(0, 60 + (inserted ? 180 : 0) - scroll.scrollTop, 300, 80);
    });
    invoke.mockResolvedValueOnce({ messages: [{ id: 'past', projectId: 'p1', role: 'user', text: 'Past', createdAt: '2026-10-28' }] });
    load.focus();
    await click(load);
    expect(invoke).toHaveBeenCalledWith('projects.page', expect.objectContaining({ collection: 'messages', cursor: 'earlier' }));
    expect(scroll.querySelector('.om-message')?.textContent).toContain('Past');
    expect(scroll.scrollTop).toBe(190);
    expect(document.activeElement).toBe(scroll);
    expect(container.querySelector('.om-new-messages')).toBeNull();
  });

  it.each([true, false])('keeps useful focus on an empty final page when the reader moved away=%s', async moved => {
    detail.messages = [{ id: 'present', projectId: 'p1', role: 'user', text: 'Present', createdAt: '2026-10-29' }];
    detail.pages = { messages: { nextCursor: 'earlier' } };
    await mount();
    let finish!: () => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ messages: [] }); }));
    const load = button('Load earlier messages');
    load.focus();
    await click(load);
    if (moved) composer().focus();
    await act(async () => finish());
    expect(load.isConnected).toBe(false);
    expect(document.activeElement).toBe(moved ? composer() : container.querySelector('.om-chat-scroll'));
  });

  it('lets the reader scroll back to the end during a delayed pagination request', async () => {
    detail.messages = [{ id: 'present', projectId: 'p1', role: 'user', text: 'Present', createdAt: '2026-10-29' }];
    detail.pages = { messages: { nextCursor: 'earlier' } };
    await mount();
    const scroll = container.querySelector<HTMLElement>('.om-chat-scroll')!;
    const present = scroll.querySelector<HTMLElement>('.om-message')!;
    Object.defineProperties(scroll, { scrollHeight: { value: 1000 }, clientHeight: { value: 200 } });
    vi.spyOn(present, 'getBoundingClientRect').mockImplementation(() =>
      new DOMRect(0, scroll.querySelectorAll('.om-message').length * 180 - scroll.scrollTop, 300, 80));
    let finish!: (value: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await click(button('Load earlier messages'));
    await act(async () => { scroll.scrollTop = 800; scroll.dispatchEvent(new Event('scroll')); });
    composer().focus();
    await act(async () => finish({ messages: [{ id: 'past', projectId: 'p1', role: 'user', text: 'Past', createdAt: '2026-10-28' }] }));
    expect(scroll.scrollTop).toBe(800);
    expect(document.activeElement).toBe(composer());
  });

  it('leaves the reading position alone and exposes an explicit jump to new messages', async () => {
    detail.messages.push({ id: 'message-1', projectId: 'p1', role: 'user', text: 'An earlier idea', createdAt: '2026-10-29' });
    await mount();
    const scroll = container.querySelector<HTMLElement>('.om-chat-scroll')!;
    Object.defineProperties(scroll, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { configurable: true, value: 200 } });
    await act(async () => { scroll.scrollTop = 800; scroll.dispatchEvent(new Event('scroll', { bubbles: true })); });
    await act(async () => { scroll.scrollTop = 10; scroll.dispatchEvent(new Event('scroll', { bubbles: true })); });
    detail.messages.push({ id: 'message-2', projectId: 'p1', role: 'assistant', text: 'New result', createdAt: '2026-10-29' });
    await emitRefresh();
    expect(scroll.scrollTop).toBe(10);
    await click(button('Latest messages'));
    expect(scroll.scrollTop).toBe(scroll.scrollHeight);
    expect(document.activeElement).toBe(scroll);
  });

  it('does not show an unread prompt when reopening the same history', async () => {
    detail.messages.push({ id: 'message-1', projectId: 'p1', role: 'user', text: 'An earlier idea', createdAt: '2026-10-29' });
    await mount();
    const scroll = container.querySelector<HTMLElement>('.om-chat-scroll')!;
    Object.defineProperties(scroll, { scrollHeight: { value: 1000 }, clientHeight: { value: 200 } });
    await act(async () => { scroll.scrollTop = 10; scroll.dispatchEvent(new Event('scroll', { bubbles: true })); });
    await click(button('Hide assistant'));
    await click(button('Expand conversation'));
    expect(container.querySelector('.om-new-messages')).toBeNull();
  });

  it('filters history by human-readable source and recovers from an empty search', async () => {
    detail.revisions.push({ ...detail.revisions[0]!, id: 'manual', source: 'manual', summary: 'Bass refined' });
    await mount(); await click(button('History'));
    await change(input('Search version history'), 'Manual edit');
    expect(document.querySelectorAll('.om-history article')).toHaveLength(1);
    expect(document.querySelector('.om-history')?.textContent).toContain('Bass refined');
    await change(input('Search version history'), 'not present');
    expect(document.querySelector('.om-history-empty')?.textContent).toContain('No matching');
    await click(button('Clear'));
    expect(document.querySelectorAll('.om-history article')).toHaveLength(2);
  });

  it('explains export provenance when a different revision is being previewed', async () => {
    detail.artifacts.push(artifact());
    await mount(); await click(button('Candidate 1')); await click(button('Export'));
    expect(document.querySelector('.om-export-source')?.textContent).toContain('Original melody');
    expect(document.querySelector('.om-export-source')?.textContent).toContain('apply or restore it first');
    expect(document.querySelector('.om-artifact-item > small')?.textContent).toContain('Earlier revision');
    const exportButton = [...document.querySelectorAll<HTMLButtonElement>('.om-export-grid button')].find(item => item.textContent?.startsWith('MIDI'))!;
    await click(exportButton);
    expect(invoke).toHaveBeenCalledWith('exports.create', expect.objectContaining({ revisionId: 'current' }));
  });

  it.each([true, false])('reports the result of saving an existing export (%s)', async saved => {
    detail.artifacts.push(artifact()); await mount(); await click(button('Export'));
    invoke.mockResolvedValueOnce(saved);
    await click(document.querySelector<HTMLElement>('.om-artifact-item button')!);
    expect(document.querySelector('.om-export-notice')?.textContent).toContain(saved ? 'File saved as requested' : 'Save cancelled');
  });

  it('reopens project settings from saved values and trims the saved title', async () => {
    await mount(); await click(button('Project settings'));
    await change(input('Project name'), 'Unsaved name'); await click(button('Cancel'));
    await click(button('Project settings'));
    expect(input('Project name').value).toBe('Current project');
    await change(input('Project name'), '   ');
    expect(button('Save').disabled).toBe(true);
    await change(input('Project name'), '  A saved title  '); await click(button('Save'));
    expect(invoke).toHaveBeenCalledWith('projects.update', expect.objectContaining({ title: 'A saved title' }));
    expect(container.querySelector('h1')?.textContent).toBe('A saved title');
  });

  it('requires explicit candidate discard and supports backing out', async () => {
    await mount(); await click(button('Candidate 1')); await click(button('Discard'));
    expect(invoke).not.toHaveBeenCalled();
    await click(button('Keep candidate'));
    expect(container.querySelector('.om-discard-confirm')).toBeNull();
    await click(button('Discard')); await click(button('Confirm discard'));
    expect(invoke.mock.calls.filter(([method]) => method === 'revisions.discard')).toHaveLength(1);
    expect(container.querySelector('.om-candidate-banner')).toBeNull();
    expect(container.textContent).toContain('current score is unchanged');
  });

  it('shows a readable task stage and call budget without presenting it as completion', async () => {
    detail.runs.push(run()); await mount();
    expect(container.querySelector('.om-run-card > p')?.textContent).toBe('Composing music 1/4');
    const meter = container.querySelector('meter')!;
    expect(meter.value).toBe(2); expect(meter.max).toBe(8);
    expect(meter.getAttribute('aria-label')).toBe('Used model call budget');
    expect(button('Send').disabled).toBe(true);
  });

  it('reports a pending stop without claiming the remote work is already stopped', async () => {
    detail.runs.push(run()); await mount(); await click(button('Stop generation'));
    expect(container.textContent).toContain('Stop requested. Waiting');
    expect(container.querySelector('.om-run-card > p')?.textContent).toBe('Stopping');
  });

  it('reports successful resumption and still blocks parallel submission', async () => {
    detail.runs.push(run('interrupted')); detail.composerDraft = { id: 'draft', kind: 'compose', prompt: 'Later idea' };
    await mount(); await click(button('Resume')); await shortcut();
    expect(container.textContent).toContain('Resumed from the saved steps');
    expect(invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    expect(composer().value).toBe('Later idea');
  });

  it('does not let an older refresh overwrite a newer project response', async () => {
    await mount();
    let older!: (value: ProjectDetail) => void;
    let newer!: (value: ProjectDetail) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { older = resolve; }));
    await emitRefresh();
    invoke.mockImplementationOnce(() => new Promise(resolve => { newer = resolve; }));
    await emitRefresh();
    await act(async () => newer({ ...detail, project: { ...detail.project, title: 'Newest title' } }));
    await act(async () => older({ ...detail, project: { ...detail.project, title: 'Stale title' } }));
    expect(container.querySelector('h1')?.textContent).toBe('Newest title');
  });

  it('ignores an obsolete refresh failure after a newer response has succeeded', async () => {
    await mount();
    let rejectOlder!: (error: Error) => void;
    invoke.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOlder = reject; }));
    await emitRefresh(); await emitRefresh();
    await act(async () => rejectOlder(new Error('Obsolete network error')));
    expect(container.textContent).not.toContain('Obsolete network error');
  });

  it('lets an inserted example be undone and saves the restored text as a new draft version', async () => {
    detail.composerDraft = { id: 'old-draft', kind: 'edit', prompt: 'My original idea' };
    await mount(); await click(button('Write a warm piece'));
    expect(composer().value).toContain('30-second');
    expect(document.activeElement).toBe(composer());
    await click(button('Undo replacement'));
    expect(composer().value).toBe('My original idea');
    await act(async () => workspace.current!.flush());
    const saved = invoke.mock.calls.find(([method]) => method === 'drafts.save')![1] as { draft: { id: string; kind: string; prompt: string } };
    expect(saved.draft).toMatchObject({ kind: 'edit', prompt: 'My original idea' });
    expect(saved.draft.id).not.toBe('old-draft');
  });

  it('clears the example undo action with its submitted draft', async () => {
    detail.composerDraft = { id: 'old-draft', kind: 'edit', prompt: 'An earlier idea' };
    await mount(); await click(button('Write a warm piece')); await shortcut();
    expect(composer().value).toBe('');
    expect(container.querySelector('.om-draft-replaced')).toBeNull();
  });
});
