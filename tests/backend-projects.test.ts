import { adoptSnapshotFixture } from './revision-fixture';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { compilePerformance } from '../packages/engine/src/independent/performance.ts';
import { localizeDiagnostic, localizeRevision, translatorFor } from '../apps/desktop/src/shared/localization.ts';
import { createBackend, type Backend } from '../apps/desktop/src/backend/index.ts';
import { Catalog, ProjectStore } from '../apps/desktop/src/backend/store.ts';
import { GenerationManager } from '../apps/desktop/src/backend/generation.ts';
import type { AppEvent, ScoreRevision } from '../apps/desktop/src/shared/contracts.ts';

const directories: string[] = [];
const backends: Backend[] = [];
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-backend-')); directories.push(root);
  const events: AppEvent[] = [];
  const options = { dataRoot: join(root, 'data'), projectsDirectory: join(root, 'projects'), assetRoot: join(root, 'assets'), emit: (event: AppEvent) => events.push(event), resolveProvider: async () => { throw new Error('No model configured'); } };
  const backend = await createBackend(options); backends.push(backend);
  return { backend, root, events, options };
}
afterEach(async () => { for (const backend of backends.splice(0)) await backend.close(); for (const root of directories.splice(0)) await rm(root, { recursive: true, force: true }); });

describe('local project persistence and revision isolation', () => {
  it.each(['piano', 'guitar', 'band'] as const)('creates a %s score with four 4/4 bars at quarter = 100', async template => {
    const { backend } = await setup();
    const { revisions } = await backend.invoke('projects.create', { title: 'Four bars', template });
    const { song } = revisions[0];
    for (const part of song.parts) expect(part.automations?.tempo?.[0]).toMatchObject({ bpm: 100, type: 4 });
    const plan = compilePerformance(song);
    expect(plan.tempos[0].bpm).toBe(100);
    expect(plan.duration).toBeCloseTo(9600);
  });

  it('forks the current saved score and brief, leaving drafts, history and the demo marker behind', async () => {
    const { backend, options } = await setup();
    const demo = (await backend.invoke('projects.welcome', { explicit: true }))!;
    const projectId = demo.project.id;
    await backend.invoke('projects.update', { projectId, constraints: 'Keep the bass line' });
    await backend.invoke('drafts.save', { projectId, draft: { id: randomUUID(), prompt: 'Unsent', kind: 'edit' } });
    const copied = await backend.invoke('projects.duplicate', { projectId, title: '  My arrangement  ' });
    expect(copied).toMatchObject({ title: 'My arrangement', template: demo.project.template, constraints: 'Keep the bass line', origin: 'copy' });
    expect(copied.builtinDemo).toBeUndefined();
    expect(copied.id).not.toBe(projectId);
    expect(copied.directory).not.toBe(demo.project.directory);
    expect(copied.currentRevisionId).not.toBe(demo.project.currentRevisionId);
    await backend.invoke('projects.update', { projectId: copied.id, title: 'Renamed' });
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const fresh = await reopened.invoke('projects.open', { projectId: copied.id });
    expect(fresh.project.title).toBe('Renamed');
    expect(fresh.revisions).toHaveLength(1);
    expect(fresh.revisions[0]).toMatchObject({ projectId: copied.id, status: 'accepted', hash: demo.revisions[0].hash });
    expect(fresh.revisions[0].parentId).toBeUndefined();
    expect(fresh.composerDraft).toBeUndefined();
    expect(fresh.messages).toEqual([]);
    const original = await reopened.invoke('projects.open', { projectId });
    expect(original.project.title).toBe(demo.project.title);
    expect(original.composerDraft?.prompt).toBe('Unsent');
    await expect(reopened.invoke('projects.duplicate', { projectId, title: ' ' })).rejects.toThrow();
    expect(await reopened.invoke('projects.list', undefined)).toHaveLength(2);
  });

  it('rejects malformed files before writing a project or altering existing revisions', async () => {
    const { backend } = await setup();
    const { project } = await backend.invoke('projects.create', { title: 'Existing', template: 'guitar' });
    for (const [name, value, zh, en] of [
      ['bad.JSON', '{"title":"private"', 'JSON 文件不完整', 'incomplete or malformed'],
      ['wrong.json', 'null', '没有有效的曲谱', 'No valid score'],
      ['broken.json', '{"parts":[null]}', '没有有效的曲谱', 'No valid score'],
      ['broken.gp', 'bad', '无法读取 Guitar Pro', 'Could not read the Guitar Pro'],
      ['bad.abc', 'bad', 'YuE2 ABC 第', 'YuE2 ABC line'],
    ]) {
      const file = { name, bytes: new TextEncoder().encode(value) };
      await expect(backend.importFile(file)).rejects.toThrow();
      const message = await backend.importFile({ ...file, projectId: project.id }).then(() => '', (e: Error) => e.message);
      expect(localizeDiagnostic(message, translatorFor('zh-CN'))).toContain(zh);
      expect(localizeDiagnostic(message, translatorFor('en'))).toContain(en);
      expect(message).not.toContain('private');
    }
    expect(await backend.invoke('projects.list', undefined)).toEqual([project]);
    expect((await backend.invoke('projects.open', { projectId: project.id })).revisions).toHaveLength(1);
  });

  it('presents restore timestamps in the UI locale while retaining older summary text', () => {
    const timestamp = '2026-12-12T15:02:14.381Z';
    for (const lang of ['zh-CN', 'en'] as const) {
      const t = translatorFor(lang);
      expect(localizeRevision('恢复版本 ' + timestamp, t)).toContain(new Date(timestamp).toLocaleString(lang));
      expect(localizeRevision('恢复版本 take 2', t)).toContain('take 2');
    }
  });

  it('rejects a relative data or project directory before creating any catalog files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openmusic-path-boundary-')); directories.push(root);
    const dataRoot = join(root, 'data'), projectsDirectory = join(root, 'projects');
    const options = { dataRoot, projectsDirectory, assetRoot: join(root, 'assets'), emit: () => {}, resolveProvider: async () => { throw new Error('No model configured'); } };
    for (const invalid of [
      { dataRoot: relative(root, dataRoot) },
      { projectsDirectory: relative(root, projectsDirectory) },
      { projectsDirectory: ' ' },
      { projectsDirectory: `${projectsDirectory}\0` },
    ]) {
      await expect(createBackend({ ...options, ...invalid })).rejects.toThrow('绝对路径');
      expect(await readdir(root)).toEqual([]);
    }
  });

  it('keeps the current directory usable after rejecting an invalid replacement', async () => {
    const { backend, options, root } = await setup();
    const before = await readdir(root);
    const invalid = relative(root, join(root, 'should-not-exist'));
    await expect(backend.setProjectsDirectory(invalid)).rejects.toThrow('绝对路径');
    expect(await readdir(root)).toEqual(before);
    expect(backend.storageError()).toBeUndefined();
    const created = await backend.invoke('projects.create', { title: 'Still in the chosen directory', template: 'band' });
    expect(dirname(created.project.directory)).toBe(options.projectsDirectory);
  });

  it('restores an unavailable directory snapshot without probing its offline location', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openmusic-directory-rollback-')); directories.push(root);
    const offline = join(root, 'offline-volume');
    await writeFile(offline, 'A file blocks access to the previous projects directory');
    const previousDirectory = join(offline, 'projects');
    const catalog = await Catalog.create(join(root, 'data'), previousDirectory, () => {});
    try {
      const error = catalog.storageError();
      expect(error).toContain('存储目录不可用');
      const snapshot = await catalog.setDirectory(join(root, 'new-projects'));
      expect(snapshot).toEqual({ directory: previousDirectory, error });
      expect(catalog.storageError()).toBeUndefined();
      expect(() => catalog.restoreDirectory(snapshot)).not.toThrow();
      expect(catalog.projectsDirectory).toBe(previousDirectory);
      expect(catalog.storageError()).toBe(error);
      expect(await readFile(offline, 'utf8')).toBe('A file blocks access to the previous projects directory');
      await expect(catalog.create({ title: 'Still unavailable', template: 'band', constraints: '' })).rejects.toThrow('存储目录不可用');
      expect(() => catalog.restoreDirectory({ directory: 'relative', error: 'Do not apply' })).toThrow('绝对路径');
      expect(catalog.projectsDirectory).toBe(previousDirectory);
      expect(catalog.storageError()).toBe(error);
    } finally { catalog.close(); }
  });

  it('restores the old directory if discovered project recovery fails during a switch', async () => {
    const { backend, options, root } = await setup();
    const recover = vi.spyOn(GenerationManager.prototype, 'recover').mockImplementationOnce(() => { throw new Error('Recovery write failed'); });
    try {
      await expect(backend.setProjectsDirectory(join(root, 'replacement'))).rejects.toThrow('Recovery write failed');
      expect(backend.storageError()).toBeUndefined();
      const created = await backend.invoke('projects.create', { title: 'Original location', template: 'piano' });
      expect(dirname(created.project.directory)).toBe(options.projectsDirectory);
    } finally { recover.mockRestore(); }
  });

  it('creates playable score structure, preserves manual history, restores without overwriting and reopens SQLite state', async () => {
    const { backend, options } = await setup();
    const created = await backend.invoke('projects.create', { title: 'Piano study', template: 'piano' });
    expect(created.revisions[0].song.parts).toHaveLength(1);
    expect(created.revisions[0].song.parts[0].measures).toHaveLength(4);
    const original = created.revisions[0];
    const song = structuredClone(original.song); song.title = 'Edited';
    const edited = await adoptSnapshotFixture(backend, { projectId: created.project.id, baseRevisionId: original.id, snapshot: { ...original, song, editorRevision: 1 } });
    await expect(adoptSnapshotFixture(backend, { projectId: created.project.id, baseRevisionId: original.id, snapshot: original })).rejects.toThrow('版本已变化');
    const restored = await backend.invoke('revisions.restore', { projectId: created.project.id, revisionId: original.id, expectedCurrentRevisionId: edited.id });
    expect(restored.id).not.toBe(original.id);
    expect(restored.song.title).toBe('Piano study');
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const detail = await reopened.invoke('projects.open', { projectId: created.project.id });
    expect(detail.revisions).toHaveLength(3);
    expect(detail.project.currentRevisionId).toBe(restored.id);
  });

  it('rejects one of two concurrent saves against the same version', async () => {
    const { backend } = await setup();
    const { project, revisions } = await backend.invoke('projects.create', { title: 'Concurrent', template: 'guitar' });
    const inputs = [1, 2].map(editorRevision => ({ projectId: project.id, baseRevisionId: revisions[0].id, snapshot: { ...revisions[0], editorRevision, song: { ...revisions[0].song, title: `Version ${editorRevision}` } } }));
    const result = await Promise.allSettled(inputs.map(input => adoptSnapshotFixture(backend, input)));
    expect(result.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(result.filter(item => item.status === 'rejected')).toHaveLength(1);
  });

  it('requires explicit stale-candidate confirmation while still checking the exact current revision', async () => {
    const { backend } = await setup();
    const created = await backend.invoke('projects.create', { title: 'Branch comparison', template: 'piano' });
    const original = created.revisions[0];
    const manual = await adoptSnapshotFixture(backend, { projectId: created.project.id, baseRevisionId: original.id, snapshot: { ...original, editorRevision: 1, song: { ...original.song, title: 'Later manual work' } } });
    const candidate: ScoreRevision = { ...original, id: randomUUID(), parentId: original.id, status: 'candidate', source: 'generation', summary: 'Earlier alternative', song: { ...original.song, title: 'Alternative composition' } };
    const database = new Database(join(created.project.directory, 'project.sqlite'));
    try { database.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)').run('revision', candidate.id, JSON.stringify(candidate)); } finally { database.close(); }
    const input = { projectId: created.project.id, revisionId: candidate.id, expectedCurrentRevisionId: manual.id };
    await expect(backend.invoke('revisions.adopt', input)).rejects.toThrow('旧版本');
    await expect(backend.invoke('revisions.adopt', { ...input, allowStaleBase: true, expectedCurrentRevisionId: original.id })).rejects.toThrow('版本已变化');
    const adopted = await backend.invoke('revisions.adopt', { ...input, allowStaleBase: true });
    expect(adopted.id).toBe(candidate.id); expect(adopted.status).toBe('accepted');
    const reopened = await backend.invoke('projects.open', { projectId: created.project.id });
    expect(reopened.project.currentRevisionId).toBe(candidate.id);
    expect(reopened.revisions.find(revision => revision.id === manual.id)?.song.title).toBe('Later manual work');
    await expect(backend.invoke('revisions.adopt', { ...input, expectedCurrentRevisionId: candidate.id, allowStaleBase: true })).rejects.toThrow('只能采用候选');
  });

  it('imports a snapshot into an independent project and exports the chosen revision with integrity checks', async () => {
    const { backend } = await setup();
    const original = await backend.invoke('projects.create', { title: 'Band', template: 'band' });
    const bytes = new TextEncoder().encode(JSON.stringify(original.revisions[0].song));
    const imported = await backend.importFile({ name: 'band.json', bytes });
    expect(imported.project.id).not.toBe(original.project.id);
    expect(imported.project).toMatchObject({ origin: 'json', template: 'band' });
    expect(imported.revisions[0].source).toBe('import');
    expect(imported.revisions[0].song.parts).toHaveLength(4);
    const artifact = await backend.invoke('exports.create', { projectId: imported.project.id, revisionId: imported.revisions[0].id, format: 'json' });
    const path = await backend.artifactPath(imported.project.id, artifact.id);
    expect(await backend.artifactInfo(imported.project.id, artifact.id)).toEqual({ path, name: 'Band.json', format: 'json' });
    expect(JSON.parse(await readFile(path, 'utf8')).parts).toHaveLength(4);
    await expect(backend.artifactPath(original.project.id, artifact.id)).rejects.toThrow('不存在');
    await expect(backend.artifactInfo(original.project.id, artifact.id)).rejects.toThrow('不存在');
    await writeFile(path, 'tampered');
    await expect(backend.artifactPath(imported.project.id, artifact.id)).rejects.toThrow('完整性');
    await expect(backend.artifactInfo(imported.project.id, artifact.id)).rejects.toThrow('完整性');
  });

  it('replays durable event sequence after reconnect and keeps projects from former save directories', async () => {
    const { backend, options, root } = await setup();
    const first = await backend.invoke('projects.create', { title: 'One', template: 'piano' });
    const initial = await backend.invoke('runs.events', { after: 0 });
    expect(initial.length).toBeGreaterThan(0);
    const cursor = initial.at(-1)!.seq;
    await backend.setProjectsDirectory(join(root, 'other-projects'));
    const second = await backend.invoke('projects.create', { title: 'Two', template: 'guitar' });
    expect(second.project.directory).toContain('other-projects');
    expect(await backend.invoke('projects.list', undefined)).toHaveLength(2);
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const events = await reopened.invoke('runs.events', { after: cursor });
    expect(events.every(event => event.seq > cursor)).toBe(true);
    expect(events.some(event => event.projectId === second.project.id)).toBe(true);
    expect((await reopened.invoke('projects.open', { projectId: first.project.id })).project.title).toBe('One');
  });

  it('rejects traversal, invalid score metadata and unsupported imports before replacing a project', async () => {
    const { backend } = await setup();
    await expect(backend.invoke('projects.open', { projectId: '../../private' })).rejects.toThrow();
    await expect(backend.importFile({ name: 'bad.json', bytes: new TextEncoder().encode('{"parts":[]}') })).rejects.toThrow();
    await expect(backend.importFile({ name: 'track.mp3', bytes: new Uint8Array(4) })).rejects.toThrow('支持');
    expect(await backend.invoke('projects.list', undefined)).toHaveLength(0);
  });

  it('imports exported Guitar Pro bytes through the gp7 extension accepted by the native picker', async () => {
    const { backend } = await setup();
    const original = await backend.invoke('projects.create', { title: 'Guitar sketch', template: 'guitar' });
    const artifact = await backend.invoke('exports.create', { projectId: original.project.id, revisionId: original.revisions[0].id, format: 'gp' });
    const bytes = new Uint8Array(await readFile(await backend.artifactPath(original.project.id, artifact.id)));
    const imported = await backend.importFile({ name: 'Guitar sketch.GP7', bytes });
    expect(imported.project).toMatchObject({ origin: 'gp', template: 'guitar' });
    expect(imported.revisions[0].song.title).toBe('Guitar sketch');
    expect(imported.revisions[0].song.parts).toHaveLength(1);
    expect(imported.project.id).not.toBe(original.project.id);
  });

  it('saves valid half-row percussion selections while rejecting quarter-row addresses', async () => {
    const { backend } = await setup();
    const { project, revisions } = await backend.invoke('projects.create', { title: 'Drums', template: 'band' });
    const snapshot = { ...revisions[0], selection: { partId: 2, measure: 0, voice: 0, beat: 0, string: 0.5 } };
    const saved = await adoptSnapshotFixture(backend, { projectId: project.id, baseRevisionId: revisions[0].id, snapshot });
    expect(saved.selection?.string).toBe(0.5);
    await expect(adoptSnapshotFixture(backend, { projectId: project.id, baseRevisionId: saved.id, snapshot: { ...snapshot, selection: { ...snapshot.selection, string: 0.25 } } })).rejects.toThrow('半格');
  });

  it('preserves the selected note index in a pitched chord through save and reopen', async () => {
    const { backend, options } = await setup();
    const created = await backend.invoke('projects.create', { title: 'Piano chord', template: 'piano' });
    const original = created.revisions[0]; const song = structuredClone(original.song);
    song.parts[0].measures[0].voices[0].beats[0] = { type: 1, duration: [1, 1], notes: [{ fret: 60, string: 0 }, { fret: 64, string: 0 }] };
    const saved = await adoptSnapshotFixture(backend, { projectId: created.project.id, baseRevisionId: original.id, snapshot: { ...original, song, identity: undefined, selection: { partId: 0, measure: 0, voice: 0, beat: 0, string: 0, note: 1 } } });
    expect(saved.selection?.note).toBe(1);
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    expect((await reopened.invoke('revisions.get', { projectId: created.project.id, revisionId: saved.id })).selection?.note).toBe(1);
  });

  it('keeps other projects usable when one registered project directory is missing', async () => {
    const { backend, options } = await setup();
    const removed = await backend.invoke('projects.create', { title: 'Moved away', template: 'piano' });
    const remaining = await backend.invoke('projects.create', { title: 'Keep working', template: 'piano' });
    await backend.close();
    await rm(removed.project.directory, { recursive: true });
    const reopened = await createBackend(options); backends.push(reopened);
    expect((await reopened.invoke('projects.list', undefined)).map(project => project.id)).toEqual([remaining.project.id]);
    expect((await reopened.invoke('runs.events', { after: 0 })).some(event => event.type === 'backend' && event.projectId === removed.project.id)).toBe(true);
    await expect(reopened.invoke('projects.open', { projectId: removed.project.id })).rejects.toThrow();
    await expect(readFile(join(removed.project.directory, 'project.sqlite'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('persists conversation identity and export warnings, and migrates legacy messages on reopen', async () => {
    const { backend, options } = await setup();
    const first = await backend.invoke('projects.create', { title: 'Conversation', template: 'piano' });
    const second = await backend.invoke('projects.create', { title: 'Other conversation', template: 'piano' });
    expect(first.conversations).toHaveLength(1);
    expect(await backend.invoke('conversations.list', { projectId: first.project.id })).toEqual(first.conversations);
    await expect(backend.invoke('conversations.messages', { projectId: first.project.id, conversationId: second.conversations![0].id })).rejects.toThrow('不存在');
    const artifact = await backend.invoke('exports.create', { projectId: first.project.id, revisionId: first.revisions[0].id, format: 'mid' });
    expect(artifact.warnings?.length).toBeGreaterThan(0);
    await backend.close();
    const db = new Database(join(first.project.directory, 'project.sqlite'));
    db.prepare('DELETE FROM records WHERE kind=?').run('conversation');
    const message = { id: randomUUID(), projectId: first.project.id, role: 'user', text: 'Legacy idea', createdAt: new Date().toISOString() };
    db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)').run('message', message.id, JSON.stringify(message)); db.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const detail = await reopened.invoke('projects.open', { projectId: first.project.id });
    expect(detail.conversations).toHaveLength(1);
    expect(detail.messages[0].conversationId).toBe(detail.conversations![0].id);
    expect(detail.artifacts[0].warnings).toEqual(artifact.warnings);
    await reopened.close();
    const twice = await createBackend(options); backends.push(twice);
    expect((await twice.invoke('conversations.list', { projectId: first.project.id }))[0].id).toBe(detail.conversations![0].id);
  });

  it('returns committed revisions when the rebuildable project manifest cannot be written', async () => {
    const { backend, options } = await setup();
    const created = await backend.invoke('projects.create', { title: 'Manifest recovery', template: 'piano' });
    const manifest = join(created.project.directory, 'project.json');
    await rm(manifest); await mkdir(manifest);
    const saved = await adoptSnapshotFixture(backend, { projectId: created.project.id, baseRevisionId: created.revisions[0].id, snapshot: { ...created.revisions[0], editorRevision: 1, song: { ...created.revisions[0].song, title: 'Committed despite manifest failure' } } });
    expect(saved.source).toBe('ai-edit');
    expect((await backend.invoke('projects.update', { projectId: created.project.id, title: 'Updated metadata' })).title).toBe('Updated metadata');
    expect((await backend.invoke('runs.events', { after: 0 })).some(event => event.type === 'backend' && (event.payload as { status?: string }).status === 'project-manifest-warning')).toBe(true);
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const detail = await reopened.invoke('projects.open', { projectId: created.project.id });
    expect(detail.project.currentRevisionId).toBe(saved.id);
    expect(detail.project.title).toBe('Updated metadata');
    expect(detail.revisions[0].song.title).toBe('Committed despite manifest failure');
    await rm(manifest, { recursive: true });
    await reopened.invoke('projects.update', { projectId: created.project.id, constraints: 'Recovered' });
    expect(JSON.parse(await readFile(manifest, 'utf8')).currentRevisionId).toBe(saved.id);
  });

  it('does not adopt a candidate when its authoritative revision file cannot be written', async () => {
    const { backend } = await setup();
    const created = await backend.invoke('projects.create', { title: 'Revision write failure', template: 'piano' });
    const revisions = join(created.project.directory, 'revisions');
    await rename(revisions, `${revisions}-backup`); await writeFile(revisions, 'not a directory');
    await expect(adoptSnapshotFixture(backend, { projectId: created.project.id, baseRevisionId: created.revisions[0].id, snapshot: created.revisions[0] })).rejects.toThrow();
    const detail = await backend.invoke('projects.open', { projectId: created.project.id });
    expect(detail.project.currentRevisionId).toBe(created.revisions[0].id);
    expect(detail.revisions.filter(revision => revision.status === 'accepted')).toHaveLength(1);
    expect(detail.revisions.filter(revision => revision.status === 'candidate')).toHaveLength(1);
  });

  it('returns committed saves when the separate event journal fails and replays the outbox once after restart', async () => {
    const { backend, options, events } = await setup();
    const created = await backend.invoke('projects.create', { title: 'Event journal recovery', template: 'piano' });
    const catalog = new Database(join(options.dataRoot, 'catalog.sqlite'));
    try {
      catalog.exec("CREATE TRIGGER fail_events BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'fixture journal failure'); END");
      const original = created.revisions[0];
      const saved = await adoptSnapshotFixture(backend, { projectId: created.project.id, baseRevisionId: original.id, snapshot: { ...original, editorRevision: 1, song: { ...original.song, title: 'Committed content' } } });
      expect((await backend.invoke('projects.open', { projectId: created.project.id })).project.currentRevisionId).toBe(saved.id);
      expect(events.some(event => event.type === 'backend' && (event.payload as { status?: string }).status === 'event-journal-warning')).toBe(true);
      expect(events.some(event => event.seq === 0 && event.type === 'project' && (event.payload as { currentRevisionId?: string }).currentRevisionId === saved.id)).toBe(true);
      await backend.close();
      catalog.exec('DROP TRIGGER fail_events');
      const reopened = await createBackend(options); backends.push(reopened);
      for (let attempt = 0; attempt < 2; attempt++) {
        const replayed = await reopened.invoke('runs.events', { after: 0 });
        expect(replayed.filter(event => event.type === 'project' && (event.payload as { currentRevisionId?: string }).currentRevisionId === saved.id)).toHaveLength(1);
      }
      const next = await adoptSnapshotFixture(reopened, { projectId: created.project.id, baseRevisionId: saved.id, snapshot: saved });
      expect(next.parentId).toBe(saved.id);
    } finally { catalog.close(); }
  });

  it('starts with an unavailable default directory, keeps indexed projects readable and recovers after choosing another directory', async () => {
    const { backend, options, root, events } = await setup();
    const created = await backend.invoke('projects.create', { title: 'Accessible old project', template: 'piano' });
    await backend.close();
    const unavailable = join(root, 'unavailable-volume'); await writeFile(unavailable, 'fixture');
    const reopened = await createBackend({ ...options, projectsDirectory: join(unavailable, 'projects') }); backends.push(reopened);
    expect(reopened.storageError()).toContain('存储目录不可用');
    expect((await reopened.invoke('projects.list', undefined)).map(project => project.id)).toEqual([created.project.id]);
    expect((await reopened.invoke('projects.open', { projectId: created.project.id })).revisions[0].song.title).toBe('Accessible old project');
    await expect(reopened.invoke('projects.create', { title: 'Blocked', template: 'piano' })).rejects.toThrow('存储目录不可用');
    await expect(reopened.importFile({ name: 'score.json', bytes: new Uint8Array() })).rejects.toThrow('存储目录不可用');
    expect(events.some(event => event.type === 'backend' && (event.payload as { status?: string }).status === 'projects-directory-unavailable')).toBe(true);
    await reopened.setProjectsDirectory(join(root, 'recovered-projects'));
    expect(reopened.storageError()).toBeUndefined();
    const next = await reopened.invoke('projects.create', { title: 'Recovered', template: 'piano' });
    expect(next.project.directory).toContain('recovered-projects');
  });

  it('uses closed project summaries on startup, bounds idle handles and avoids full history reads', async () => {
    const { backend, options } = await setup();
    const ids: string[] = [];
    const read = vi.spyOn(ProjectStore.prototype, 'project');
    const list = vi.spyOn(ProjectStore.prototype, 'list');
    try {
      for (let index = 0; index < 12; index++) {
        const { project, conversations } = await backend.invoke('projects.create', { title: 'Project ' + index, template: 'piano' });
        ids.push(project.id);
        const db = new Database(join(project.directory, 'project.sqlite'));
        try {
          const insert = db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)');
          db.transaction(() => {
            for (let count = 0; count < 20; count++) {
              const common = { projectId: project.id, conversationId: conversations![0].id };
              const runId = randomUUID();
              insert.run('run', runId, JSON.stringify({ ...common, id: runId, status: 'completed' }));
              for (const role of ['user', 'assistant']) {
                const id = randomUUID();
                insert.run('message', id, JSON.stringify({ ...common, id, runId, role, text: 'Hello' }));
              }
            }
          })();
        } finally { db.close(); }
      }
      expect(new Set(read.mock.contexts.filter(store => store instanceof ProjectStore && store.db.open)).size).toBeLessThanOrEqual(4);
      await backend.close();
      read.mockClear(); list.mockClear();
      const reopened = await createBackend(options); backends.push(reopened);
      expect(await reopened.invoke('projects.list', undefined)).toHaveLength(12);
      expect(read).not.toHaveBeenCalled();
      expect(list.mock.calls.filter(([kind]) => kind === 'run' || kind === 'message')).toHaveLength(0);
      const detail = await reopened.invoke('projects.open', { projectId: ids[0], compact: true });
      expect(detail.messages).toHaveLength(20);
      expect(detail.runs).toHaveLength(20);
      expect(new Set(read.mock.contexts).size).toBe(1);
      expect(list.mock.calls.filter(([kind]) => kind === 'run' || kind === 'message')).toHaveLength(0);
      await reopened.invoke('projects.update', { projectId: ids[0], title: 'Updated' });
      expect((await reopened.invoke('projects.list', undefined)).find(p => p.id === ids[0])?.title).toBe('Updated');
    } finally { list.mockRestore(); read.mockRestore(); }
  });

  it('revalidates an externally changed database and recovers tasks before the project is opened', async () => {
    const { backend, options } = await setup();
    const { project } = await backend.invoke('projects.create', { title: 'Old', template: 'piano' });
    await backend.close();
    const db = new Database(join(project.directory, 'project.sqlite'));
    const id = randomUUID();
    try {
      db.prepare("UPDATE records SET value=json_set(value,'$.title','External title') WHERE kind='project'").run();
      db.prepare("INSERT INTO records VALUES('run',?,?)").run(id, JSON.stringify({ id, projectId: project.id, status: 'running' }));
    } finally { db.close(); }
    const reopened = await createBackend(options); backends.push(reopened);
    expect((await reopened.invoke('runs.events', { after: 0 })).some(event => event.runId === id && (event.payload as {status: string}).status === 'interrupted')).toBe(true);
    expect((await reopened.invoke('projects.list', undefined))[0].title).toBe('External title');
  });

  it('returns bounded metadata pages and fetches full historical scores only on demand', async () => {
    const { backend } = await setup();
    const created = await backend.invoke('projects.create', { title: 'Long history', template: 'piano' });
    const original = created.revisions[0];
    const database = new Database(join(created.project.directory, 'project.sqlite'));
    const revisionIds: string[] = [];
    try {
      const insert = database.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)');
      database.transaction(() => {
        for (let index = 0; index < 45; index++) {
          const id = randomUUID(); revisionIds.push(id);
          insert.run('revision', id, JSON.stringify({ ...original, id, source: index % 2 ? 'ai-edit' : 'manual', status: index < 25 ? 'accepted' : 'candidate', summary: `History ${index}`, song: { ...original.song, artist: 'x'.repeat(50000) } }));
          const messageId = randomUUID(); insert.run('message', messageId, JSON.stringify({ id: messageId, projectId: created.project.id, text: `Message ${index}`, role: 'user', createdAt: original.createdAt }));
          const runId = randomUUID(); insert.run('run', runId, JSON.stringify({ id: runId, projectId: created.project.id, prompt: `Run ${index}`, status: 'completed', createdAt: original.createdAt }));
          const artifactId = randomUUID(); insert.run('artifact', artifactId, JSON.stringify({ id: artifactId, projectId: created.project.id, name: `Export ${index}.json`, format: index % 2 ? 'mid' : 'json', createdAt: original.createdAt }));
        }
      })();
    } finally { database.close(); }
    const compact = await backend.invoke('projects.open', { projectId: created.project.id, compact: true });
    expect(created).not.toHaveProperty('eventCursor');
    expect(compact.eventCursor).toBeGreaterThan(0);
    expect(compact.revisions.map(revision => revision.id)).toEqual([original.id]);
    expect(compact.revisionSummaries).toHaveLength(40);
    expect(compact.revisionSummaries!.every(revision => !('song' in revision) && !('identity' in revision))).toBe(true);
    expect(compact.revisionSummaries![0].overview).toEqual({ tracks: 1, measures: 4 });
    expect(compact.messages).toHaveLength(20); expect(compact.messages[0].text).toBe('Message 25');
    expect(compact.runs).toHaveLength(20); expect(compact.artifacts).toHaveLength(20);
    expect(JSON.stringify(compact).length).toBeLessThan(30000);
    const history = await backend.invoke('projects.page', { projectId: created.project.id, collection: 'revisions', cursor: compact.pages!.revisions!.nextCursor });
    expect(history.revisions).toHaveLength(6); expect(history.nextCursor).toBeUndefined();
    expect(new Set([...compact.revisionSummaries!.filter(revision => revision.status === 'accepted'), ...history.revisions!].map(revision => revision.id)).size).toBe(26);
    const messages = await backend.invoke('projects.page', { projectId: created.project.id, collection: 'messages', cursor: compact.pages!.messages!.nextCursor });
    expect(messages.messages?.map(message => message.text)).toEqual(Array.from({ length: 20 }, (_, index) => `Message ${index + 5}`));
    const filtered = await backend.invoke('projects.page', { projectId: created.project.id, collection: 'revisions', source: 'ai', query: 'History 1', limit: 2 });
    expect(filtered.revisions).toHaveLength(2); expect(filtered.revisions!.every(revision => revision.source === 'ai-edit' && revision.summary.includes('History 1'))).toBe(true);
    const artifacts = await backend.invoke('projects.page', { projectId: created.project.id, collection: 'artifacts', format: 'mid', query: 'Export 3', limit: 2 });
    expect(artifacts.artifacts).toHaveLength(2); expect(artifacts.artifacts!.every(artifact => artifact.format === 'mid' && artifact.name.includes('Export 3'))).toBe(true);
    const full = await backend.invoke('revisions.get', { projectId: created.project.id, revisionId: revisionIds[0] });
    expect(full.song.artist).toHaveLength(50000);
    const activeDatabase = new Database(join(created.project.directory, 'project.sqlite'));
    try { activeDatabase.prepare("UPDATE records SET value=json_set(value,'$.status','running') WHERE kind='run' AND json_extract(value,'$.prompt')='Run 0'").run(); }
    finally { activeDatabase.close(); }
    const withOlderActive = await backend.invoke('projects.open', { projectId: created.project.id, compact: true });
    expect(withOlderActive.runs).toHaveLength(21);
    expect(withOlderActive.runs.some(run => run.prompt === 'Run 0' && run.status === 'running')).toBe(true);
    await expect(backend.invoke('projects.page', { projectId: created.project.id, collection: 'messages', cursor: '-1' })).rejects.toThrow();
    await expect(backend.invoke('projects.page', { projectId: created.project.id, collection: 'messages', limit: 1000 })).rejects.toThrow();
  });
});
