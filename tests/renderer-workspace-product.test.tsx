// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiMethod, AppEvent, Artifact, ProjectDetail, Run, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';
import { scoreFixture } from './score-fixture';
import { createDocument } from '../packages/engine/src/core/identity';
import { documentHash } from '../packages/engine/src/document';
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
    await change(input('First measure'), '2');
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
