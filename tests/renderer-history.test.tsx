// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackend, type Backend } from '../apps/desktop/src/backend/index';
import { adoptSnapshotFixture } from './revision-fixture';
import { captureScoreContext } from '../apps/desktop/src/renderer/score-context';
import { ProjectStore } from '../apps/desktop/src/backend/store';
import type { AppEvent, Message, ProjectDetail, Run, ScoreRevision, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';

// Only the media host is substituted. Workspace actions cross the real backend,
// SQLite and revision-file boundary; these tests do not claim audio acceptance.
const media = vi.hoisted(() => ({
  mounts: [] as ScoreSnapshot[], previews: [] as ScoreSnapshot[],
  restore: vi.fn(), pause: vi.fn(), previewPause: vi.fn(),
}));
vi.mock('../apps/desktop/src/renderer/PlayerPane', async () => {
  const React = await import('react');
  return { PlayerPane: React.forwardRef(function HistoryTestPlayer(props: {
    initial: ScoreSnapshot; preview?: boolean;
    onSnapshot?: (snapshot: ScoreSnapshot) => void;
  }, ref) {
    const current = React.useRef(props.initial);
    const [title, setTitle] = React.useState(props.initial.song.title);
    React.useImperativeHandle(ref, () => ({
      snapshot: () => current.current,
      pause: props.preview ? media.previewPause : media.pause,
      mix: () => undefined,
      restore: async (snapshot: ScoreSnapshot) => {
        await media.restore(snapshot);
        current.current = snapshot; setTitle(snapshot.song.title);
        props.onSnapshot?.(snapshot);
      },
    }));
    React.useEffect(() => {
      (props.preview ? media.previews : media.mounts).push(props.initial);
    }, []);
    return props.preview ? <div data-testid="history-preview">{title}</div> : <div data-testid="current-editor">
      <span>{title}</span>
    </div>;
  }) };
});
import { Workspace, type WorkspaceHandle } from '../apps/desktop/src/renderer/Workspace';

let root: Root;
let container: HTMLDivElement;
const workspace = createRef<WorkspaceHandle>();
const directories: string[] = [];
const backends: Backend[] = [];
let drainBackend: () => Promise<void>;
beforeEach(() => {
  // Keep UI debounces from firing between actions; actual filesystem promises
  // remain real and are drained within the act that starts each operation.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  media.mounts.length = 0; media.previews.length = 0;
  media.restore.mockReset(); media.pause.mockReset(); media.previewPause.mockReset();
  drainBackend = async () => {};
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  for (const backend of backends.splice(0)) await backend.close();
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'openmusic-history-')); directories.push(directory);
  const listeners = new Set<(event: AppEvent) => void>();
  const resolveProvider = vi.fn(async () => { throw new Error('History must never request a model'); });
  const options = { dataRoot: join(directory, 'data'), projectsDirectory: join(directory, 'projects'), assetRoot: join(directory, 'assets'),
    emit: (event: AppEvent) => { for (const listener of listeners) listener(event); }, resolveProvider };
  const backend = await createBackend(options); backends.push(backend);
  const created = await backend.invoke('projects.create', { title: 'First phrase', template: 'piano' });
  const first = created.revisions[0]!;
  const middle = await adoptSnapshotFixture(backend, { projectId: created.project.id, baseRevisionId: first.id,
    snapshot: { ...first, editorRevision: 1, song: { ...first.song, title: 'Middle phrase' } } });
  const current = await adoptSnapshotFixture(backend, { projectId: created.project.id, baseRevisionId: middle.id,
    snapshot: { ...middle, editorRevision: 2, song: { ...middle.song, title: 'Current phrase' } } });
  const detail = await backend.invoke('projects.open', { projectId: created.project.id });
  let restoreGate: Promise<void> | undefined;
  const pending = new Set<Promise<unknown>>();
  const invoke = vi.fn((method: string, input: unknown) => {
    const task = method === 'revisions.restore' && restoreGate
      ? restoreGate.then(() => backend.invoke(method, input)) : backend.invoke(method, input);
    pending.add(task);
    void task.then(() => pending.delete(task), () => pending.delete(task));
    return task;
  });
  drainBackend = async () => {
    do {
      await Promise.allSettled([...pending]);
      // Drain the await continuations of Workspace.apply/perform, including
      // follow-up saves and refreshes, before deciding the bridge is idle.
      await new Promise<void>(resolve => setImmediate(resolve));
    } while (pending.size);
  };
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke,
    subscribe: (callback: (event: AppEvent) => void) => { listeners.add(callback); return () => listeners.delete(callback); } } });
  return { backend, options, detail, first, middle, current, invoke, resolveProvider,
    delayRestoreUntil: (gate: Promise<void>) => { restoreGate = gate; } };
}

async function mount(detail: ProjectDetail) {
  await act(async () => root.render(<Workspace ref={workspace} initial={detail} profiles={[]}
    settings={{ projectsDirectory: '/unused-test-directory', language: 'en', theme: 'light' }} theme="light" t={(_zh, en) => en}
    onImport={vi.fn()} onSettings={vi.fn()} onProjectsChanged={vi.fn()} />));
}
function button(text: string, scope: ParentNode = document) {
  const found = Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(item => item.textContent?.trim() === text);
  expect(found, `Expected a button labeled "${text}"`).toBeDefined();
  return found!;
}
async function click(element: HTMLElement) { await act(async () => { element.click(); await drainBackend(); }); }
function seedRecords(detail: ProjectDetail, records: Array<{ kind: string; id: string; value: Run | ScoreRevision | Message }>) {
  const store = new ProjectStore(detail.project.directory);
  try { for (const record of records) store.put(record.kind, record.id, record.value); }
  finally { store.close(); }
}
function historyRow(summary: string) {
  const row = Array.from(document.querySelectorAll('.om-history article')).find(item => item.querySelector('strong')?.textContent === summary);
  expect(row, `Expected history entry ${summary}`).toBeDefined();
  return row!;
}
async function preview(summary: string) {
  await click(button('History', container));
  await click(button('Preview', historyRow(summary)));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
}

describe('history preview across the renderer and persisted project', () => {
  it.each(['manual', 'import', 'ai-edit'] as const)('previews an accepted %s revision and returns without saving or replacing the current editor', async source => {
    const fixture = await setup();
    // Source metadata is seeded locally; this does not invoke import or AI.
    const first: ScoreRevision = { ...fixture.first, source };
    seedRecords(fixture.detail, [{ kind: 'revision', id: first.id, value: first }]);
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id });
    await mount(detail);
    const editor = container.querySelector('[data-testid="current-editor"]');
    await preview('Created blank score');
    expect(container.querySelector('[data-testid="history-preview"]')?.textContent).toBe('First phrase');
    expect(media.previews).toEqual([first]);
    expect(media.pause).toHaveBeenCalledOnce();
    expect(container.querySelector('.om-history-preview-banner')?.textContent).toContain('Read only');
    await click(button('Back to current score', container));
    expect(container.querySelector('[data-testid="history-preview"]')).toBeNull();
    expect(container.querySelector('[data-testid="current-editor"]')).toBe(editor);
    expect(editor?.textContent).toContain('Current phrase');
    expect(media.mounts).toHaveLength(1);
    expect(media.restore).not.toHaveBeenCalled();
    expect(media.previewPause).toHaveBeenCalledOnce();
    expect(fixture.invoke).not.toHaveBeenCalled();
    expect(await fixture.backend.invoke('projects.open', { projectId: detail.project.id })).toEqual(detail);
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });

  it('restores a preview into one new revision and preserves history after reopening SQLite', async () => {
    const fixture = await setup();
    await mount(fixture.detail);
    await preview('Created blank score');
    await click(button('Restore this revision', container));
    expect(container.querySelector('[data-testid="history-preview"]')).toBeNull();
    const persisted = await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id });
    const restored = persisted.revisions.find(revision => revision.id === persisted.project.currentRevisionId)!;
    expect(persisted.revisions).toHaveLength(fixture.detail.revisions.length + 1);
    expect(restored).toMatchObject({ source: 'restore', status: 'accepted', parentId: fixture.current.id, song: fixture.first.song });
    expect(restored.id).not.toBe(fixture.first.id);
    for (const old of fixture.detail.revisions) expect(persisted.revisions.find(revision => revision.id === old.id)).toEqual(old);
    expect(fixture.invoke.mock.calls.filter(([method]) => method === 'revisions.restore')).toHaveLength(1);
    expect(media.restore).toHaveBeenCalledExactlyOnceWith(restored);
    expect(media.mounts).toHaveLength(1);
    expect(container.querySelector('[data-testid="current-editor"]')?.textContent).toContain('First phrase');
    await act(async () => root.unmount()); root = createRoot(container);
    await fixture.backend.close();
    const reopened = await createBackend(fixture.options); backends.push(reopened);
    expect(await reopened.invoke('projects.open', { projectId: fixture.detail.project.id })).toEqual(persisted);
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });

  it('preserves the unsent conversation and its source context when restoring another revision', async () => {
    const fixture = await setup();
    const context = captureScoreContext(fixture.current, fixture.current.id, { partId: fixture.current.song.parts[0]!.partId, startMeasure: 0, endMeasure: 0 })!;
    const draft = { id: randomUUID(), prompt: 'Explain this passage', kind: 'ask' as const, context: [context] };
    await fixture.backend.invoke('drafts.save', { projectId: fixture.detail.project.id, draft });
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id });
    await mount(detail);
    await preview('Created blank score');
    await click(button('Restore this revision', container));
    const persisted = await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id });
    expect(persisted.revisions).toHaveLength(fixture.detail.revisions.length + 1);
    expect(persisted.composerDraft?.prompt).toBe(draft.prompt);
    expect(persisted.composerDraft?.context).toEqual([context]);
    expect(container.querySelector('.om-context-chip.is-stale')).not.toBeNull();
    expect(fixture.invoke.mock.calls.some(([method]) => method === 'revisions.save')).toBe(false);
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });

  it('submits only one restore when the user clicks twice before the first restore completes', async () => {
    const fixture = await setup();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    fixture.delayRestoreUntil(gate);
    await mount(fixture.detail);
    await preview('Created blank score');
    const restore = button('Restore this revision', container);
    try {
      await act(async () => { restore.click(); restore.click(); });
      expect(fixture.invoke.mock.calls.filter(([method]) => method === 'revisions.restore')).toHaveLength(1);
      expect(restore.disabled).toBe(true);
    } finally { await act(async () => { release(); await drainBackend(); }); }
    expect(container.querySelector('[data-testid="history-preview"]')).toBeNull();
    const persisted = await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id });
    expect(persisted.revisions).toHaveLength(fixture.detail.revisions.length + 1);
    expect(persisted.revisions.filter(revision => revision.source === 'restore')).toHaveLength(1);
    expect(media.restore).toHaveBeenCalledOnce();
  });

  it('allows preview while a generation is running but disables both restore entry points', async () => {
    const fixture = await setup();
    const run: Run = { id: randomUUID(), projectId: fixture.detail.project.id, kind: 'edit', profileId: 'fixture-only',
      prompt: 'Never sent to a model', status: 'running', stage: 'compose', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      usage: { calls: 0, inputTokens: 0, outputTokens: 0 }, maxCalls: 1 };
    seedRecords(fixture.detail, [{ kind: 'run', id: run.id, value: run }]);
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id });
    await mount(detail);
    await click(button('History', container));
    const row = historyRow('Created blank score');
    expect(button('Restore', row).disabled).toBe(true);
    await click(button('Restore', row));
    await click(button('Preview', row));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const restore = button('Restore this revision', container);
    expect(restore.disabled).toBe(true);
    await click(restore);
    expect(container.querySelector('[data-testid="history-preview"]')?.textContent).toBe('First phrase');
    await click(button('Back to current score', container));
    expect(fixture.invoke).not.toHaveBeenCalled();
    expect(await fixture.backend.invoke('projects.open', { projectId: detail.project.id })).toEqual(detail);
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });

  it('keeps the saved current score when restore persistence fails, and permits retry', async () => {
    const fixture = await setup();
    await mount(fixture.detail);
    const revisionsPath = join(fixture.detail.project.directory, 'revisions');
    const backupPath = join(fixture.detail.project.directory, 'revisions-backup');
    await rename(revisionsPath, backupPath);
    try {
      await writeFile(revisionsPath, 'An isolated fixture blocks revision writes.');
      await preview('Created blank score');
      await click(button('Restore this revision', container));
      expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/\S/);
      expect(fixture.invoke.mock.calls.filter(([method]) => method === 'revisions.restore')).toHaveLength(1);
      expect(await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id })).toEqual(fixture.detail);
      expect(media.restore).not.toHaveBeenCalled();
    } finally {
      await rm(revisionsPath, { force: true });
      await rename(backupPath, revisionsPath);
    }
    await click(button('Restore this revision', container));
    const restored = await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id });
    expect(restored.revisions).toHaveLength(fixture.detail.revisions.length + 1);
    expect(media.restore).toHaveBeenCalledOnce();
  });

  it('does not offer restoration for the current revision or a discarded revision from a message', async () => {
    const fixture = await setup();
    const discarded: ScoreRevision = { ...fixture.first, id: randomUUID(), status: 'discarded', source: 'ai-edit', summary: 'Discarded idea' };
    const message: Message = { id: randomUUID(), projectId: fixture.detail.project.id, role: 'assistant', text: 'An earlier discarded idea',
      revisionId: discarded.id, createdAt: new Date().toISOString() };
    seedRecords(fixture.detail, [{ kind: 'revision', id: discarded.id, value: discarded }, { kind: 'message', id: message.id, value: message }]);
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id });
    await mount(detail);
    await preview(fixture.current.summary);
    expect(container.querySelector('[data-testid="history-preview"]')?.textContent).toBe('Current phrase');
    expect(container.querySelector('.om-history-preview-banner')?.textContent).not.toContain('Restore this revision');
    await click(button('Back to current score', container));
    await click(button('View this revision', container));
    expect(container.querySelector('[data-testid="history-preview"]')?.textContent).toBe('First phrase');
    expect(container.querySelector('.om-history-preview-banner')?.textContent).not.toContain('Restore this revision');
    expect(container.querySelector('.om-candidate-actions')).toBeNull();
    expect(media.restore).not.toHaveBeenCalled();
    expect(fixture.invoke).not.toHaveBeenCalled();
    expect(await fixture.backend.invoke('projects.open', { projectId: detail.project.id })).toEqual(detail);
  });

  it('finds the same localized revision by English or Chinese terms after the history page refreshes', async () => {
    const fixture = await setup();
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.detail.project.id, compact: true });
    await mount(detail);
    await click(button('History', container));
    const search = document.querySelector<HTMLInputElement>('[aria-label="Search version history"]')!;
    for (const term of ['Created blank score', '创建空白曲谱', '手动编辑']) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, term);
        search.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(181); await drainBackend(); });
      expect(fixture.invoke).toHaveBeenLastCalledWith('projects.page', expect.objectContaining({ collection: 'revisions', query: term }));
      expect(document.querySelectorAll('.om-history article')).toHaveLength(1);
      historyRow('Created blank score');
    }
    await click(button('Preview', historyRow('Created blank score')));
    expect(container.querySelector('[data-testid="history-preview"]')?.textContent).toBe('First phrase');
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });
});
