// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiMethod, ProjectDetail, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';

const playerState = vi.hoisted(() => ({ snapshot: undefined as ScoreSnapshot | undefined, restore: vi.fn(), pause: vi.fn(),
  mounts: [] as ScoreSnapshot[], snapshotCallbacks: [] as Array<(snapshot: ScoreSnapshot) => void> }));
vi.mock('../apps/desktop/src/renderer/PlayerPane', async () => {
  const React = await import('react');
  return { PlayerPane: React.forwardRef(function TestPlayer(props: { initial: ScoreSnapshot; onSnapshot?: (snapshot: ScoreSnapshot) => void; preview?: boolean }, ref) {
    React.useImperativeHandle(ref, () => ({ snapshot: () => playerState.snapshot, restore: playerState.restore, pause: playerState.pause, mix: () => undefined }));
    React.useEffect(() => { if (!props.preview) { playerState.mounts.push(props.initial); if (props.onSnapshot) playerState.snapshotCallbacks.push(props.onSnapshot); } }, []);
    return props.preview ? <div data-testid="readonly-preview">Preview: {props.initial.song.title}</div> : <button data-loaded-title={props.initial.song.title} onClick={() => props.onSnapshot?.(playerState.snapshot!)}>Report score snapshot</button>;
  }) };
});
import { Workspace, type WorkspaceHandle } from '../apps/desktop/src/renderer/Workspace';

function fixture(): ProjectDetail {
  const snapshot: ScoreSnapshot = { song: { title: 'Score', artist: '', songId: 1, revisionId: 1, defaultTrack: 0, source: 'file', parts: [] }, editorRevision: 7 };
  return { project: { id: 'p1', title: 'A piece', directory: '/projects/p1', createdAt: '2026-10-23', updatedAt: '2026-10-23', currentRevisionId: 'r1', constraints: '', template: 'piano' },
    revisions: [{ ...snapshot, id: 'r1', projectId: 'p1', source: 'import', status: 'accepted', summary: 'Import', hash: 'one', createdAt: '2026-10-23' },
      { ...snapshot, id: 'r2', parentId: 'r1', projectId: 'p1', source: 'ai-edit', status: 'candidate', summary: 'Lighter accompaniment', hash: 'two', createdAt: '2026-10-24' }], messages: [], runs: [], artifacts: [] };
}
let root: Root;
let container: HTMLDivElement;
const workspace = createRef<WorkspaceHandle>();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLDialogElement.prototype.showModal = vi.fn();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  playerState.restore.mockReset(); playerState.pause.mockReset();
  playerState.mounts.length = 0; playerState.snapshotCallbacks.length = 0;
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function mount(detail: ProjectDetail, invoke: ReturnType<typeof vi.fn>, initialPrompt?: string) {
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, subscribe: () => () => {} } });
  await act(async () => root.render(<Workspace ref={workspace} initial={detail} initialPrompt={initialPrompt} profiles={[{ id: 'provider', name: 'My API', provider: 'openai', model: 'model', outputMode: 'schema', hasKey: true, keyStorage: 'session' }]} settings={{ projectsDirectory: '/projects', language: 'en', theme: 'light' }} theme="light" t={(_zh, en) => en} onImport={vi.fn()} onSettings={vi.fn()} onProjectsChanged={vi.fn()} />));
}
async function click(element: Element | null) { expect(element).not.toBeNull(); await act(async () => (element as HTMLElement).click()); }

describe('workspace revision boundary', () => {
  it('carries the home brief into the composer without starting a run or overwriting the draft on refresh', async () => {
    const detail = fixture();
    const invoke = vi.fn();
    await mount(detail, invoke, 'A quiet piano melody');
    expect(container.querySelector<HTMLTextAreaElement>('.om-composer textarea')?.value).toBe('A quiet piano melody');
    expect(invoke).not.toHaveBeenCalled();
    await click(Array.from(container.querySelectorAll('.om-chat-welcome button')).find(button => button.textContent?.includes('lighter')) ?? null);
    await mount(detail, invoke, 'A quiet piano melody');
    expect(container.querySelector<HTMLTextAreaElement>('.om-composer textarea')?.value).toBe('Keep the melody and make the accompaniment lighter.');
  });

  it('exposes the selected score and comparison choices as pressed buttons', async () => {
    await mount(fixture(), vi.fn());
    expect(container.querySelector('.om-score-tabs button')?.getAttribute('aria-pressed')).toBe('true');
    await click(container.querySelectorAll('.om-score-tabs button')[1]!);
    expect(container.querySelector('.om-score-tabs button')?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('.om-score-tabs button')[1]?.getAttribute('aria-pressed')).toBe('true');
    const [original, candidate] = container.querySelectorAll<HTMLButtonElement>('.om-segment button');
    expect(original?.textContent).toBe('Original');
    expect(candidate?.textContent).toBe('Candidate');
    expect(candidate?.getAttribute('aria-pressed')).toBe('true');
    expect(original?.getAttribute('aria-pressed')).toBe('false');
    await click(original!);
    expect(candidate?.getAttribute('aria-pressed')).toBe('false');
    expect(original?.getAttribute('aria-pressed')).toBe('true');
    const details = container.querySelector<HTMLDetailsElement>('.om-candidate-banner details')!;
    expect(details.open).toBe(false);
    await click(details.querySelector('summary'));
    expect(details.open).toBe(true);
    expect(original?.getAttribute('aria-pressed')).toBe('true');
  });

  it('submits the saved base without creating a manual revision', async () => {
    const detail = fixture();
    playerState.snapshot = detail.revisions[0];
    const invoke = vi.fn(async (method: ApiMethod) => {
      if (method === 'projects.open') return detail;
      return {};
    });
    await mount(detail, invoke);
    await click(Array.from(container.querySelectorAll('.om-chat-welcome button')).find(button => button.textContent?.includes('lighter')) ?? null);
    await act(async () => { container.querySelector('form.om-composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    const methods = invoke.mock.calls.map(call => call[0]);
    expect(methods).not.toContain('revisions.save');
    expect(invoke).toHaveBeenCalledWith('runs.create', expect.objectContaining({ baseRevisionId: 'r1', snapshot: expect.objectContaining({ editorRevision: 7 }), kind: 'edit' }));
  });

  it('keeps the current score when candidate adoption fails', async () => {
    const detail = fixture();
    playerState.snapshot = detail.revisions[0];
    const invoke = vi.fn(async (method: ApiMethod) => {
      if (method === 'revisions.adopt') throw new Error('disk full');
      if (method === 'drafts.save') return {};
      return detail;
    });
    await mount(detail, invoke);
    await click(container.querySelectorAll('.om-score-tabs button')[1]!);
    await click(Array.from(container.querySelectorAll('.om-candidate-actions button')).find(button => button.textContent?.includes('Apply')) ?? null);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('disk full');
    expect(playerState.restore).not.toHaveBeenCalled();
    expect(invoke.mock.calls.some(call => String(call[0]) === 'revisions.save')).toBe(false);
  });

  it('remounts the committed score and ignores snapshots from the retired player if applying it in place fails', async () => {
    const detail = fixture();
    playerState.snapshot = detail.revisions[0];
    playerState.restore.mockRejectedValueOnce(new Error('notation failed'));
    const applied = { ...detail.revisions[1]!, status: 'accepted' as const, song: { ...detail.revisions[1]!.song, title: 'Applied score' } };
    const persisted = { ...detail, project: { ...detail.project, currentRevisionId: applied.id }, revisions: [detail.revisions[0]!, applied] };
    const invoke = vi.fn(async (method: ApiMethod) => method === 'revisions.adopt' ? applied : persisted);
    await mount(detail, invoke);
    const retiredChange = playerState.snapshotCallbacks[0]!;
    await click(container.querySelectorAll('.om-score-tabs button')[1]!);
    await click(Array.from(container.querySelectorAll('.om-candidate-actions button')).find(button => button.textContent?.includes('Apply')) ?? null);
    expect(playerState.restore).toHaveBeenCalledOnce();
    expect(playerState.mounts.map(value => value.song.title)).toEqual(['Score', 'Applied score']);
    expect(container.querySelector('[data-loaded-title="Applied score"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('use version history');
    expect(container.querySelector('.om-score-edit')).toBeNull();
    await act(async () => { retiredChange({ ...detail.revisions[0]!, editorRevision: 99 }); await workspace.current!.flush(); });
    expect(invoke.mock.calls.some(call => String(call[0]) === 'revisions.save')).toBe(false);
  });

  it('keeps the existing player after adoption and points back to version history', async () => {
    const detail = fixture();
    playerState.snapshot = detail.revisions[0];
    playerState.restore.mockResolvedValue(undefined);
    const applied = { ...detail.revisions[1]!, status: 'accepted' as const };
    const invoke = vi.fn(async (method: ApiMethod) => method === 'revisions.adopt' ? applied : { ...detail, revisions: [detail.revisions[0], applied] });
    await mount(detail, invoke);
    await click(container.querySelectorAll('.om-score-tabs button')[1]!);
    await click(Array.from(container.querySelectorAll('.om-candidate-actions button')).find(button => button.textContent?.includes('Apply')) ?? null);
    expect(playerState.restore).toHaveBeenCalledOnce();
    expect(playerState.mounts).toHaveLength(1);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Earlier versions remain in History');
  });

  it('opens the immutable revision from an old message without candidate actions', async () => {
    const detail = fixture();
    detail.revisions[0]!.song = { ...detail.revisions[0]!.song, title: 'Original message score' };
    detail.messages.push({ id: 'message', projectId: 'p1', role: 'assistant', text: 'Here is the score.', revisionId: 'r1', createdAt: '2026-10-23' });
    playerState.snapshot = detail.revisions[0];
    await mount(detail, vi.fn());
    await click(container.querySelector('.om-message button'));
    expect(container.querySelector('[data-testid="readonly-preview"]')?.textContent).toContain('Original message score');
    expect(container.querySelector('.om-history-preview-banner')?.textContent).toContain('Read only');
    expect(container.querySelector('.om-candidate-actions')).toBeNull();
    expect(playerState.restore).not.toHaveBeenCalled();
  });

  it('collapses and reopens the conversation without clearing its contents', async () => {
    const detail = fixture();
    await mount(detail, vi.fn());
    await click(container.querySelector('[aria-label="Collapse conversation"]'));
    expect(container.querySelector('#openmusic-chat')?.hasAttribute('hidden')).toBe(true);
    expect(container.querySelector('.om-studio')?.classList.contains('om-chat-collapsed')).toBe(true);
    await click(container.querySelector('[aria-label="Expand conversation"]'));
    expect(container.querySelector('#openmusic-chat')?.hasAttribute('hidden')).toBe(false);
  });

  it('shows only the composer for an interrupted edit even with a legacy three-role snapshot', async () => {
    const detail = fixture();
    const model = { provider: 'openai-compatible' as const, model: 'composition-model', baseURL: 'http://localhost:1234/v1', mode: 'json' as const };
    detail.runs.push({ id: 'run', projectId: 'p1', kind: 'edit', profileId: 'provider', prompt: 'Edit', status: 'interrupted', stage: 'compose', createdAt: '2026-10-23', updatedAt: '2026-10-23', usage: { calls: 2, inputTokens: 20, outputTokens: 10 }, maxCalls: 10,
      modelSnapshot: { planner: { ...model, model: 'planning-model' }, composer: model, reviewer: { ...model, model: 'review-model' } } });
    await mount(detail, vi.fn());
    const modelDetails = container.querySelector('.om-run-models');
    expect(modelDetails?.textContent).not.toContain('planning-model');
    expect(modelDetails?.textContent).toContain('composition-model');
    expect(modelDetails?.textContent).not.toContain('review-model');
    expect(modelDetails?.textContent).toContain('http://localhost:1234/v1');
    expect(modelDetails?.hasAttribute('open')).toBe(false);
  });

  it('keeps export projection warnings visible on completion and in saved artifacts', async () => {
    const detail = fixture();
    playerState.snapshot = detail.revisions[0];
    const artifact = { id: 'midi', projectId: 'p1', revisionId: 'r1', format: 'mid' as const, name: 'score.mid', createdAt: '2026-10-23', sha256: 'hash', path: '/projects/score.mid', warnings: ['One performance effect could not be represented in MIDI.'] };
    const invoke = vi.fn(async (method: ApiMethod) => {
      if (method === 'exports.create') return artifact;
      if (method === 'exports.saveAs') return true;
      if (method === 'projects.open') return { ...detail, artifacts: [artifact] };
      return detail;
    });
    await mount(detail, invoke);
    await click(Array.from(container.querySelectorAll('.om-toolbar button')).find(button => button.textContent?.includes('Export')) ?? null);
    await click(Array.from(document.querySelectorAll('.om-export-grid button')).find(button => button.textContent?.includes('MIDI')) ?? null);
    expect(document.querySelector('.om-export-notice')?.textContent).toContain(artifact.warnings[0]);
    expect(document.querySelector('.om-artifact-warnings')?.textContent).toContain(artifact.warnings[0]);
  });
});
