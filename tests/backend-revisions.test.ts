import { afterEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createBackend, type Backend } from '../apps/desktop/src/backend/index';
import * as storage from '../apps/desktop/src/backend/store';
import type { ApiMap, ScoreRevision } from '../apps/desktop/src/shared/contracts';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const release of cleanup.splice(0).reverse()) await release(); });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-revisions-'));
  cleanup.push(() => rm(root, { recursive: true }));
  async function start(): Promise<Backend> {
    const backend = await createBackend({
      dataRoot: join(root, 'data'), projectsDirectory: join(root, 'works'), assetRoot: root,
      emit: () => {}, resolveProvider: async () => { throw new Error('No provider'); },
    });
    cleanup.push(() => backend.close());
    return backend;
  }
  const backend = await start();
  const { project, revisions: [original] } = await backend.invoke('projects.create', { title: 'Example', template: 'piano' });
  const candidate: ScoreRevision = { ...original, id: randomUUID(), parentId: original.id, source: 'ai-edit', status: 'candidate' };
  const directory = join(project.directory, 'revisions');
  const file = join(directory, candidate.id + '.json');
  const store = new storage.ProjectStore(project.directory);
  store.put('revision', candidate.id, candidate);
  cleanup.push(async () => store.close());
  await writeFile(file, JSON.stringify(candidate));
  const params = { projectId: project.id, revisionId: candidate.id };
  const adopt: ApiMap['revisions.adopt']['input'] = { ...params, expectedCurrentRevisionId: original.id };
  return { start, backend, directory, file, store, candidate, original, params, adopt };
}

it('does not discard a legacy candidate if the snapshot directory is unavailable', async () => {
  const { backend, start, directory, params, file, candidate } = await fixture();
  await rename(directory, directory + '-backup');
  await writeFile(directory, 'blocked');
  await expect(backend.invoke('revisions.discard', params)).rejects.toThrow();
  await backend.close();
  await rm(directory);
  await rename(directory + '-backup', directory);
  const reopened = await start();
  expect(await reopened.invoke('revisions.get', params)).toEqual(candidate);
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(candidate);
  await reopened.invoke('revisions.discard', params);
  expect((await reopened.invoke('revisions.get', params)).status).toBe('discarded');
  expect(JSON.parse(await readFile(file, 'utf8'))).not.toHaveProperty('status');
});

it('keeps a failed adoption retryable and only migrates the legacy snapshot on commit', async () => {
  const { backend, start, store, params, file, candidate, adopt, original, directory } = await fixture();
  store.db.exec("CREATE TRIGGER reject_adoption BEFORE UPDATE ON records WHEN NEW.kind='project' BEGIN SELECT RAISE(ABORT,'fixture fault'); END");
  await expect(backend.invoke('revisions.adopt', adopt)).rejects.toThrow('fixture fault');
  await backend.close();
  store.db.exec('DROP TRIGGER reject_adoption');
  const reopened = await start();
  expect(await reopened.invoke('revisions.get', params)).toEqual(candidate);
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(candidate);
  expect(store.project().currentRevisionId).toBe(original.id);
  expect(await readdir(directory)).toHaveLength(2);
  const accepted = await reopened.invoke('revisions.adopt', adopt);
  expect(accepted.status).toBe('accepted');
  const { status: _status, ...content } = candidate;
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(content);
  expect(JSON.parse(await readFile(join(directory, original.id + '.json'), 'utf8'))).not.toHaveProperty('status');
});

it('reconstructs a missing snapshot and allows just one concurrent candidate decision', async () => {
  const { backend, params, file, adopt, candidate } = await fixture();
  await rm(file);
  const decisions = await Promise.allSettled([backend.invoke('revisions.adopt', adopt), backend.invoke('revisions.discard', params)]);
  expect(decisions.filter(decision => decision.status === 'fulfilled')).toHaveLength(1);
  const revision = await backend.invoke('revisions.get', params);
  expect(revision.status).toBe(decisions[0].status === 'fulfilled' ? 'accepted' : 'discarded');
  const { status: _status, ...content } = candidate;
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(content);
});

it('writes the project manifest in commit order when renames overlap', async () => {
  const { backend, store, params: { projectId } } = await fixture();
  const write = storage.atomicFile;
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const writes = vi.spyOn(storage, 'atomicFile').mockImplementationOnce(async (path, contents) => {
    await blocked;
    await write(path, contents);
  });
  try {
    const first = backend.invoke('projects.update', { projectId, title: 'First' });
    const second = backend.invoke('projects.update', { projectId, title: 'Second' });
    await new Promise(resolve => setImmediate(resolve));
    const pending = writes.mock.calls.length;
    release();
    const [, latest] = await Promise.all([first, second]);
    expect(pending).toBe(1);
    expect(store.project().title).toBe('Second');
    expect(JSON.parse(await readFile(join(store.directory, 'project.json'), 'utf8'))).toEqual(latest);
  } finally { release(); writes.mockRestore(); }
});
