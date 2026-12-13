// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers';
import { expect, it, vi } from 'vitest';
import { createBackend } from '../apps/desktop/src/backend/index';
import type { ProjectDetail, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';

// Exercise real Workspace -> backend -> SQLite, substituting only the media
// host. Race/failure variants live in renderer-drafts and backend-drafts.
vi.mock('../apps/desktop/src/renderer/PlayerPane', async () => {
  const React = await import('react');
  return { PlayerPane: React.forwardRef(function TestPlayer({ initial }: { initial: ScoreSnapshot }, ref) {
    React.useImperativeHandle(ref, () => ({ snapshot: () => initial, pause: vi.fn() }));
    return <div>{initial.song.title}</div>;
  }) };
});
import { Workspace, type WorkspaceHandle } from '../apps/desktop/src/renderer/Workspace';

it('restores separate project drafts and modes through the real renderer and reopened SQLite', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const directory = await mkdtemp(join(tmpdir(), 'openmusic-renderer-draft-'));
  const resolveProvider = vi.fn(async () => { throw new Error('Draft persistence must never request a model'); });
  const options = { dataRoot: join(directory, 'data'), projectsDirectory: join(directory, 'projects'),
    assetRoot: join(directory, 'assets'), emit: vi.fn(), resolveProvider };
  let backend = await createBackend(options);
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const workspace = createRef<WorkspaceHandle>();
  const requests = new Set<Promise<unknown>>();
  const invoke = vi.fn((method: string, input: unknown) => {
    const task = backend.invoke(method, input); requests.add(task);
    void task.then(() => requests.delete(task), () => requests.delete(task));
    return task;
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, subscribe: () => () => {} } });
  const drain = async () => {
    do {
      await Promise.allSettled([...requests]);
      await new Promise<void>(resolve => setImmediate(resolve));
    } while (requests.size);
  };
  const mount = async (detail: ProjectDetail, initialPrompt?: string) => {
    await act(async () => root.render(<Workspace key={detail.project.id} ref={workspace} initial={detail}
      initialPrompt={initialPrompt} profiles={[]} settings={{ projectsDirectory: options.projectsDirectory, language: 'en', theme: 'light' }}
      theme="light" t={(_zh, en) => en} onImport={vi.fn()} onSettings={vi.fn()} onProjectsChanged={vi.fn()} />));
  };
  const textarea = () => container.querySelector<HTMLTextAreaElement>('.om-composer textarea')!;
  const type = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea(), value);
      textarea().dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  try {
    // A project brief may be longer than a sendable prompt. It must remain
    // savable instead of trapping the user behind a failing close flush.
    const homeBrief = '琴'.repeat(16_000);
    const first = await backend.invoke('projects.create', { title: 'First draft', template: 'piano', constraints: homeBrief });
    const second = await backend.invoke('projects.create', { title: 'Second draft', template: 'guitar' });
    await mount(first, first.project.constraints);
    await act(async () => { await vi.advanceTimersByTimeAsync(550); await drain(); });
    expect((await backend.invoke('projects.open', { projectId: first.project.id })).composerDraft?.prompt).toBe(homeBrief);
    await type('  A quiet melody\nKeep this whitespace.  ');
    await act(async () => workspace.current!.flush());
    await mount(second);
    expect(container.querySelector('.om-first-score')).not.toBeNull();
    expect(container.querySelector('.om-chat-welcome')?.textContent).not.toContain('lighter');
    await act(async () => {
      const open = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-first-score button')).find(button => button.textContent === 'Open blank score')!;
      open.click();
    });
    await act(async () => {
      const lighter = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-chat-welcome button')).find(button => button.textContent?.includes('lighter'))!;
      lighter.click();
    });
    await type('Retain the second project accompaniment');
    await act(async () => workspace.current!.flush());
    await mount(await backend.invoke('projects.open', { projectId: first.project.id }));
    expect(textarea().value).toBe('  A quiet melody\nKeep this whitespace.  ');
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toContain('Compose');
    await act(async () => { await workspace.current!.flush(); root.render(null); });
    await backend.close();
    backend = await createBackend(options);
    const restoredFirst = await backend.invoke('projects.open', { projectId: first.project.id });
    const restoredSecond = await backend.invoke('projects.open', { projectId: second.project.id });
    expect(restoredFirst.revisions).toEqual(first.revisions);
    expect(restoredSecond.revisions).toEqual(second.revisions);
    await mount(restoredSecond);
    expect(container.querySelector('.om-first-score')).toBeNull();
    expect(textarea().value).toBe('Retain the second project accompaniment');
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toContain('Edit score');
    await type('');
    await act(async () => { await workspace.current!.flush(); root.render(null); });
    await mount(await backend.invoke('projects.open', { projectId: second.project.id }), 'Do not resurrect this idea');
    expect(textarea().value).toBe('');
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toContain('Edit score');
    expect(resolveProvider).not.toHaveBeenCalled();
    expect(invoke.mock.calls.every(([method]) => method === 'drafts.save')).toBe(true);
  } finally {
    await act(async () => root.unmount()); container.remove();
    await backend.close(); await rm(directory, { recursive: true, force: true });
    vi.useRealTimers(); vi.unstubAllGlobals();
  }
});
