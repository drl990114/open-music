import { adoptSnapshotFixture } from './revision-fixture';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { createBackend, type Backend } from '../apps/desktop/src/backend/index';
import { WELCOME_SCORE_ID } from '../apps/desktop/src/backend/welcome-score';
import type { WelcomeSeed } from '../apps/desktop/src/backend/store';
import * as welcomeScore from '../apps/desktop/src/backend/welcome-score';
import * as storeModule from '../apps/desktop/src/backend/store';
import { createScoreSnapshot, documentHash } from '@local-score/score-tools/edits';

const directories: string[] = [];
const backends: Backend[] = [];
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-welcome-')); directories.push(root);
  const resolveProvider = vi.fn(async () => { throw new Error('The demo must never resolve a model'); });
  const options = { dataRoot: join(root, 'data'), projectsDirectory: join(root, 'projects'), assetRoot: join(root, 'assets'), emit: () => {}, resolveProvider };
  const backend = await createBackend(options); backends.push(backend);
  return { backend, root, options, resolveProvider };
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const backend of backends.splice(0)) await backend.close();
  for (const root of directories.splice(0)) await rm(root, { recursive: true, force: true });
});

async function legacyWelcome(backend: Backend) {
  const song = welcomeScore.createWelcomeScore();
  // Exercise the old eight-track / 32-bar shape without bundling a second
  // composition fixture. The replacement has different parts and bar counts.
  const parts = song.parts;
  song.parts = Array.from({ length: 8 }, (_, partId) => {
    const part = structuredClone(parts[partId % parts.length]);
    return { ...part, partId, midiChannel: part.instrumentId === 1024 ? 9 : partId,
      measures: part.measures.slice(0, 32) };
  });
  song.title = '向光而行 / Open Horizon';
  song.artist = 'OpenMusic · Previous built-in arrangement';
  const claim = storeModule.Catalog.prototype.claimWelcome;
  vi.spyOn(storeModule.Catalog.prototype, 'claimWelcome').mockImplementationOnce(function (this: storeModule.Catalog, id, _title, explicit) {
    return claim.call(this, id, song.title, explicit);
  });
  vi.spyOn(welcomeScore, 'createWelcomeScore').mockReturnValueOnce(song);
  return (await backend.invoke('projects.welcome', undefined))!;
}

describe('durable, editable welcome demo initialization', () => {
  it('seeds one ordinary editable band project for concurrent first launches and retains its original revision', async () => {
    const { backend, options, resolveProvider } = await setup();
    expect(await backend.invoke('projects.list', undefined)).toEqual([]);
    const results = await Promise.all(Array.from({ length: 3 }, () => backend.invoke('projects.welcome', undefined)));
    const welcome = results[0]!;
    expect(new Set(results.map(result => result!.project.id)).size).toBe(1);
    expect(welcome.project).toMatchObject({ builtinDemo: WELCOME_SCORE_ID, template: 'band', title: '破晓' });
    expect(welcome.composerDraft).toMatchObject({ kind: 'edit', prompt: '' });
    expect(welcome.messages).toEqual([]); expect(welcome.runs).toEqual([]);
    const original = welcome.revisions[0];
    expect(original.status).toBe('accepted');
    expect(original.song).toEqual(welcomeScore.createWelcomeScore());
    const selection = original.selection!;
    const selectedNote = original.song.parts.find(part => part.partId === selection.partId)!.measures[selection.measure].voices[selection.voice].beats[selection.beat].notes[selection.note ?? 0];
    expect(selectedNote.rest).not.toBe(true); expect(selectedNote.string).toBe(selection.string);
    const edited = await adoptSnapshotFixture(backend, { projectId: welcome.project.id, baseRevisionId: original.id, snapshot: { ...original, editorRevision: 1, song: { ...original.song, title: 'My edited band demo' } } });
    const artifact = await backend.invoke('exports.create', { projectId: welcome.project.id, revisionId: edited.id, format: 'json' });
    expect(JSON.parse(await readFile(await backend.artifactPath(welcome.project.id, artifact.id), 'utf8')).title).toBe('My edited band demo');
    expect((await backend.invoke('projects.welcome', { explicit: true }))!.project.currentRevisionId).toBe(edited.id);
    expect((await backend.invoke('revisions.get', { projectId: welcome.project.id, revisionId: original.id })).song.title).toBe(original.song.title);
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const list = await reopened.invoke('projects.list', undefined);
    expect(list).toHaveLength(1); expect(list[0].currentRevisionId).toBe(edited.id);
    expect((await reopened.invoke('projects.welcome', { explicit: true }))!.revisions[0].song.title).toBe('My edited band demo');
    const restored = await reopened.invoke('revisions.restore', { projectId: welcome.project.id, revisionId: original.id, expectedCurrentRevisionId: edited.id });
    expect(restored.song.title).toBe(original.song.title);
    expect((await readdir(options.projectsDirectory)).filter(name => name.endsWith('.openmusic'))).toHaveLength(1);
    expect(resolveProvider).not.toHaveBeenCalled();
  });

  it('never automatically seeds over indexed offline projects and remembers that choice after library clearing', async () => {
    const { backend, options } = await setup();
    const existing = await backend.invoke('projects.create', { title: 'User work', template: 'piano' });
    await backend.close(); await rm(existing.project.directory, { recursive: true });
    const reopened = await createBackend(options); backends.push(reopened);
    expect(await reopened.invoke('projects.list', undefined)).toEqual([]);
    expect(await reopened.invoke('projects.welcome', undefined)).toBeNull();
    const catalog = new Database(join(options.dataRoot, 'catalog.sqlite'));
    try { catalog.prepare('DELETE FROM projects').run(); } finally { catalog.close(); }
    expect(await reopened.invoke('projects.welcome', undefined)).toBeNull();
    const explicit = await reopened.invoke('projects.welcome', { explicit: true });
    expect(explicit!.project.builtinDemo).toBe(WELCOME_SCORE_ID);
  });

  it('does not initialize beside discovered but damaged projects that cannot enter the readable library', async () => {
    const { backend, options } = await setup();
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(options.projectsDirectory, 'existing.openmusic'));
    await writeFile(join(options.projectsDirectory, 'existing.openmusic', 'project.json'), 'damaged user manifest');
    expect(await backend.invoke('projects.list', undefined)).toEqual([]);
    expect(await backend.invoke('projects.welcome', undefined)).toBeNull();
    expect(await readFile(join(options.projectsDirectory, 'existing.openmusic', 'project.json'), 'utf8')).toBe('damaged user manifest');
  });

  it('keeps settings recovery available when the default directory is unavailable', async () => {
    const { backend, options, root } = await setup(); await backend.close();
    const unavailable = join(root, 'unavailable'); await writeFile(unavailable, 'fixture');
    const reopened = await createBackend({ ...options, projectsDirectory: join(unavailable, 'projects') }); backends.push(reopened);
    expect(await reopened.invoke('projects.welcome', undefined)).toBeNull();
    expect(reopened.storageError()).toContain('存储目录不可用');
    await reopened.setProjectsDirectory(join(root, 'recovered'));
    expect((await reopened.invoke('projects.welcome', undefined))!.project.builtinDemo).toBe(WELCOME_SCORE_ID);
  });

  it('resumes a failed initialization using the real list→welcome startup order without resetting committed edits or drafts', async () => {
    const { backend, options } = await setup();
    const catalog = new Database(join(options.dataRoot, 'catalog.sqlite'));
    let seed: WelcomeSeed;
    try {
      catalog.exec("CREATE TRIGGER fail_seed_completion BEFORE UPDATE ON app_state WHEN json_extract(NEW.value,'$.state')='complete' BEGIN SELECT RAISE(ABORT,'fixture seed completion failure'); END");
      await expect(backend.invoke('projects.welcome', undefined)).rejects.toThrow('fixture seed completion failure');
      seed = JSON.parse((catalog.prepare("SELECT value FROM app_state WHERE key='welcome-seed'").get() as { value: string }).value) as WelcomeSeed;
      expect(seed.state).toBe('pending');
      expect(await backend.invoke('projects.list', undefined)).toEqual([]);
      const original = await backend.invoke('revisions.get', { projectId: seed.project.id, revisionId: seed.revisionId });
      const edited = await adoptSnapshotFixture(backend, { projectId: seed.project.id, baseRevisionId: original.id, snapshot: { ...original, editorRevision: 1, song: { ...original.song, title: 'Retain this edit' } } });
      const draft = { id: randomUUID(), prompt: 'Retain this draft', kind: 'edit' as const };
      await backend.invoke('drafts.save', { projectId: seed.project.id, draft });
      await backend.close(); catalog.exec('DROP TRIGGER fail_seed_completion');
      const reopened = await createBackend(options); backends.push(reopened);
      const library = await reopened.invoke('projects.list', undefined);
      expect(library).toEqual([]);
      const recovered = library.length === 0 ? await reopened.invoke('projects.welcome', undefined) : null;
      expect(recovered!.project.id).toBe(seed.project.id); expect(recovered!.project.currentRevisionId).toBe(edited.id);
      expect(recovered!.revisions[0].song.title).toBe('Retain this edit'); expect(recovered!.composerDraft).toEqual(draft);
      expect(recovered!.revisionSummaries).toHaveLength(2);
      expect((await readdir(options.projectsDirectory)).filter(name => name.endsWith('.openmusic'))).toHaveLength(1);
    } finally { catalog.close(); }
  });

  it('waits for in-flight initialization on shutdown and never silently recreates a missing completed demo', async () => {
    const { backend, options } = await setup();
    const initialization = backend.invoke('projects.welcome', undefined);
    const closing = backend.close();
    const welcome = await initialization;
    await closing;
    await rm(welcome!.project.directory, { recursive: true });
    const reopened = await createBackend(options); backends.push(reopened);
    expect(await reopened.invoke('projects.list', undefined)).toEqual([]);
    expect(await reopened.invoke('projects.welcome', undefined)).toBeNull();
    await expect(reopened.invoke('projects.welcome', { explicit: true })).rejects.toThrow('不会覆盖已有作品或重复创建');
    expect((await readdir(options.projectsDirectory)).filter(name => name.endsWith('.openmusic'))).toEqual([]);
  });

  it('upgrades the installed legacy example before listing projects without displacing the latest user project', async () => {
    const { backend, options, resolveProvider } = await setup();
    const old = await legacyWelcome(backend);
    const projectId = old.project.id;
    // Early versions kept the original Open Horizon project name when the
    // user accepted the official Daybreak Drive arrangement.
    const previous = welcomeScore.createWelcomeScore();
    previous.title = '破晓脉冲 / Daybreak Drive';
    for (const part of previous.parts) part.measures = part.measures.slice(0, 48);
    vi.spyOn(welcomeScore, 'createWelcomeScore').mockReturnValueOnce(previous);
    const accepted = (await backend.invoke('projects.welcome', { explicit: true }))!.revisions[0];
    const before = await backend.invoke('projects.update', { projectId, title: old.project.title });
    const work = await backend.invoke('projects.create', { title: old.project.title, template: 'band' });
    await backend.close();

    const reopened = await createBackend(options); backends.push(reopened);
    const list = await reopened.invoke('projects.list', undefined);
    const updated = await reopened.invoke('projects.open', { projectId, compact: true });
    expect(list).toEqual([work.project, { ...before, title: '破晓', currentRevisionId: updated.project.currentRevisionId }]);
    expect(updated.project.currentRevisionId).not.toBe(accepted.id);
    expect(updated.revisions[0]).toMatchObject({ status: 'accepted', parentId: accepted.id });
    expect(updated.revisions[0].song).toEqual(welcomeScore.createWelcomeScore());
    expect(updated.revisionSummaries).toHaveLength(3);
    expect((await reopened.invoke('revisions.get', { projectId, revisionId: accepted.id })).song.title).toBe(previous.title);
    expect(JSON.parse(await readFile(join(before.directory, 'project.json'), 'utf8'))).toEqual(updated.project);
    await reopened.close();
    const again = await createBackend(options); backends.push(again);
    expect(await again.invoke('projects.list', undefined)).toEqual(list);
    expect((await again.invoke('projects.welcome', { explicit: true }))!.revisionSummaries).toHaveLength(3);
    expect(resolveProvider).not.toHaveBeenCalled();
  });

  it('corrects a stale default name for an already adopted Daybreak without writing a duplicate version', async () => {
    const { backend, options } = await setup();
    const old = await legacyWelcome(backend);
    const projectId = old.project.id;
    const latest = (await backend.invoke('projects.welcome', { explicit: true }))!;
    const stale = await backend.invoke('projects.update', { projectId, title: old.project.title });
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const fixed = await reopened.invoke('projects.open', { projectId, compact: true });
    expect(fixed.project).toEqual({ ...stale, title: '破晓' });
    expect(fixed.revisionSummaries).toEqual(latest.revisionSummaries);
  });

  it('keeps the library available if the startup upgrade fails and retries the same demo on request', async () => {
    const { backend, options } = await setup();
    const old = await legacyWelcome(backend);
    await backend.close();
    const emit = vi.fn();
    const write = vi.spyOn(storeModule, 'stageFile').mockRejectedValueOnce(new Error('fixture write failure'));
    const reopened = await createBackend({ ...options, emit }); backends.push(reopened);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ status: 'welcome-update-failed' }) }));
    expect(await reopened.invoke('projects.list', undefined)).toEqual([old.project]);
    const updated = (await reopened.invoke('projects.welcome', { explicit: true }))!;
    expect(updated.project).toMatchObject({ id: old.project.id, title: '破晓' });
    expect(updated.revisionSummaries).toHaveLength(2);
    expect(write.mock.calls[0][0]).toBe(join(old.project.directory, 'revisions', updated.project.currentRevisionId + '.json'));
  });

  it('leaves edited examples untouched on startup and updates the default name when the user adopts Daybreak', async () => {
    const { backend, options } = await setup();
    const old = await legacyWelcome(backend);
    const projectId = old.project.id;
    const edited = await adoptSnapshotFixture(backend, { projectId, baseRevisionId: old.project.currentRevisionId,
      snapshot: { ...old.revisions[0], song: { ...old.revisions[0].song, title: 'My arrangement' } } });
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const unchanged = await reopened.invoke('projects.open', { projectId, compact: true });
    expect(unchanged.project).toMatchObject({ title: old.project.title, currentRevisionId: edited.id });
    expect(unchanged.revisionSummaries).toHaveLength(2);
    const offered = (await reopened.invoke('projects.welcome', { explicit: true }))!;
    const candidate = offered.revisionSummaries!.find(item => item.status === 'candidate')!;
    await reopened.invoke('revisions.adopt', { projectId, revisionId: candidate.id, expectedCurrentRevisionId: edited.id });
    expect((await reopened.invoke('projects.list', undefined))[0]).toMatchObject({ title: '破晓', currentRevisionId: candidate.id });
  });

  it('updates a pristine older demo on explicit request, keeps its original and is idempotent across restarts', async () => {
    const { backend, options, resolveProvider } = await setup();
    const welcome = await legacyWelcome(backend), original = welcome.revisions[0];
    expect(welcome.project.title).toBe(original.song.title);
    expect(original.song.parts).toHaveLength(8);
    expect(original.song.parts.every(part => part.measures.length === 32)).toBe(true);
    const latestHash = documentHash(createScoreSnapshot(welcomeScore.createWelcomeScore()).song);
    expect(original.hash).not.toBe(latestHash);
    expect((await backend.invoke('projects.open', { projectId: welcome.project.id })).project.currentRevisionId).toBe(original.id);
    expect((await backend.invoke('projects.welcome', undefined))!.project.currentRevisionId).toBe(original.id);
    const [updated, concurrent] = await Promise.all([
      backend.invoke('projects.welcome', { explicit: true }), backend.invoke('projects.welcome', { explicit: true }),
    ]);
    expect(updated!.project.id).toBe(welcome.project.id);
    expect(updated!.project.title).toBe('破晓');
    expect(updated!.project.directory).toBe(welcome.project.directory);
    expect(JSON.parse(await readFile(join(welcome.project.directory, 'project.json'), 'utf8')).title).toBe('破晓');
    expect(updated!.project.currentRevisionId).not.toBe(original.id);
    expect(concurrent!.project.currentRevisionId).toBe(updated!.project.currentRevisionId);
    expect(updated!.revisions[0]).toMatchObject({ hash: latestHash, status: 'accepted', parentId: original.id, summary: expect.stringContaining('新版编配') });
    expect(updated!.revisions[0].song).toEqual(welcomeScore.createWelcomeScore());
    expect(updated!.revisionSummaries).toHaveLength(2);
    expect((await backend.invoke('revisions.get', { projectId: welcome.project.id, revisionId: original.id })).song.artist).toBe(original.song.artist);
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const again = await reopened.invoke('projects.welcome', { explicit: true });
    expect(again!.project.currentRevisionId).toBe(updated!.project.currentRevisionId);
    expect(again!.revisionSummaries).toHaveLength(2);
    expect(await reopened.invoke('projects.list', undefined)).toHaveLength(1);
    const futureSong = welcomeScore.createWelcomeScore();
    futureSong.artist = 'OpenMusic · A later built-in arrangement';
    vi.spyOn(welcomeScore, 'createWelcomeScore').mockReturnValue(futureSong);
    const later = (await reopened.invoke('projects.welcome', { explicit: true }))!;
    expect(later.project.currentRevisionId).not.toBe(again!.project.currentRevisionId);
    expect(later.revisions[0]).toMatchObject({ status: 'accepted', parentId: again!.project.currentRevisionId });
    expect(later.revisionSummaries).toHaveLength(3);
    // Restoring an older arrangement is an explicit user choice, not a request
    // for the next open to automatically put the new version back.
    const restored = await reopened.invoke('revisions.restore', { projectId: welcome.project.id, revisionId: original.id, expectedCurrentRevisionId: later.project.currentRevisionId });
    expect((await reopened.invoke('projects.welcome', { explicit: true }))!.project.currentRevisionId).toBe(restored.id);
    expect(resolveProvider).not.toHaveBeenCalled();
  });

  it('offers an edited demo an update candidate without changing its notes, draft or exports, and respects discarding it', async () => {
    const { backend, options } = await setup();
    const welcome = await legacyWelcome(backend), original = welcome.revisions[0];
    const edited = await adoptSnapshotFixture(backend, { projectId: welcome.project.id, baseRevisionId: original.id, snapshot: { ...original, editorRevision: 1, song: { ...original.song, title: 'Keep my arrangement' } } });
    const draft = { id: randomUUID(), kind: 'edit' as const, prompt: 'My next musical idea' };
    await backend.invoke('drafts.save', { projectId: welcome.project.id, draft });
    const artifact = await backend.invoke('exports.create', { projectId: welcome.project.id, revisionId: edited.id, format: 'json' });
    const updated = (await backend.invoke('projects.welcome', { explicit: true }))!;
    const candidate = updated.revisionSummaries!.find(revision => revision.status === 'candidate')!;
    expect(candidate).toMatchObject({ parentId: edited.id, summary: expect.stringContaining('当前修改保持不变') });
    expect(candidate.summary).toContain(welcomeScore.WELCOME_SCORE_TITLE);
    expect(updated.project.currentRevisionId).toBe(edited.id);
    expect(updated.project.title).toBe(welcome.project.title);
    expect(updated.revisions[0].song.title).toBe('Keep my arrangement');
    expect(updated.composerDraft).toEqual(draft);
    expect(updated.artifacts).toContainEqual(artifact);
    expect(updated.messages).toEqual([]); expect(updated.runs).toEqual([]);
    await backend.invoke('revisions.discard', { projectId: welcome.project.id, revisionId: candidate.id });
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const again = (await reopened.invoke('projects.welcome', { explicit: true }))!;
    expect(again.project.currentRevisionId).toBe(edited.id);
    expect(again.revisionSummaries!.some(revision => revision.status === 'candidate')).toBe(false);
    expect((await reopened.invoke('revisions.get', { projectId: welcome.project.id, revisionId: candidate.id })).status).toBe('discarded');
    expect((await reopened.invoke('projects.open', { projectId: welcome.project.id })).revisions).toHaveLength(3);
  });

  it('preserves a custom project name when the untouched built-in music is upgraded', async () => {
    const { backend, options } = await setup();
    const old = await legacyWelcome(backend);
    await backend.invoke('projects.update', { projectId: old.project.id, title: 'My band rehearsal' });
    await backend.close();
    const reopened = await createBackend(options); backends.push(reopened);
    expect((await reopened.invoke('projects.list', undefined))[0]).toMatchObject({ title: 'My band rehearsal', currentRevisionId: old.project.currentRevisionId });
    const updated = (await reopened.invoke('projects.welcome', { explicit: true }))!;
    expect(updated.project.title).toBe('My band rehearsal');
    expect(updated.revisions[0].song.title).toBe('破晓');
    expect(updated.project.currentRevisionId).not.toBe(old.project.currentRevisionId);
  });

  it('retries a failed update without duplicate revisions and keeps the previous current version until commit', async () => {
    const { backend } = await setup();
    const welcome = await legacyWelcome(backend), original = welcome.revisions[0];
    const db = new Database(join(welcome.project.directory, 'project.sqlite'));
    try {
      db.exec("CREATE TRIGGER fail_demo_update BEFORE INSERT ON records WHEN NEW.kind='revision' BEGIN SELECT RAISE(ABORT,'fixture demo update failure'); END");
      await expect(backend.invoke('projects.welcome', { explicit: true })).rejects.toThrow('fixture demo update failure');
      expect((await backend.invoke('projects.open', { projectId: welcome.project.id })).project.currentRevisionId).toBe(original.id);
      const planned = JSON.parse((db.prepare("SELECT value FROM records WHERE kind='welcome-arrangement'").get() as { value: string }).value) as { revisionId: string };
      db.exec('DROP TRIGGER fail_demo_update');
      const updated = (await backend.invoke('projects.welcome', { explicit: true }))!;
      expect(updated.project.currentRevisionId).toBe(planned.revisionId);
      expect(updated.revisionSummaries).toHaveLength(2);
      expect((await backend.invoke('projects.welcome', { explicit: true }))!.revisionSummaries).toHaveLength(2);
    } finally { db.close(); }
  });

  it('preserves a save racing the update and downgrades the new arrangement to a review candidate', async () => {
    const { backend } = await setup();
    const welcome = await legacyWelcome(backend), original = welcome.revisions[0];
    const write = storeModule.stageFile;
    let racingSaveId: string | undefined;
    let race = true;
    vi.spyOn(storeModule, 'stageFile').mockImplementation(async (path, contents) => {
      if (race && dirname(path) === join(welcome.project.directory, 'revisions')) {
        race = false;
        const saved = await adoptSnapshotFixture(backend, { projectId: welcome.project.id, baseRevisionId: original.id, snapshot: { ...original, editorRevision: 1, song: { ...original.song, title: 'This concurrent save wins' } } });
        racingSaveId = saved.id;
      }
      return write(path, contents);
    });
    const updated = (await backend.invoke('projects.welcome', { explicit: true }))!;
    expect(racingSaveId).toBeDefined();
    expect(updated.project.currentRevisionId).toBe(racingSaveId);
    expect(updated.revisions[0].song.title).toBe('This concurrent save wins');
    expect(updated.revisionSummaries!.filter(revision => revision.status === 'candidate')).toEqual([expect.objectContaining({ parentId: original.id, summary: expect.stringContaining('新版编配') })]);
    expect(updated.revisionSummaries).toHaveLength(3);
  });
});
