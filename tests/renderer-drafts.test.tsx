// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setImmediate } from 'node:timers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiMap, ApiMethod, AppEvent, AppSettings, ComposerDraft, OpenMusicBridge, ProjectDetail, ProviderProfile, Run, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';

// Exercise real Workspace/App navigation and queues with a controlled IPC peer.
// Media and native window chrome are outside the draft-persistence contract.
vi.mock('../apps/desktop/src/renderer/PlayerPane', async () => {
  const React = await import('react');
  return { PlayerPane: React.forwardRef(function DraftTestPlayer({ initial }: { initial: ScoreSnapshot }, ref) {
    React.useImperativeHandle(ref, () => ({ snapshot: () => initial, pause: vi.fn(), mix: () => undefined, restore: vi.fn() }));
    return <div data-testid="draft-test-score">{initial.song.title}</div>;
  }) };
});
import { Workspace, type WorkspaceHandle } from '../apps/desktop/src/renderer/Workspace';
import { App } from '../apps/desktop/src/renderer/App';

const settings: AppSettings = { projectsDirectory: '/fixture-only', language: 'en', theme: 'light' };
const profiles: ProviderProfile[] = [{ id: 'fixture-provider', name: 'Fixture API', provider: 'openai', model: 'fixture', outputMode: 'schema', hasKey: true, keyStorage: 'session' }];
const t = (_zh: string, en: string) => en;
let root: Root;
let container: HTMLDivElement;
const workspace = createRef<WorkspaceHandle>();
let harness: ReturnType<typeof installBridge>;
const releaseGates = new Set<() => void>();
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  const resolve = () => { release(); releaseGates.delete(resolve); };
  releaseGates.add(resolve);
  return { promise, resolve };
}
function project(id: string, composerDraft?: ComposerDraft): ProjectDetail {
  const score: ScoreSnapshot = { song: { title: id, artist: '', songId: 1, revisionId: 1, defaultTrack: 0, source: 'file', parts: [] }, editorRevision: 0 };
  return { project: { id, title: `Piece ${id}`, directory: `/fixture-only/${id}`, currentRevisionId: `${id}-score`, template: 'piano', constraints: '', createdAt: '2026-10-24', updatedAt: '2026-10-24' },
    revisions: [{ ...score, id: `${id}-score`, projectId: id, source: 'manual', status: 'accepted', hash: 'fixture', summary: 'Initial score', createdAt: '2026-10-24' }],
    messages: [], runs: [], artifacts: [], ...(composerDraft ? { composerDraft } : {}) };
}
function installBridge() {
  const projects = new Map(['A', 'B'].map(id => [id, project(id)]));
  const listeners = new Set<(event: AppEvent) => void>();
  const closeHandlers = new Set<() => Promise<void>>();
  const pending = new Set<Promise<unknown>>();
  const controls: {
    saveGate?: Promise<void>; runGate?: Promise<void>; openGate?: Promise<void>;
    saveError?: Error; runError?: Error;
  } = {};
  const record = (id: string) => {
    const value = projects.get(id);
    if (!value) throw new Error(`Unknown fixture project ${id}`);
    return value;
  };
  const dispatch = async (method: ApiMethod, raw: unknown): Promise<unknown> => {
    switch (method) {
      case 'window.getState': return { platform: 'other', focused: true, fullScreen: false, maximized: false };
      case 'projects.list': return [...projects.values()].map(value => structuredClone(value.project));
      case 'settings.get': return settings;
      case 'providers.list': return profiles;
      case 'runs.events': return [];
      case 'projects.open': {
        const { projectId } = raw as ApiMap['projects.open']['input'];
        if (projectId === 'B') await controls.openGate;
        return structuredClone(record(projectId));
      }
      case 'drafts.save': {
        const { projectId, draft } = raw as ApiMap['drafts.save']['input'];
        await controls.saveGate;
        if (controls.saveError) throw controls.saveError;
        record(projectId).composerDraft = structuredClone(draft);
        return structuredClone(draft);
      }
      case 'runs.create': {
        const input = raw as ApiMap['runs.create']['input'];
        await controls.runGate;
        if (controls.runError) throw controls.runError;
        const detail = record(input.projectId);
        const draft = detail.composerDraft;
        // The real transactional backend is covered in backend-drafts tests.
        if (draft && draft.id === input.draftId && draft.kind === input.kind && draft.prompt.trim() === input.prompt) {
          detail.composerDraft = { ...draft, prompt: '' };
        }
        const run: Run = { id: `run-${detail.runs.length}`, projectId: input.projectId, profileId: input.profileId, kind: input.kind, prompt: input.prompt,
          status: 'completed', stage: 'fixture', usage: { calls: 0, inputTokens: 0, outputTokens: 0 }, maxCalls: 1, createdAt: '2026-10-24', updatedAt: '2026-10-24' };
        detail.runs.push(run);
        return structuredClone(run);
      }
      default: throw new Error(`Unexpected fixture IPC: ${method}`);
    }
  };
  const invoke = vi.fn((method: ApiMethod, raw: unknown) => {
    const task = dispatch(method, raw);
    pending.add(task);
    void task.then(() => pending.delete(task), () => pending.delete(task));
    return task;
  });
  const bridge: OpenMusicBridge = {
    invoke: invoke as OpenMusicBridge['invoke'],
    subscribe: callback => { listeners.add(callback); return () => listeners.delete(callback); },
    onBeforeClose: callback => { closeHandlers.add(callback); return () => closeHandlers.delete(callback); },
  };
  Object.defineProperty(window, 'openMusic', { configurable: true, value: bridge });
  return { projects, controls, invoke, record,
    emit: (event: AppEvent) => { for (const listener of listeners) listener(event); },
    close: async () => { for (const handler of closeHandlers) await handler(); },
    drain: async () => { do { await Promise.allSettled([...pending]); await tick(); } while (pending.size); },
  };
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  HTMLElement.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  harness = installBridge();
});
afterEach(async () => {
  try {
    await act(async () => { for (const release of [...releaseGates]) release(); await harness.drain(); root.unmount(); });
  } finally { container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); }
});
async function renderWorkspace(initial: ProjectDetail, initialPrompt = '', preferences = settings) {
  await act(async () => root.render(<Workspace key={initial.project.id} ref={workspace} initial={initial} initialPrompt={initialPrompt}
    profiles={profiles} settings={preferences} theme={preferences.theme === 'dark' ? 'dark' : 'light'} t={t}
    onImport={vi.fn()} onSettings={vi.fn()} onProjectsChanged={vi.fn()} />));
}
async function renderApp() { await act(async () => { root.render(<App />); await tick(); }); }
function button(label: string, scope: ParentNode = container) {
  const found = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(value => value.getAttribute('aria-label') === label || value.textContent?.trim() === label);
  expect(found, `Button ${label}`).toBeDefined();
  return found!;
}
function composer() {
  const textarea = container.querySelector<HTMLTextAreaElement>('.om-composer textarea');
  expect(textarea).not.toBeNull(); return textarea!;
}
async function click(element: HTMLElement) { await act(async () => { element.click(); await tick(); }); }
async function type(text: string) {
  await act(async () => {
    const input = composer();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
  });
}
async function mode(kind: ComposerDraft['kind']) {
  const trigger = container.querySelector('[role="combobox"][aria-label="Creation mode"]')!;
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(0);
  });
  const label = kind === 'compose' ? 'Compose' : 'Edit score';
  const option = [...document.querySelectorAll('[role="option"]')].find(value => value.textContent?.trim() === label);
  expect(option).toBeDefined();
  await act(async () => {
    option!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(0);
  });
}
function selectedMode() { return container.querySelector('[aria-label="Creation mode"]')?.textContent?.trim(); }
async function flush() { await act(async () => { await workspace.current!.flush(); await harness.drain(); }); }
async function submit() { await act(async () => { container.querySelector('form.om-composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await tick(); }); }
const draftCalls = () => harness.invoke.mock.calls.filter(([method]) => method === 'drafts.save').map(([, input]) => input as ApiMap['drafts.save']['input']);

describe('project composer drafts through the renderer', () => {
  it('saves separate project text and mode on navigation and the normal close hook', async () => {
    await renderApp();
    await click(button('Piece A'));
    await type('A private idea'); await mode('edit');
    await click(button('Piece B'));
    expect(harness.record('A').composerDraft).toMatchObject({ prompt: 'A private idea', kind: 'edit' });
    expect(composer().value).toBe(''); expect(selectedMode()).toBe('Compose');
    await type('B private idea');
    await act(async () => harness.close());
    await act(async () => { root.unmount(); root = createRoot(container); });
    await renderApp();
    await click(button('Piece A'));
    expect(composer().value).toBe('A private idea'); expect(selectedMode()).toBe('Edit score');
    await click(button('Piece B'));
    expect(composer().value).toBe('B private idea'); expect(selectedMode()).toBe('Compose');
    expect(harness.invoke.mock.calls.some(([method]) => method === 'runs.create' || String(method) === 'revisions.save')).toBe(false);
  });

  it.each([false, true])('persists an initial home brief only when no explicit draft exists (existing=%s)', async exists => {
    const detail = harness.record('A');
    if (exists) detail.composerDraft = { id: 'empty', prompt: '', kind: 'edit' };
    await renderWorkspace(structuredClone(detail), 'A home inspiration');
    expect(composer().value).toBe(exists ? '' : 'A home inspiration');
    expect(selectedMode()).toBe(exists ? 'Edit score' : 'Compose');
    await flush();
    expect(detail.composerDraft).toMatchObject({ prompt: exists ? '' : 'A home inspiration', kind: exists ? 'edit' : 'compose' });
    expect(draftCalls()).toHaveLength(1);
    expect(detail.composerDraft).toMatchObject({ version: 2, execution: { profileId: 'fixture-provider', maxCalls: 64 } });
  });

  it('preserves a long home brief but explains the smaller submission limit without starting a run', async () => {
    const brief = 'A'.repeat(16_000);
    await renderWorkspace(harness.record('A'), brief);
    expect(composer().value).toBe(brief);
    await submit(); await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('8,000');
    expect(composer().value).toBe(brief);
    expect(harness.record('A').composerDraft?.prompt).toBe(brief);
    expect(harness.invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
  });

  it('keeps newer local input when background refresh and changed settings return an older draft', async () => {
    const detail = harness.record('A');
    detail.composerDraft = { id: 'old', prompt: 'Previously saved', kind: 'compose' };
    await renderWorkspace(structuredClone(detail));
    await type('Still typing locally'); await mode('edit');
    await act(async () => {
      harness.emit({ seq: 1, type: 'project', projectId: 'A', payload: {} });
      await vi.advanceTimersByTimeAsync(130);
    });
    await renderWorkspace(structuredClone(detail), 'A stale initial brief', { ...settings, theme: 'dark' });
    expect(composer().value).toBe('Still typing locally'); expect(selectedMode()).toBe('Edit score');
    await flush();
    expect(detail.composerDraft).toMatchObject({ prompt: 'Still typing locally', kind: 'edit' });
  });

  it('serializes slow saves and leaves the latest text and mode after overlapping flushes', async () => {
    await renderWorkspace(harness.record('A'));
    await type('First draft');
    const gate = deferred(); harness.controls.saveGate = gate.promise;
    let first!: Promise<void>;
    await act(async () => { first = workspace.current!.flush(); await tick(); });
    expect(draftCalls()).toHaveLength(1);
    await type('Intermediate draft'); await type('Latest draft'); await mode('edit');
    let second!: Promise<void>;
    await act(async () => { second = workspace.current!.flush(); await tick(); });
    expect(draftCalls()).toHaveLength(1);
    await act(async () => { gate.resolve(); await Promise.all([first, second]); await harness.drain(); });
    expect(draftCalls().map(call => call.draft.prompt)).toEqual(['First draft', 'Latest draft']);
    expect(harness.record('A').composerDraft).toMatchObject({ prompt: 'Latest draft', kind: 'edit' });
    expect(draftCalls()[0]!.draft.id).not.toBe(draftCalls()[1]!.draft.id);
  });

  it('blocks leaving or normal close after a draft save failure and allows a later retry', async () => {
    await renderApp(); await click(button('Piece A')); await type('Keep this after disk failure');
    harness.controls.saveError = new Error('fixture disk full');
    await click(button('Piece B'));
    expect(composer().value).toBe('Keep this after disk failure');
    expect(container.querySelector('.om-project-heading h1')?.textContent).toBe('Piece A');
    expect(container.textContent).toContain('fixture disk full');
    await act(async () => { await expect(harness.close()).rejects.toThrow('fixture disk full'); });
    harness.controls.saveError = undefined;
    await act(async () => harness.close());
    await click(button('Piece B')); await click(button('Piece A'));
    expect(composer().value).toBe('Keep this after disk failure');
  });

  it('flushes input typed while opening another project before replacing the workspace', async () => {
    await renderApp(); await click(button('Piece A')); await type('Before opening B');
    const gate = deferred(); harness.controls.openGate = gate.promise;
    await click(button('Piece B'));
    expect(container.querySelector('.om-project-heading h1')?.textContent).toBe('Piece A');
    await type('Typed while B was opening'); await mode('edit');
    await act(async () => { gate.resolve(); await harness.drain(); });
    expect(container.querySelector('.om-project-heading h1')?.textContent).toBe('Piece B');
    expect(harness.record('A').composerDraft).toMatchObject({ prompt: 'Typed while B was opening', kind: 'edit' });
    await click(button('Piece A'));
    expect(composer().value).toBe('Typed while B was opening');
  });

  it('waits for run registration on normal close and clears only submitted text while retaining mode', async () => {
    await renderApp(); await click(button('Piece A')); await type('A submitted phrase'); await mode('edit');
    const gate = deferred(); harness.controls.runGate = gate.promise;
    await submit();
    expect(harness.invoke.mock.calls.filter(([method]) => method === 'runs.create')).toHaveLength(1);
    let closed = false;
    let closing!: Promise<void>;
    await act(async () => { closing = harness.close().then(() => { closed = true; }); await tick(); });
    expect(closed).toBe(false); expect(composer().value).toBe('A submitted phrase');
    await act(async () => { gate.resolve(); await closing; await harness.drain(); });
    expect(closed).toBe(true); expect(composer().value).toBe(''); expect(selectedMode()).toBe('Edit score');
    expect(harness.record('A').composerDraft).toMatchObject({ prompt: '', kind: 'edit' });
    expect(draftCalls()).toHaveLength(1);
    await click(button('Piece B')); await click(button('Piece A'));
    expect(composer().value).toBe(''); expect(selectedMode()).toBe('Edit score');
  });

  it('retains saved text and mode after registration fails and can submit again', async () => {
    await renderWorkspace(harness.record('A'));
    await type('Try this again'); await mode('edit');
    const gate = deferred(); harness.controls.runGate = gate.promise; harness.controls.runError = new Error('fixture provider unavailable');
    await submit();
    await act(async () => { gate.resolve(); await harness.drain(); });
    expect(composer().value).toBe('Try this again'); expect(selectedMode()).toBe('Edit score');
    expect(harness.record('A').composerDraft).toMatchObject({ prompt: 'Try this again', kind: 'edit' });
    expect(container.textContent).toContain('fixture provider unavailable');
    harness.controls.runError = undefined;
    await submit(); await flush();
    expect(composer().value).toBe(''); expect(selectedMode()).toBe('Edit score');
    expect(harness.record('A').runs).toHaveLength(1);
  });

  it('captures submitted text and mode before waiting for a slow draft save', async () => {
    harness.record('A').composerDraft = { id: 'saved-ensemble', kind: 'compose', prompt: '', execution: { profileId: 'fixture-provider', durationSeconds: 30, difficulty: 'intermediate', maxCalls: 64, instruments: ['贝斯', '鼓'], styleId: 'funk' } };
    await renderWorkspace(harness.record('A'));
    await type('Submit this original idea');
    const gate = deferred(); harness.controls.saveGate = gate.promise;
    await submit();
    expect(draftCalls()).toHaveLength(1);
    const submittedId = draftCalls()[0]!.draft.id;
    expect(harness.invoke.mock.calls.some(([method]) => method === 'runs.create')).toBe(false);
    await type('Keep this later idea'); await mode('edit');
    await act(async () => { gate.resolve(); await harness.drain(); });
    await flush();
    const input = harness.invoke.mock.calls.find(([method]) => method === 'runs.create')![1] as ApiMap['runs.create']['input'];
    expect(input).toMatchObject({ draftId: submittedId, prompt: 'Submit this original idea', kind: 'compose', styleId: 'funk', instruments: ['贝斯', '鼓'] });
    expect(composer().value).toBe('Keep this later idea'); expect(selectedMode()).toBe('Edit score');
    expect(harness.record('A').composerDraft).toMatchObject({ prompt: 'Keep this later idea', kind: 'edit' });
    expect(harness.record('A').composerDraft!.id).not.toBe(submittedId);
  });

  it.each(['new-text', 'same-text-again', 'same-mode-again'] as const)('keeps edits made during delayed registration (%s)', async scenario => {
    await renderWorkspace(harness.record('A'));
    await type('Original idea');
    const gate = deferred(); harness.controls.runGate = gate.promise;
    await submit();
    const input = harness.invoke.mock.calls.find(([method]) => method === 'runs.create')![1] as ApiMap['runs.create']['input'];
    expect(input.draftId).toBeTruthy();
    if (scenario === 'same-mode-again') { await mode('edit'); await mode('compose'); }
    else { await type('A newer idea'); if (scenario === 'same-text-again') await type('Original idea'); }
    let flushed = false;
    let flushing!: Promise<void>;
    await act(async () => { flushing = workspace.current!.flush().then(() => { flushed = true; }); await tick(); });
    expect(flushed).toBe(false);
    await act(async () => { gate.resolve(); await flushing; await harness.drain(); });
    const expected = scenario === 'new-text' ? 'A newer idea' : 'Original idea';
    expect(composer().value).toBe(expected); expect(selectedMode()).toBe('Compose');
    expect(harness.record('A').composerDraft).toMatchObject({ prompt: expected, kind: 'compose' });
    expect(harness.record('A').composerDraft!.id).not.toBe(input.draftId);
    expect(harness.record('A').runs).toHaveLength(1);
  });
});
