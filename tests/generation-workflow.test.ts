import { adoptSnapshotFixture } from './revision-fixture';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createBackend, type Backend, type BackendOptions } from '../apps/desktop/src/backend/index.ts';
import type { AppEvent, ResolvedProvider } from '../apps/desktop/src/shared/contracts.ts';
import type { CompositionModel, GenerationCall } from '@local-score/music-generation/model';

const directories: string[] = [];
const backends: Backend[] = [];
const secret = 'test-private-credential-never-in-checkpoint';
function provider(): ResolvedProvider {
  const settings = { provider: 'openai-compatible' as const, model: 'fixture', baseURL: 'http://127.0.0.1:1/v1', apiKey: secret, mode: 'json' as const };
  return { profile: { id: 'local', name: 'Local', provider: 'openai-compatible', model: 'fixture', baseURL: settings.baseURL, outputMode: 'json', hasKey: true, keyStorage: 'session' }, models: { planner: settings, composer: settings, reviewer: settings } };
}
const phrase = (id: string) => ({ id, section: id, bars: [{ signature: [4, 4], bpm: 120, harmony: 'Em' }], intent: '短乐句', transition: '自然回应', groove: '四拍', energy: 0.5, roles: [{ trackId: 'lead', instruction: '演奏旋律' }] });
const blueprint = { title: 'Fixture composition', key: 'E minor', concept: '两个互相回应的短乐句', tracks: [{ id: 'lead', name: '钢琴', instrumentId: 0, tuning: null, range: [48, 84], role: '旋律', dependsOn: [] }], phrases: [phrase('a'), phrase('b')] };
type TestCall = Pick<GenerationCall<unknown>, 'stage' | 'context' | 'signal'>;
function compositionResponse(call: TestCall): unknown {
  switch (call.stage) {
    case 'plan': return blueprint;
    case 'themes': return { candidates: ['first', 'second'].map((id, index) => ({ id, intent: '短主题', fragment: { trackId: 'lead', phraseId: 'a', bars: [index ? 'G4.4 B4.4 E4.4 r.4' : 'E4.4 G4.4 B4.4 r.4'] } })) };
    case 'select': return { candidateId: 'first', reason: '保留主题', development: [{ phraseId: 'a', treatment: '陈述' }, { phraseId: 'b', treatment: '回应' }] };
    case 'compose': return { trackId: 'lead', phraseId: 'b', bars: ['E4.4 G4.4 A4.4 E4.4'] };
    case 'review': return { summary: '实际音符与节奏符合要求', issues: [] };
    default: throw new Error(`Unexpected ${call.stage}`);
  }
}
type ModelCallbacks = NonNullable<BackendOptions['createModel']>;
function modelFactory(respond: (call: TestCall) => unknown | Promise<unknown>, calls: string[]): ModelCallbacks {
  return (_provider, options): CompositionModel => {
    let count = options.usedCalls ?? 0;
    return { async generate<T>(call: GenerationCall<T>): Promise<T> {
      if (++count > (options.maxCalls ?? 256)) throw new Error('模型调用预算已用尽');
      await options.onAttempt?.(call.stage); calls.push(call.stage);
      const output = call.schema.parse(await respond(call));
      call.validate?.(output);
      await options.onUsage?.({ stage: call.stage, inputTokens: 10, outputTokens: 20 });
      return output;
    } };
  };
}
async function setup(factory?: ModelCallbacks, resolved = provider()) {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-generation-')); directories.push(root);
  const options: BackendOptions = { dataRoot: join(root, 'data'), projectsDirectory: join(root, 'projects'), assetRoot: join(root, 'assets'), emit: (_event: AppEvent) => {}, resolveProvider: async () => resolved, createModel: factory };
  const backend = await createBackend(options); backends.push(backend);
  const project = await backend.invoke('projects.create', { title: 'Study', template: 'piano' });
  return { backend, root, options, project };
}
afterEach(async () => { for (const backend of backends.splice(0)) await backend.close(); for (const root of directories.splice(0)) await rm(root, { recursive: true, force: true }); });

describe('durable score generation and candidate transactions', () => {
  it('runs the actual LangGraph compiler and publishes a candidate without replacing current score', async () => {
    const calls: string[] = [];
    const { backend, project } = await setup(modelFactory(compositionResponse, calls));
    const run = await backend.invoke('runs.create', { projectId: project.project.id, profileId: 'local', kind: 'compose', prompt: '钢琴两句回应', durationSeconds: 4 });
    await backend.waitForRun(run.id);
    const detail = await backend.invoke('projects.open', { projectId: project.project.id });
    expect(detail.runs[0].status).toBe('completed');
    expect(detail.project.currentRevisionId).toBe(project.project.currentRevisionId);
    const candidate = detail.revisions.find(revision => revision.id === detail.runs[0].candidateRevisionId)!;
    expect(candidate.status).toBe('candidate');
    expect(candidate.song.parts[0].measures).toHaveLength(2);
    expect(detail.runs[0].usage).toEqual({ calls: 6, inputTokens: 60, outputTokens: 120 });
    expect(detail.conversations).toHaveLength(1);
    expect(detail.runs[0].conversationId).toBe(detail.conversations![0].id);
    expect(detail.messages.every(message => message.conversationId === detail.conversations![0].id)).toBe(true);
    expect(await backend.invoke('conversations.messages', { projectId: project.project.id, conversationId: detail.conversations![0].id })).toEqual(detail.messages);
    expect(detail.runs[0].modelSnapshot?.composer).toEqual({ provider: 'openai-compatible', model: 'fixture', baseURL: 'http://127.0.0.1:1/v1', mode: 'json' });
    expect(JSON.stringify(detail.runs[0].modelSnapshot)).not.toContain(secret);
    expect(calls).toEqual(['plan', 'themes', 'select', 'compose', 'review', 'review']);
    const adopted = await backend.invoke('revisions.adopt', { projectId: project.project.id, revisionId: candidate.id, expectedCurrentRevisionId: project.project.currentRevisionId });
    expect(adopted.status).toBe('accepted');
    expect((await backend.invoke('projects.open', { projectId: project.project.id })).project.currentRevisionId).toBe(adopted.id);
  });

  it('resumes from durable checkpoint after cancellation without replaying completed model stages', async () => {
    const calls: string[] = [];
    let reached!: () => void;
    const ready = new Promise<void>(resolve => { reached = resolve; });
    let block = true;
    const factory = modelFactory(async call => {
      if (call.stage === 'compose' && block) {
        reached();
        await new Promise<void>((_resolve, reject) => call.signal!.addEventListener('abort', () => reject(call.signal!.reason), { once: true }));
      }
      return compositionResponse(call);
    }, calls);
    const resolved = provider();
    const { backend, options, project } = await setup(factory, resolved);
    const run = await backend.invoke('runs.create', { projectId: project.project.id, profileId: 'local', kind: 'compose', prompt: '钢琴短曲', durationSeconds: 4 });
    await ready;
    await backend.invoke('runs.cancel', { projectId: project.project.id, runId: run.id });
    await backend.waitForRun(run.id);
    expect((await backend.invoke('projects.open', { projectId: project.project.id })).runs[0].status).toBe('cancelled');
    await backend.close(); block = false;
    // Role insertion order and key rotation are not configuration changes.
    resolved.models = { reviewer: resolved.models.reviewer, composer: resolved.models.composer, planner: resolved.models.planner };
    resolved.models.planner.apiKey = 'rotated-session-key';
    const reopened = await createBackend(options); backends.push(reopened);
    await reopened.invoke('runs.resume', { projectId: project.project.id, runId: run.id });
    await reopened.waitForRun(run.id);
    const completed = (await reopened.invoke('projects.open', { projectId: project.project.id })).runs[0];
    expect(completed.status).toBe('completed');
    expect(calls.filter(stage => stage === 'plan')).toHaveLength(1);
    expect(calls.filter(stage => stage === 'compose')).toHaveLength(2);
    expect(completed.usage.calls).toBe(7);
  });

  it('uses imported current snapshots for edits, rejects unsaved changes and conflicts after a new manual revision', async () => {
    const calls: string[] = [];
    const { backend, project } = await setup(modelFactory(() => ({ operations: [{ type: 'setTitle', value: 'AI title' }] }), calls));
    const imported = await backend.importFile({ name: 'import.json', bytes: new TextEncoder().encode(JSON.stringify(project.revisions[0].song)) });
    const base = imported.revisions[0];
    await expect(backend.invoke('runs.create', { projectId: imported.project.id, profileId: 'local', kind: 'edit', prompt: '改标题', baseRevisionId: base.id, snapshot: { ...base, song: { ...base.song, title: 'Unsaved' }, editorRevision: 1 } })).rejects.toThrow('先保存');
    expect(calls).toHaveLength(0);
    const run = await backend.invoke('runs.create', { projectId: imported.project.id, profileId: 'local', kind: 'edit', prompt: '改标题', baseRevisionId: base.id, snapshot: base });
    await backend.waitForRun(run.id);
    const after = await backend.invoke('projects.open', { projectId: imported.project.id });
    const candidate = after.revisions.find(revision => revision.source === 'ai-edit')!;
    expect(candidate.song.title).toBe('AI title');
    expect(candidate.song.parts).toEqual(base.song.parts);
    expect(candidate.changedMeasures).toEqual([]);
    const newer = await adoptSnapshotFixture(backend, { projectId: imported.project.id, baseRevisionId: base.id, snapshot: { ...base, song: { ...base.song, title: 'Manual title' }, editorRevision: 1 } });
    await expect(backend.invoke('revisions.adopt', { projectId: imported.project.id, revisionId: candidate.id, expectedCurrentRevisionId: newer.id })).rejects.toThrow('旧版本');
    await expect(backend.invoke('revisions.restore', { projectId: imported.project.id, revisionId: candidate.id, expectedCurrentRevisionId: newer.id })).rejects.toThrow('已经采用');
    await backend.invoke('revisions.discard', { projectId: imported.project.id, revisionId: candidate.id });
    await expect(backend.invoke('revisions.restore', { projectId: imported.project.id, revisionId: candidate.id, expectedCurrentRevisionId: newer.id })).rejects.toThrow('已经采用');
  });

  it('allows only one concurrent adopt/save based on the same revision', async () => {
    const { backend, project } = await setup(modelFactory(() => ({ operations: [{ type: 'setTitle', value: 'Candidate' }] }), []));
    const base = project.revisions[0];
    const run = await backend.invoke('runs.create', { projectId: project.project.id, profileId: 'local', kind: 'edit', prompt: '改标题', baseRevisionId: base.id, snapshot: base });
    await backend.waitForRun(run.id);
    const detail = await backend.invoke('projects.open', { projectId: project.project.id });
    const candidate = detail.revisions.find(revision => revision.status === 'candidate')!;
    const results = await Promise.allSettled([
      backend.invoke('revisions.adopt', { projectId: project.project.id, revisionId: candidate.id, expectedCurrentRevisionId: base.id }),
      adoptSnapshotFixture(backend, { projectId: project.project.id, baseRevisionId: base.id, snapshot: { ...base, editorRevision: 1 } }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
  });

  it('persists budget, redacts credentials before checkpointing, rejects changed providers and recovers crash markers without automatic calls', async () => {
    const calls: string[] = [];
    const resolved = provider();
    const { backend, project, options } = await setup(modelFactory(() => { throw new Error(`provider failed: ${secret}`); }, calls), resolved);
    const run = await backend.invoke('runs.create', { projectId: project.project.id, profileId: 'local', kind: 'compose', prompt: '短曲', durationSeconds: 4, maxCalls: 1 });
    await backend.waitForRun(run.id);
    const failed = (await backend.invoke('projects.open', { projectId: project.project.id })).runs[0];
    expect(failed.error).not.toContain(secret);
    expect(failed.usage.calls).toBe(1);
    await expect(backend.invoke('runs.resume', { projectId: project.project.id, runId: run.id })).rejects.toThrow('预算');
    resolved.models.planner.model = 'changed';
    await expect(backend.invoke('runs.resume', { projectId: project.project.id, runId: run.id })).rejects.toThrow('配置已经变化');
    await backend.close();
    const db = new Database(join(project.project.directory, 'project.sqlite'));
    db.prepare('UPDATE records SET value=? WHERE kind=? AND id=?').run(JSON.stringify({ ...failed, status: 'running' }), 'run', run.id); db.close();
    const reopened = await createBackend(options); backends.push(reopened);
    const reopenedProject = await reopened.invoke('projects.open', { projectId: project.project.id });
    expect(reopenedProject.runs[0].status).toBe('interrupted');
    expect(reopenedProject.runs[0].modelSnapshot?.planner.model).toBe('fixture');
    expect(reopenedProject.runs[0].conversationId).toBe(reopenedProject.conversations![0].id);
    expect(calls).toHaveLength(1);
    await reopened.close();
    for (const name of await readdir(project.project.directory)) {
      if (name.startsWith('project.sqlite')) expect((await readFile(join(project.project.directory, name))).includes(Buffer.from(secret))).toBe(false);
    }
  });

  it.each([429, 500, 503])('counts HTTP %s once and fails without hidden billable transport retries', async status => {
    let requests = 0;
    const server = createServer((request, response) => {
      requests++; request.resume();
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'planned provider outage' } }));
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    try {
      const resolved = provider();
      const address = server.address() as { port: number };
      for (const settings of Object.values(resolved.models)) settings.baseURL = `http://127.0.0.1:${address.port}/v1`;
      const { backend, project } = await setup(undefined, resolved);
      const run = await backend.invoke('runs.create', { projectId: project.project.id, profileId: 'local', kind: 'compose', prompt: '钢琴短曲', durationSeconds: 4, maxCalls: 3 });
      await backend.waitForRun(run.id);
      const result = (await backend.invoke('projects.open', { projectId: project.project.id })).runs[0];
      expect(result.status).toBe('failed');
      expect(result.usage.calls).toBe(1);
      expect(requests).toBe(1);
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });
});
