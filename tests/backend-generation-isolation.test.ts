import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { Backend } from '../apps/desktop/src/backend/index';

let backend: Backend | undefined;
let directory: string | undefined;
afterEach(async () => {
  await backend?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
  backend = undefined;
  directory = undefined;
  vi.doUnmock('ai');
  vi.doUnmock('@langchain/langgraph');
  vi.doUnmock('@langchain/langgraph-checkpoint-sqlite');
  vi.restoreAllMocks();
  vi.resetModules();
});

it.each([
  ['@langchain/langgraph-checkpoint-sqlite', '作曲组件加载失败'],
  ['@langchain/langgraph', '作曲组件加载失败'],
  ['ai', '模型组件加载失败'],
])('keeps the project library and draft usable when %s cannot load', async (dependency, expectedError) => {
  const load = vi.fn(() => { throw new Error('Missing module: ' + dependency); });
  vi.doMock(dependency, load);
  const { createBackend } = await import('../apps/desktop/src/backend/index');
  directory = await mkdtemp(join(tmpdir(), 'openmusic-isolation-'));
  const resolveProvider = vi.fn(async () => { throw new Error('Reached credential lookup'); });
  backend = await createBackend({ dataRoot: join(directory, 'data'), projectsDirectory: join(directory, 'projects'),
    assetRoot: join(directory, 'assets'), emit() {}, resolveProvider });
  const { project } = await backend.invoke('projects.create', { title: 'Local project', template: 'piano' });
  const projectId = project.id;
  const draft = { id: randomUUID(), kind: 'compose' as const, prompt: 'A piano waltz' };
  await backend.invoke('drafts.save', { projectId, draft });
  expect(load).not.toHaveBeenCalled();
  const input = { projectId, profileId: 'fixture', kind: draft.kind, prompt: draft.prompt, draftId: draft.id };
  await expect(backend.invoke('runs.create', input)).rejects.toThrow(expectedError);
  expect(load).toHaveBeenCalled();
  expect(resolveProvider).not.toHaveBeenCalled();
  if (dependency === 'ai') {
    const model = { provider: 'openai' as const, model: 'fixture', apiKey: '', mode: 'json' as const };
    expect(await backend.testProvider({ kind: 'connection', model })).toEqual({
      ok: false, message: '模型组件加载失败，请重新安装 OpenMusic。',
    });
  } else {
    // Score questions use the model SDK without requiring the composition workflow.
    await expect(backend.invoke('runs.create', { ...input, kind: 'ask', baseRevisionId: project.currentRevisionId }))
      .rejects.toThrow('Reached credential lookup');
  }
  expect(await backend.invoke('projects.list', undefined)).toHaveLength(1);
  expect(await backend.invoke('projects.open', { projectId })).toMatchObject({
    project: { currentRevisionId: project.currentRevisionId }, composerDraft: draft, runs: [], messages: [],
  });
});

it('can inspect offline score options without loading the generation engine', async () => {
  const load = vi.fn(() => { throw new Error('Optional generation module loaded'); });
  vi.doMock('@langchain/langgraph', load);
  vi.doMock('@langchain/langgraph-checkpoint-sqlite', load);
  vi.doMock('ai', load);
  const { runOpenMusicCli } = await import('@local-score/music-generation-node/cli');
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runOpenMusicCli(['styles'], { runtime: 'desktop', skillPath: () => '' });
  expect(JSON.parse(output.mock.calls[0][0]).instruments.length).toBeGreaterThan(0);
  expect(load).not.toHaveBeenCalled();
});
