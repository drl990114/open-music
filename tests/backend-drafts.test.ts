import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createBackend, type Backend, type BackendOptions } from '../apps/desktop/src/backend/index';
import { ProjectStore } from '../apps/desktop/src/backend/store';
import type { AppEvent, ComposerDraft, ResolvedProvider, RunInput } from '../apps/desktop/src/shared/contracts';
import type { CompositionModel, GenerationCall } from '@local-score/music-generation/model';
import { DEFAULT_BAND_INSTRUMENTS } from '@local-score/music-generation/presets';

const directories: string[] = [];
const backends: Backend[] = [];
const resolved: ResolvedProvider = {
  profile: { id: 'fixture', name: 'Fixture only', provider: 'openai-compatible', model: 'fixture', outputMode: 'json', hasKey: true, keyStorage: 'session' },
  models: Object.fromEntries(['planner', 'composer', 'reviewer'].map(role => [role,
    { provider: 'openai-compatible', model: 'fixture', baseURL: 'http://127.0.0.1:1/v1', apiKey: 'fixture-only', mode: 'json' }])) as ResolvedProvider['models'],
};
function draft(prompt = '  Keep the melody\n', kind: ComposerDraft['kind'] = 'edit'): ComposerDraft {
  return { id: randomUUID(), prompt, kind };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'openmusic-drafts-')); directories.push(directory);
  const events: AppEvent[] = [];
  const resolveProvider = vi.fn(async () => resolved);
  // The controlled model never produces audio or calls a provider. Close aborts
  // its pending operation after submission semantics have been inspected.
  const createModel = vi.fn((): CompositionModel => ({
    generate<T>(call: GenerationCall<T>): Promise<T> {
      return new Promise((_resolve, reject) => {
        if (!call.signal) { reject(new Error('Fixture requires cancellation')); return; }
        if (call.signal.aborted) { reject(call.signal.reason); return; }
        call.signal.addEventListener('abort', () => reject(call.signal!.reason), { once: true });
      });
    },
  }));
  const options: BackendOptions = { dataRoot: join(directory, 'data'), projectsDirectory: join(directory, 'projects'), assetRoot: join(directory, 'assets'),
    emit: event => events.push(event), resolveProvider, createModel };
  const backend = await createBackend(options); backends.push(backend);
  const project = await backend.invoke('projects.create', { title: 'Draft study', template: 'piano' });
  const input = (submitted: ComposerDraft): RunInput => ({ projectId: project.project.id, profileId: 'fixture', kind: 'edit',
    prompt: submitted.prompt.trim(), draftId: submitted.id, baseRevisionId: project.project.currentRevisionId });
  return { backend, options, project, events, resolveProvider, createModel, input };
}
afterEach(async () => {
  for (const backend of backends.splice(0)) await backend.close();
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe('project composer draft persistence', () => {
  it('persists music choices across reopening and permits an unfinished empty instrument selection', async () => {
    const fixture = await setup();
    const value: ComposerDraft = { ...draft('爵士的主题与回应', 'compose'), version: 2, execution: { profileId: 'fixture', durationSeconds: 30, difficulty: 'intermediate', maxCalls: 64, styleId: 'jazz', instruments: ['钢琴', '贝斯', '鼓'] } };
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: value });
    await fixture.backend.close();
    const reopened = await createBackend(fixture.options); backends.push(reopened);
    expect((await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft).toEqual(value);
    const unfinished = { ...value, execution: { ...value.execution!, instruments: [] } };
    await reopened.invoke('drafts.save', { projectId: fixture.project.project.id, draft: unfinished });
    expect((await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft).toEqual(unfinished);
    for (const execution of [{ ...value.execution, styleId: 'unknown-style' }, { ...value.execution, instruments: ['贝斯', ' 贝斯 '] }]) {
      await expect(reopened.invoke('drafts.save', { projectId: fixture.project.project.id, draft: { ...value, execution } })).rejects.toThrow();
    }
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });

  it('rejects invalid music choices before creating a task or consuming a draft', async () => {
    const fixture = await setup();
    const value = draft('保留原要求', 'compose');
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: value });
    for (const choices of [{ instruments: [] }, { instruments: ['鼓', '鼓'] }, { styleId: 'not-a-style' }]) {
      await expect(fixture.backend.invoke('runs.create', { ...fixture.input(value), kind: 'compose', ...choices })).rejects.toThrow();
    }
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id });
    expect(detail.composerDraft).toEqual(value);
    expect(detail.runs).toEqual([]);
    expect(detail.messages).toEqual([]);
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });

  it('freezes the submitted arrangement and style while later drafts change', async () => {
    const fixture = await setup();
    const value: ComposerDraft = { ...draft('轻松的切分节奏', 'compose'), version: 2, execution: { profileId: 'fixture', durationSeconds: 45, difficulty: 'beginner', maxCalls: 32, styleId: 'funk', instruments: ['键盘', '贝斯', '鼓'] } };
    const projectId = fixture.project.project.id;
    await fixture.backend.invoke('drafts.save', { projectId, draft: value });
    const { styleId, instruments, durationSeconds, difficulty, maxCalls } = value.execution!;
    const input: RunInput = { ...fixture.input(value), styleId, instruments, durationSeconds, difficulty, maxCalls, kind: 'compose' };
    const run = await fixture.backend.invoke('runs.create', input);
    const later = { ...value, id: randomUUID(), execution: { ...value.execution!, styleId: 'rock', instruments: ['原声吉他'] } };
    await fixture.backend.invoke('drafts.save', { projectId, draft: later });
    const detail = await fixture.backend.invoke('projects.open', { projectId });
    expect(detail.composerDraft).toEqual(later);
    expect(detail.runs[0].composition).toEqual({ styleId: 'funk', instruments: ['键盘', '贝斯', '鼓'], durationSeconds: 45, difficulty: 'easy' });
    const store = new ProjectStore(fixture.project.project.directory);
    try {
      expect(store.get('run-internal', run.id)).toMatchObject({ request: { styleId: 'funk', instruments: ['键盘', '贝斯', '鼓'], durationSeconds: 45, difficulty: 'easy' } });
    } finally { store.close(); }
    await fixture.backend.close();
    const reopened = await createBackend(fixture.options); backends.push(reopened);
    expect((await reopened.invoke('projects.open', { projectId })).runs[0].composition).toEqual(detail.runs[0].composition);
  });

  it('uses the same four-piece band for new scores and omitted generation instruments', async () => {
    const fixture = await setup();
    const band = await fixture.backend.invoke('projects.create', { title: 'Band', template: 'band' });
    expect(band.revisions[0].song.parts.map(part => part.name)).toEqual(DEFAULT_BAND_INSTRUMENTS);
    const run = await fixture.backend.invoke('runs.create', { projectId: band.project.id, profileId: 'fixture', kind: 'compose', prompt: '一首乐队作品' });
    expect(run.composition?.instruments).toEqual(DEFAULT_BAND_INSTRUMENTS);
    const custom = await fixture.backend.invoke('runs.create', { projectId: band.project.id, profileId: 'fixture', kind: 'compose', prompt: '简单的独奏', instruments: ['电颤琴'] });
    expect(custom.composition?.instruments).toEqual(['电颤琴']);
  });

  it('preserves raw drafts independently across projects and reopen without revising the score or project metadata', async () => {
    const fixture = await setup();
    const other = await fixture.backend.invoke('projects.create', { title: 'Another study', template: 'guitar' });
    const first = draft(); const second = draft('A new composition', 'compose');
    const manifest = await readFile(join(fixture.project.project.directory, 'project.json'), 'utf8');
    fixture.events.length = 0;
    expect(await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: first })).toEqual(first);
    await fixture.backend.invoke('drafts.save', { projectId: other.project.id, draft: second });
    expect(await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id })).toEqual({ ...fixture.project, composerDraft: first });
    expect(await fixture.backend.invoke('projects.open', { projectId: other.project.id })).toEqual({ ...other, composerDraft: second });
    expect(await readFile(join(fixture.project.project.directory, 'project.json'), 'utf8')).toBe(manifest);
    expect(fixture.events).toEqual([]);
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
    await fixture.backend.close();
    const reopened = await createBackend(fixture.options); backends.push(reopened);
    expect(await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).toEqual({ ...fixture.project, composerDraft: first });
    expect(await reopened.invoke('projects.open', { projectId: other.project.id })).toEqual({ ...other, composerDraft: second });
  });

  it('opens older projects without creating a draft and accepts empty or maximum-length raw text', async () => {
    const fixture = await setup();
    await fixture.backend.close();
    const reopened = await createBackend(fixture.options); backends.push(reopened);
    expect(await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).toEqual(fixture.project);
    const store = new ProjectStore(fixture.project.project.directory);
    try { expect(store.list('composer-draft')).toEqual([]); }
    finally { store.close(); }
    for (const prompt of ['', ' \n ', ` ${'a'.repeat(15998)} `]) {
      const value = draft(prompt, 'compose');
      await reopened.invoke('drafts.save', { projectId: fixture.project.project.id, draft: value });
      expect((await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft).toEqual(value);
    }
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });

  it('persists versioned execution choices without credentials and rejects malformed parameter payloads', async () => {
    const fixture = await setup();
    const value: ComposerDraft = { ...draft(), version: 2, execution: { profileId: 'fixture', durationSeconds: 90, difficulty: 'advanced', maxCalls: 12, scopeEnabled: true, scope: { partId: 'part-stable-id', measureIds: ['measure-stable-id'] } } };
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: value });
    await fixture.backend.close();
    const reopened = await createBackend(fixture.options); backends.push(reopened);
    expect((await reopened.invoke('projects.open', { projectId: fixture.project.project.id, compact: true })).composerDraft).toEqual(value);
    for (const execution of [{ ...value.execution, maxCalls: NaN }, { ...value.execution, durationSeconds: Infinity }, { ...value.execution, apiKey: 'never-store-this' }]) {
      await expect(reopened.invoke('drafts.save', { projectId: fixture.project.project.id, draft: { ...value, execution } })).rejects.toThrow();
    }
    expect((await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft).toEqual(value);
    const unresolvedScope = { ...value, execution: { ...value.execution!, scope: undefined } };
    await reopened.invoke('drafts.save', { projectId: fixture.project.project.id, draft: unresolvedScope });
    expect((await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft?.execution).toEqual({ profileId: 'fixture', durationSeconds: 90, difficulty: 'advanced', maxCalls: 12, scopeEnabled: true });
    const unfinished = { ...value, execution: { ...value.execution!, durationSeconds: 0, maxCalls: 1.5 } };
    await reopened.invoke('drafts.save', { projectId: fixture.project.project.id, draft: unfinished });
    expect((await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft).toEqual(unfinished);
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });

  it('validates draft identity, kind and raw length before changing any stored data', async () => {
    const fixture = await setup();
    const value = draft();
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: value });
    for (const input of [
      { projectId: '../outside', draft: value },
      { projectId: randomUUID(), draft: value },
      { projectId: fixture.project.project.id, draft: { ...value, id: 'not-a-uuid' } },
      { projectId: fixture.project.project.id, draft: { ...value, kind: 'unknown' } },
      { projectId: fixture.project.project.id, draft: { ...value, prompt: ' '.repeat(16001) } },
    ]) await expect(fixture.backend.invoke('drafts.save', input)).rejects.toThrow();
    await expect(fixture.backend.invoke('runs.create', { ...fixture.input(value), draftId: 'not-a-uuid' })).rejects.toThrow();
    expect(await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id })).toEqual({ ...fixture.project, composerDraft: value });
    expect(fixture.resolveProvider).not.toHaveBeenCalled();
  });

  it('retains the saved draft when a submission is rejected before a task is created', async () => {
    const fixture = await setup();
    const value = draft();
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: value });
    fixture.resolveProvider.mockRejectedValueOnce(new Error('Fixture provider configuration unavailable'));
    await expect(fixture.backend.invoke('runs.create', fixture.input(value))).rejects.toThrow('Fixture provider configuration unavailable');
    expect(await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id })).toEqual({ ...fixture.project, composerDraft: value });
    expect(fixture.createModel).not.toHaveBeenCalled();
  });

  it('atomically clears only the accepted submission text while keeping its token and mode', async () => {
    const fixture = await setup();
    const value = draft();
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: value });
    const run = await fixture.backend.invoke('runs.create', fixture.input(value));
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id });
    expect(detail.composerDraft).toEqual({ ...value, prompt: '' });
    expect(detail.runs.map(item => item.id)).toEqual([run.id]);
    expect(detail.messages).toHaveLength(1);
    expect(detail.messages[0]).toMatchObject({ role: 'user', text: value.prompt.trim(), runId: run.id });
    expect(detail.project).toEqual(fixture.project.project);
    expect(detail.revisions).toEqual(fixture.project.revisions);
    await fixture.backend.close();
    const reopened = await createBackend(fixture.options); backends.push(reopened);
    expect((await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft).toEqual({ ...value, prompt: '' });
  });

  it.each(['missing token', 'different token', 'different kind', 'different prompt'] as const)('keeps the draft for a submission with %s', async mismatch => {
    const fixture = await setup();
    const value = draft('Keep the melody', mismatch === 'different kind' ? 'compose' : 'edit');
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: value });
    const input = fixture.input(value);
    if (mismatch === 'missing token') delete input.draftId;
    if (mismatch === 'different token') input.draftId = randomUUID();
    if (mismatch === 'different prompt') input.prompt = 'Change the harmony';
    await fixture.backend.invoke('runs.create', input);
    expect((await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft).toEqual(value);
  });

  it.each(['new text', 'A to B to A'] as const)('preserves newer input saved while the submission waits for provider resolution: %s', async change => {
    const fixture = await setup();
    const submitted = draft('Keep the melody');
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: submitted });
    const entered = deferred<void>();
    const providerReady = deferred<ResolvedProvider>();
    fixture.resolveProvider.mockImplementationOnce(() => { entered.resolve(); return providerReady.promise; });
    const creating = fixture.backend.invoke('runs.create', fixture.input(submitted));
    await entered.promise;
    let latest = draft('Make the accompaniment softer', 'compose');
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: latest });
    if (change === 'A to B to A') {
      latest = draft(submitted.prompt, submitted.kind);
      await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: latest });
    }
    providerReady.resolve(resolved);
    const run = await creating;
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id });
    expect(detail.composerDraft).toEqual(latest);
    expect(detail.messages[0]).toMatchObject({ runId: run.id, text: submitted.prompt });
    expect(detail.revisions).toEqual(fixture.project.revisions);
  });

  it('rolls back task and message creation together if clearing the submitted draft cannot be committed', async () => {
    const fixture = await setup();
    const value = draft();
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: value });
    const store = new ProjectStore(fixture.project.project.directory);
    try {
      store.db.exec("CREATE TRIGGER fail_fixture_draft_clear BEFORE UPDATE ON records WHEN NEW.kind = 'composer-draft' BEGIN SELECT RAISE(ABORT, 'Fixture draft write failed'); END");
      await expect(fixture.backend.invoke('runs.create', fixture.input(value))).rejects.toThrow('Fixture draft write failed');
      expect(await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id })).toEqual({ ...fixture.project, composerDraft: value });
      expect(store.list('run-internal')).toEqual([]);
      expect(fixture.createModel).not.toHaveBeenCalled();
    } finally { store.db.exec('DROP TRIGGER fail_fixture_draft_clear'); store.close(); }
  });
});
