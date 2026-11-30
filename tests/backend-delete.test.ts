import { adoptSnapshotFixture } from './revision-fixture';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { createBackend, templateScore, type Backend, type BackendOptions } from '../apps/desktop/src/backend/index';
import * as storeModule from '../apps/desktop/src/backend/store';
import type { AppEvent, ResolvedProvider, Run } from '../apps/desktop/src/shared/contracts';
import type { CompositionModel, GenerationCall } from '@local-score/music-generation/model';
import { exportScore } from '@local-score/score-tools/exporter';
import { exporter, Settings } from '@coderline/alphatab/core';
import { projectSong } from '@local-score/engine/independent/projection';

const roots: string[] = [], backends: Backend[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const backend of backends.splice(0)) await backend.close();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function setup(extra: Partial<BackendOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-delete-')); roots.push(root);
  const trashDirectory = join(root, 'test-trash'); await mkdir(trashDirectory);
  const events: AppEvent[] = [];
  const trash = vi.fn(async (directory: string) => { await rename(directory, join(trashDirectory, basename(directory))); });
  const options: BackendOptions = { dataRoot: join(root, 'data'), projectsDirectory: join(root, 'projects'), assetRoot: join(root, 'assets'),
    emit: event => events.push(event), resolveProvider: async () => { throw new Error('No model calls'); }, trashProject: trash, ...extra };
  const backend = await createBackend(options); backends.push(backend);
  const create = () => backend.invoke('projects.create', { title: 'Recoverable study', template: 'piano' });
  return { backend, root, options, trash, trashDirectory, events, create };
}

describe('recoverable project deletion', () => {
  it('trashes only the owned package, retains original imports and makes successful retries idempotent', async () => {
    const { backend, root, options, trash, trashDirectory, events } = await setup();
    const original = join(root, '下载的谱.json');
    const bytes = new TextEncoder().encode(JSON.stringify({ ...templateScore('piano', 'Placeholder'), title: '' }));
    await writeFile(original, bytes);
    const imported = await backend.importFile({ name: basename(original), bytes: new Uint8Array(await readFile(original)) });
    expect(imported.project.title).toBe('下载的谱');
    await backend.invoke('exports.create', { projectId: imported.project.id, revisionId: imported.revisions[0].id, format: 'json' });
    await backend.invoke('projects.delete', { projectId: imported.project.id });
    expect(trash).toHaveBeenCalledExactlyOnceWith(imported.project.directory);
    await expect(stat(imported.project.directory)).rejects.toMatchObject({ code: 'ENOENT' });
    const recovered = join(trashDirectory, basename(imported.project.directory));
    expect(JSON.parse(await readFile(join(recovered, 'project.json'), 'utf8')).id).toBe(imported.project.id);
    expect((await stat(join(recovered, 'project.sqlite'))).isFile()).toBe(true);
    expect((await stat(join(recovered, 'imports'))).isDirectory()).toBe(true);
    expect((await stat(join(recovered, 'artifacts'))).isDirectory()).toBe(true);
    expect(new Uint8Array(await readFile(original))).toEqual(bytes);
    expect(await backend.invoke('projects.list', undefined)).toEqual([]);
    expect(events.filter(event => event.type === 'project' && (event.payload as { deleted?: boolean }).deleted)).toEqual([
      expect.objectContaining({ projectId: imported.project.id, payload: { deleted: true } }),
    ]);
    await backend.invoke('projects.delete', { projectId: imported.project.id });
    expect(trash).toHaveBeenCalledOnce();
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    expect(await reopened.invoke('projects.list', undefined)).toEqual([]);
    expect(await reopened.invoke('projects.welcome', {})).toBeNull();
  });

  it('keeps the index after a trash failure, reopens the database and allows a later retry', async () => {
    const { backend, trash, create } = await setup();
    const project = await create();
    trash.mockRejectedValueOnce(new Error('Trash is unavailable'));
    await expect(backend.invoke('projects.delete', { projectId: project.project.id })).rejects.toThrow('Trash is unavailable');
    expect((await backend.invoke('projects.open', { projectId: project.project.id })).revisions).toEqual(project.revisions);
    expect((await backend.invoke('projects.list', undefined)).map(item => item.id)).toEqual([project.project.id]);
    await backend.invoke('projects.delete', { projectId: project.project.id });
    expect(trash).toHaveBeenCalledTimes(2);
  });

  it('does not remove the index when an adapter resolves without actually moving the package', async () => {
    const { backend, trash, create } = await setup();
    const project = await create(); trash.mockResolvedValueOnce(undefined);
    await expect(backend.invoke('projects.delete', { projectId: project.project.id })).rejects.toThrow('尚未移入');
    expect((await backend.invoke('projects.open', { projectId: project.project.id })).project.id).toBe(project.project.id);
  });

  it('does not fall back to permanent deletion without a system-trash adapter', async () => {
    const { backend, create } = await setup({ trashProject: undefined });
    const project = await create();
    await expect(backend.invoke('projects.delete', { projectId: project.project.id })).rejects.toThrow('不支持系统废纸篓');
    expect((await stat(project.project.directory)).isDirectory()).toBe(true);
  });

  it('rejects forged renderer paths, malformed IDs and mismatched manifest or database identities', async () => {
    const { backend, trash, create } = await setup();
    const project = await create(), projectId = project.project.id;
    await expect(backend.invoke('projects.delete', { projectId, directory: '/arbitrary/downloads' })).rejects.toThrow();
    await expect(backend.invoke('projects.delete', { projectId: '../outside' })).rejects.toThrow();
    await backend.invoke('projects.delete', { projectId: randomUUID() });
    expect(trash).not.toHaveBeenCalled();
    const manifestPath = join(project.project.directory, 'project.json');
    const manifest = await readFile(manifestPath);
    await writeFile(manifestPath, JSON.stringify({ ...project.project, id: randomUUID() }));
    await expect(backend.invoke('projects.delete', { projectId })).rejects.toThrow('身份不匹配');
    await writeFile(manifestPath, manifest);
    const db = new Database(join(project.project.directory, 'project.sqlite'));
    try { db.prepare("UPDATE records SET value=? WHERE kind='project' AND id='current'").run(JSON.stringify({ ...project.project, id: randomUUID() })); }
    finally { db.close(); }
    await expect(backend.invoke('projects.delete', { projectId })).rejects.toThrow('数据库身份不匹配');
    expect(trash).not.toHaveBeenCalled();
    expect((await stat(project.project.directory)).isDirectory()).toBe(true);
  });

  it('refuses a project directory replaced by a symbolic link or junction', async () => {
    const { backend, root, options, trash, create } = await setup();
    const project = await create();
    // Close handles first so the fixture itself is portable to Windows.
    await backend.close();
    const preserved = join(root, 'preserved.openmusic');
    await rename(project.project.directory, preserved);
    await symlink(preserved, project.project.directory, 'junction');
    const reopened = await createBackend(options);
    backends.push(reopened);
    await expect(reopened.invoke('projects.delete', { projectId: project.project.id })).rejects.toThrow('符号链接');
    expect(trash).not.toHaveBeenCalled();
    expect((await stat(join(preserved, 'project.sqlite'))).isFile()).toBe(true);
    await reopened.close(); await unlink(project.project.directory);
  });

  it.each(['save', 'import', 'export'] as const)('refuses deletion while a real %s write is unfinished', async kind => {
    const { backend, trash, create } = await setup();
    const project = await create();
    const entered = deferred(), release = deferred();
    const write = storeModule.atomicFile;
    vi.spyOn(storeModule, 'atomicFile').mockImplementationOnce(async (path, contents) => { entered.resolve(); await release.promise; await write(path, contents); });
    const operation = kind === 'save'
      ? adoptSnapshotFixture(backend, { projectId: project.project.id, baseRevisionId: project.project.currentRevisionId, snapshot: { ...project.revisions[0], editorRevision: 1, song: { ...project.revisions[0].song, title: 'Saved before deletion' } } })
      : kind === 'import'
        ? backend.importFile({ projectId: project.project.id, name: 'part.json', bytes: exportScore(templateScore('piano', 'Imported'), { format: 'json' }).bytes })
        : backend.invoke('exports.create', { projectId: project.project.id, revisionId: project.revisions[0].id, format: 'json' });
    try {
      await entered.promise;
      await expect(backend.invoke('projects.delete', { projectId: project.project.id })).rejects.toThrow('完成后再删除');
      expect(trash).not.toHaveBeenCalled();
    } finally { release.resolve(); await operation; }
    await backend.invoke('projects.delete', { projectId: project.project.id });
    expect(trash).toHaveBeenCalledOnce();
  });

  it('blocks business calls until trash completes and closes only after an in-flight deletion settles', async () => {
    const { backend, create, trash } = await setup();
    const project = await create();
    const entered = deferred(), release = deferred();
    const move = trash.getMockImplementation()!;
    trash.mockImplementationOnce(async directory => { entered.resolve(); await release.promise; await move(directory); });
    const deleting = backend.invoke('projects.delete', { projectId: project.project.id });
    await entered.promise;
    await expect(backend.invoke('projects.open', { projectId: project.project.id })).rejects.toThrow('正在删除');
    await expect(backend.importFile({ name: 'part.json', bytes: exportScore(templateScore('piano', 'Other'), { format: 'json' }).bytes })).rejects.toThrow('正在删除');
    let closed = false;
    const closing = backend.close().then(() => { closed = true; });
    await Promise.resolve(); expect(closed).toBe(false);
    release.resolve(); await deleting; await closing;
  });

  it('does not recreate a deleted welcome score automatically and discovers a package restored from trash', async () => {
    const { backend, options, trashDirectory } = await setup();
    const welcome = (await backend.invoke('projects.welcome', {}))!;
    await backend.invoke('projects.delete', { projectId: welcome.project.id });
    expect(await backend.invoke('projects.welcome', {})).toBeNull();
    await backend.close();
    await rename(join(trashDirectory, basename(welcome.project.directory)), welcome.project.directory);
    const restored = await createBackend(options); backends.push(restored);
    expect((await restored.invoke('projects.list', undefined)).map(project => project.id)).toEqual([welcome.project.id]);
    expect((await restored.invoke('projects.open', { projectId: welcome.project.id })).revisions[0].hash).toBe(welcome.revisions[0].hash);
    expect(await restored.invoke('projects.welcome', {})).toBeNull();
  });

  it('reports an index failure after trash truthfully and supports restoring the package before retry', async () => {
    const { backend, options, trashDirectory, events, create } = await setup();
    const project = await create();
    const db = new Database(join(options.dataRoot, 'catalog.sqlite'));
    db.exec("CREATE TRIGGER fail_delete BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT, 'Fixture index failure'); END");
    try {
      await expect(backend.invoke('projects.delete', { projectId: project.project.id })).rejects.toThrow('已移入系统废纸篓，但索引清理失败');
      expect(db.prepare('SELECT id FROM projects WHERE id=?').get(project.project.id)).toBeDefined();
      expect(events.some(event => (event.payload as { deleted?: boolean })?.deleted)).toBe(false);
      await rename(join(trashDirectory, basename(project.project.directory)), project.project.directory);
      db.exec('DROP TRIGGER fail_delete');
      await backend.invoke('projects.delete', { projectId: project.project.id });
    } finally { db.close(); }
  });

  it('uses actual active generation tasks even when a persisted run status says cancelled', async () => {
    const modelEntered = deferred(), modelDone = deferred<never>();
    const resolved: ResolvedProvider = {
      profile: { id: 'fixture', name: 'Fixture', provider: 'openai-compatible', model: 'fixture', outputMode: 'json', hasKey: true, keyStorage: 'session' },
      models: Object.fromEntries(['planner', 'composer', 'reviewer'].map(role => [role, { provider: 'openai-compatible', model: 'fixture', baseURL: 'http://127.0.0.1:1/v1', apiKey: 'fixture-only', mode: 'json' }])) as ResolvedProvider['models'],
    };
    const { backend, trash, create } = await setup({ resolveProvider: async () => resolved,
      createModel: (): CompositionModel => ({ generate<T>(_call: GenerationCall<T>): Promise<T> { modelEntered.resolve(); return modelDone.promise; } }),
    });
    const project = await create();
    const run = await backend.invoke('runs.create', { projectId: project.project.id, profileId: 'fixture', kind: 'edit', prompt: 'A controlled test', baseRevisionId: project.project.currentRevisionId });
    try {
      await modelEntered.promise;
      const store = new storeModule.ProjectStore(project.project.directory);
      try { store.put('run', run.id, { ...store.require<Run>('run', run.id), status: 'cancelled' }); } finally { store.close(); }
      await expect(backend.invoke('projects.delete', { projectId: project.project.id })).rejects.toThrow('完成后再删除');
      expect(trash).not.toHaveBeenCalled();
    } finally { modelDone.reject(new Error('Fixture complete')); await backend.waitForRun(run.id); }
    await backend.invoke('projects.delete', { projectId: project.project.id });
    expect(trash).toHaveBeenCalledOnce();
  });

  it('does not start generation when shutdown overtakes an in-flight provider lookup', async () => {
    const entered = deferred(), provider = deferred<ResolvedProvider>();
    const createModel = vi.fn(() => { throw new Error('A model must not start while closing'); });
    const { backend, create } = await setup({ resolveProvider: () => { entered.resolve(); return provider.promise; }, createModel });
    const project = await create();
    const creating = backend.invoke('runs.create', { projectId: project.project.id, profileId: 'fixture', kind: 'edit', prompt: 'Wait for provider', baseRevisionId: project.project.currentRevisionId });
    await entered.promise;
    const rejected = expect(creating).rejects.toThrow('应用正在关闭');
    const closing = backend.close();
    const model = { provider: 'openai-compatible' as const, model: 'fixture', mode: 'json' as const };
    provider.resolve({
      profile: { id: 'fixture', name: 'Fixture', provider: 'openai-compatible', model: 'fixture', outputMode: 'json', hasKey: false, keyStorage: 'none' },
      models: { planner: model, composer: model, reviewer: model },
    });
    await rejected; await closing;
    expect(createModel).not.toHaveBeenCalled();
  });

  it('uses the filename only for missing imported titles and preserves a real Imported score title', async () => {
    const { backend } = await setup();
    for (const title of ['', '  ', 'Imported score', 'Actual embedded title']) {
      const song = { ...templateScore('piano', 'Placeholder'), title };
      const bytes = new exporter.Gp7Exporter().export(projectSong(song).score, new Settings());
      const imported = await backend.importFile({ name: '中文曲谱.GP', bytes });
      expect(imported.project.title).toBe(title.trim() ? title : '中文曲谱');
      const json = await backend.importFile({ name: '中文曲谱.JSON', bytes: new TextEncoder().encode(JSON.stringify(song)) });
      expect(json.project.title).toBe(title.trim() ? title : '中文曲谱');
    }
  });
});
