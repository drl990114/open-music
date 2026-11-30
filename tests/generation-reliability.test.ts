import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createBackend, type Backend, type BackendOptions } from '../apps/desktop/src/backend/index.ts';
import type { ResolvedProvider } from '../apps/desktop/src/shared/contracts.ts';
import type { GenerationCall } from '@local-score/music-generation/model';

const directories: string[] = [];
const backends: Backend[] = [];
const phrase = (id: string) => ({ id, section: id, bars: [{ signature: [4, 4], bpm: 120, harmony: 'Em' }], intent: '短句', transition: '回应', groove: '四拍', energy: .5, roles: [{ trackId: 'lead', instruction: '旋律' }] });
const blueprint = { title: 'Recovery study', key: { tonic: 'E', mode: 'minor' }, concept: '两个乐句', tracks: [{ id: 'lead', name: '钢琴', instrumentId: 0, tuning: null, range: [48, 84], role: '旋律', dependsOn: [] }], phrases: [phrase('a'), phrase('b')] };
function response(call: Pick<GenerationCall<unknown>, 'stage'>) {
  switch (call.stage) {
    case 'plan': return blueprint;
    case 'themes': return { candidates: ['first', 'second'].map(id => ({ id, intent: '主题', fragment: { trackId: 'lead', phraseId: 'a', bars: ['E4.4 G4.4 B4.4 r.4'] } })) };
    case 'select': return { candidateId: 'first', reason: '简洁', development: [{ phraseId: 'a', treatment: '陈述' }, { phraseId: 'b', treatment: '回应' }] };
    case 'compose': return { trackId: 'lead', phraseId: 'b', bars: ['E4.4 G4.4 A4.4 E4.4'] };
    case 'review': return { summary: '符合要求', issues: [] };
    default: throw new Error(`Unexpected model call: ${call.stage}`);
  }
}
async function setup(beforeReturn: (call: GenerationCall<unknown>, count: number) => Promise<void> = async () => {}) {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-reliability-')); directories.push(root);
  let calls = 0;
  const settings = { provider: 'openai-compatible' as const, model: 'fixture', baseURL: 'http://127.0.0.1:1/v1', mode: 'json' as const };
  const provider: ResolvedProvider = { profile: { id: 'local', name: 'Local', provider: settings.provider, model: settings.model, outputMode: 'json', hasKey: false, keyStorage: 'none' }, models: { planner: settings, composer: settings, reviewer: settings } };
  const options: BackendOptions = {
    dataRoot: join(root, 'data'), projectsDirectory: join(root, 'projects'), assetRoot: join(root, 'assets'), emit: () => {}, resolveProvider: async () => provider,
    createModel: (_provider, callbacks) => ({ async generate<T>(call: GenerationCall<T>) {
      if ((callbacks.usedCalls ?? 0) + ++calls > (callbacks.maxCalls ?? 96)) throw new Error('Unexpected extra model request');
      await callbacks.onAttempt?.(call.stage);
      const value = call.schema.parse(response(call)); call.validate?.(value);
      await callbacks.onUsage?.({ stage: call.stage, inputTokens: 1, outputTokens: 1 });
      await beforeReturn(call as GenerationCall<unknown>, calls);
      return value;
    } }),
  };
  const backend = await createBackend(options); backends.push(backend);
  const project = await backend.invoke('projects.create', { title: 'Recovery', template: 'piano' });
  return { backend, options, project, count: () => calls };
}
afterEach(async () => {
  for (const backend of backends.splice(0)) await backend.close();
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe('local generation recovery and frozen request contracts', () => {
  it.each(['publication', 'candidate'] as const)('recovers %s writes after restart with an exhausted model budget', async failure => {
    let directory = '';
    const fixture = await setup(async (_call, count) => {
      if (count !== 6) return;
      if (failure === 'candidate') {
        await rename(join(directory, 'revisions'), join(directory, 'revisions-backup'));
        await writeFile(join(directory, 'revisions'), 'simulate a failed local destination');
      } else {
        const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id });
        const runDirectory = join(directory, 'runs', detail.runs[0].id);
        await mkdir(runDirectory, { recursive: true });
        await writeFile(join(runDirectory, 'score'), 'simulate a failed local destination');
      }
    });
    directory = fixture.project.project.directory;
    const projectId = fixture.project.project.id;
    const run = await fixture.backend.invoke('runs.create', { projectId, profileId: 'local', kind: 'compose', prompt: '短曲', durationSeconds: 4, maxCalls: 6 });
    await fixture.backend.waitForRun(run.id);
    const failed = (await fixture.backend.invoke('projects.open', { projectId })).runs[0];
    expect(failed.status).toBe('failed'); expect(failed.usage.calls).toBe(6);
    if (failure === 'candidate') {
      expect((await stat(join(directory, 'runs', run.id, 'score', 'song.json'))).isFile()).toBe(true);
      await rm(join(directory, 'revisions'));
      await rename(join(directory, 'revisions-backup'), join(directory, 'revisions'));
    } else await rm(join(directory, 'runs', run.id, 'score'));
    await fixture.backend.close();
    fixture.options.resolveProvider = async () => { throw new Error('The previous session-only API key is unavailable'); };
    const reopened = await createBackend(fixture.options); backends.push(reopened);
    await reopened.invoke('runs.resume', { projectId, runId: run.id });
    await reopened.waitForRun(run.id);
    const detail = await reopened.invoke('projects.open', { projectId });
    expect(detail.runs[0].status).toBe('completed');
    expect(detail.runs[0].usage.calls).toBe(6); expect(fixture.count()).toBe(6);
    expect(detail.revisions.find(revision => revision.id === detail.runs[0].candidateRevisionId)?.status).toBe('candidate');
    expect(detail.project.currentRevisionId).toBe(fixture.project.project.currentRevisionId);
  });

  it('accepts full-length project constraints separately from the prompt and freezes them for the run', async () => {
    const prompt = 'p'.repeat(8000), constraints = 'c'.repeat(16000);
    let captured: unknown;
    const fixture = await setup(async call => {
      if (call.stage !== 'plan') return;
      captured = call.context;
      await fixture.backend.invoke('projects.update', { projectId: fixture.project.project.id, constraints: 'changed after submission' });
    });
    await fixture.backend.invoke('projects.update', { projectId: fixture.project.project.id, constraints });
    const run = await fixture.backend.invoke('runs.create', { projectId: fixture.project.project.id, profileId: 'local', kind: 'compose', prompt, durationSeconds: 4 });
    await fixture.backend.waitForRun(run.id);
    expect(captured).toMatchObject({ brief: prompt, constraints });
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id });
    expect(detail.runs[0].status).toBe('completed');
    expect(detail.project.constraints).toBe('changed after submission');
  });
});
