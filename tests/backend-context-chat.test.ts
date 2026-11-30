import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createBackend, type Backend, type BackendOptions } from '../apps/desktop/src/backend/index';
import type { ComposerDraft, ResolvedProvider, ScoreContextAttachment, ScoreRevision } from '../apps/desktop/src/shared/contracts';
import type { GenerationCall } from '@local-score/music-generation/model';
import { createEditContext, documentHash } from '@local-score/score-tools/edits';
import { scoreFixture } from './score-fixture';

const directories: string[] = [];
const backends: Backend[] = [];
const settings = { provider: 'openai-compatible' as const, model: 'fixture', baseURL: 'http://127.0.0.1:1/v1', apiKey: 'fixture-only-never-sent-in-context', mode: 'json' as const };
const provider: ResolvedProvider = { profile: { id: 'fixture', name: 'Fixture', provider: settings.provider, model: settings.model, outputMode: 'json', hasKey: true, keyStorage: 'session' }, models: { planner: settings, composer: settings, reviewer: settings } };

async function setup(response: (call: GenerationCall<unknown>) => unknown | Promise<unknown> = () => ({ answer: '这段吉他以四分音符推进，可以用更轻的力度制造呼吸感。' }), song = scoreFixture()) {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-context-')); directories.push(root);
  const calls: Array<Pick<GenerationCall<unknown>, 'stage' | 'instructions' | 'context'>> = [];
  const options: BackendOptions = {
    dataRoot: join(root, 'data'), projectsDirectory: join(root, 'projects'), assetRoot: join(root, 'assets'), emit: () => {}, resolveProvider: async () => provider,
    createModel: (_provider, callbacks) => ({ async generate<T>(call: GenerationCall<T>) {
      calls.push(structuredClone({ stage: call.stage, instructions: call.instructions, context: call.context }));
      await callbacks.onAttempt?.(call.stage);
      const value = call.schema.parse(await response(call as GenerationCall<unknown>));
      call.validate?.(value);
      return value;
    } }),
  };
  const backend = await createBackend(options); backends.push(backend);
  const project = await backend.importFile({ name: 'context-study.json', bytes: new TextEncoder().encode(JSON.stringify(song)) });
  const base = project.revisions[0]!;
  const context = reference(base);
  const input = { projectId: project.project.id, profileId: 'fixture', kind: 'ask' as const, prompt: '解释这一段', baseRevisionId: base.id, context: [context] };
  return { backend, options, project, base, context, input, calls };
}

function reference(base: ScoreRevision, start = 0, end = start): ScoreContextAttachment {
  const part = base.song.parts[0]!;
  const identity = base.identity!.entities[part.partId]!;
  return { id: randomUUID(), revisionId: base.id, documentHash: documentHash(base.song), partId: identity.id,
    measureIds: identity.measures.slice(start, end + 1).map(measure => measure.id), label: part.name, startMeasure: start + 1, endMeasure: end + 1 };
}

afterEach(async () => {
  for (const backend of backends.splice(0)) await backend.close();
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe('score context conversation', () => {
  it('persists attached fragments in drafts and messages, answers without a candidate, and keeps the score untouched', async () => {
    const fixture = await setup();
    const draft: ComposerDraft = { id: randomUUID(), prompt: fixture.input.prompt, kind: 'ask', context: [fixture.context] };
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft });
    await fixture.backend.close();
    const reopened = await createBackend(fixture.options); backends.push(reopened);
    expect((await reopened.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft).toEqual(draft);
    const run = await reopened.invoke('runs.create', { ...fixture.input, draftId: draft.id });
    await reopened.waitForRun(run.id);
    const detail = await reopened.invoke('projects.open', { projectId: fixture.project.project.id });
    expect(detail.runs[0]).toMatchObject({ kind: 'ask', status: 'completed', usage: { calls: 1 } });
    expect(detail.runs[0]?.candidateRevisionId).toBeUndefined();
    expect(detail.revisions).toEqual(fixture.project.revisions);
    expect(detail.project.currentRevisionId).toBe(fixture.base.id);
    expect(detail.messages[0]).toMatchObject({ role: 'user', context: [fixture.context] });
    expect(detail.messages[1]).toMatchObject({ role: 'assistant', text: '这段吉他以四分音符推进，可以用更轻的力度制造呼吸感。' });
    expect(detail.composerDraft).toEqual({ ...draft, prompt: '', context: [] });
    expect(fixture.calls[0]?.context).toMatchObject({ score: { parts: [{ measures: [{ readOnly: true }, { readOnly: true }] }] } });
    expect(JSON.stringify(fixture.calls[0]?.context)).not.toContain(settings.apiKey);
  });

  it('rejects stale, foreign, and misleading ranges before consuming a draft or calling the model', async () => {
    const fixture = await setup();
    const draft: ComposerDraft = { id: randomUUID(), prompt: fixture.input.prompt, kind: 'ask', context: [fixture.context] };
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft });
    for (const context of [
      { ...fixture.context, revisionId: randomUUID() },
      { ...fixture.context, documentHash: 'changed' },
      { ...fixture.context, partId: 'foreign' },
      { ...fixture.context, measureIds: ['foreign'] },
      { ...fixture.context, startMeasure: 2, endMeasure: 2 },
      { ...fixture.context, measureIds: [...fixture.context.measureIds, ...fixture.context.measureIds] },
    ]) await expect(fixture.backend.invoke('runs.create', { ...fixture.input, draftId: draft.id, context: [context] })).rejects.toThrow('上下文');
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id });
    expect(detail.composerDraft).toEqual(draft);
    expect(detail.runs).toEqual([]);
    expect(detail.messages).toEqual([]);
    expect(fixture.calls).toEqual([]);
  });

  it('normalizes labels and limits AI changes to the attached measures even when a wider legacy scope is sent', async () => {
    const fixture = await setup(call => {
      const context = call.context as { score: ReturnType<typeof createEditContext> };
      const noteId = context.score.parts[0]!.measures.find(measure => measure.number === 1)!.identity.voices[0]!.beats[0]!.notes[0]!;
      return { operations: [{ type: 'setFret', noteId, fret: 7 }] };
    });
    const run = await fixture.backend.invoke('runs.create', { ...fixture.input, kind: 'edit', context: [{ ...fixture.context, label: 'Pretend whole score' }], scope: { partIds: [], measureIds: [] } });
    await fixture.backend.waitForRun(run.id);
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id });
    expect(detail.runs[0]?.status).toBe('completed');
    const candidate = detail.revisions.find(revision => revision.id === detail.runs[0]?.candidateRevisionId)!;
    expect(candidate.song.parts[0]!.measures[0]!.voices[0]!.beats[0]!.notes[0]!.fret).toBe(7);
    expect(candidate.changedPassages).toEqual([{ partId: fixture.context.partId, measureIds: fixture.context.measureIds }]);
    const compact = await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id, compact: true });
    expect(compact.revisionSummaries?.find(revision => revision.id === candidate.id)?.changedPassages).toEqual(candidate.changedPassages);
    expect(candidate.song.parts[0]!.measures[1]).toEqual(fixture.base.song.parts[0]!.measures[1]);
    expect(detail.project.currentRevisionId).toBe(fixture.base.id);
    expect(detail.messages[0]?.context?.[0]?.label).toBe(fixture.base.song.parts[0]!.name);
    expect(fixture.calls[0]?.context).toMatchObject({ score: { scope: { partIds: [fixture.context.partId], measureIds: fixture.context.measureIds }, parts: [{ measures: [{ readOnly: false }, { readOnly: true }] }] } });
  });

  it('keeps overlapping changed bar numbers on their respective tracks and groups adjacent bars', async () => {
    const song = scoreFixture();
    song.parts.push({ ...structuredClone(song.parts[0]!), partId: 8, name: 'Second bass' });
    const fixture = await setup(call => {
      const { score } = call.context as { score: ReturnType<typeof createEditContext> };
      return { operations: [score.parts[0]!.measures[0]!, ...score.parts[1]!.measures].map(measure => ({
        type: 'setFret', noteId: measure.identity.voices[0]!.beats[0]!.notes[0]!, fret: 7,
      })) };
    }, song);
    const run = await fixture.backend.invoke('runs.create', { ...fixture.input, kind: 'edit', context: [] });
    await fixture.backend.waitForRun(run.id);
    const detail = await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id });
    const candidate = detail.revisions.find(revision => revision.id === detail.runs[0]?.candidateRevisionId);
    const [first, second] = [fixture.base.identity!.entities[3]!, fixture.base.identity!.entities[8]!];
    expect(candidate?.changedPassages).toEqual([
      { partId: first.id, measureIds: [first.measures[0]!.id] },
      { partId: second.id, measureIds: second.measures.map(measure => measure.id) },
    ]);
    expect(candidate?.changedMeasures).toEqual([0, 1]);
  });

  it('freezes prior conversation for retries and never adds later turns to an already submitted task', async () => {
    let editAttempts = 0;
    const fixture = await setup(call => {
      const request = (call.context as { request: string }).request;
      if (request === '请改第一小节') {
        if (++editAttempts === 1) throw new Error('Fixture temporary response failure');
        const context = call.context as { score: ReturnType<typeof createEditContext> };
        const noteId = context.score.parts[0]!.measures[0]!.identity.voices[0]!.beats[0]!.notes[0]!;
        return { operations: [{ type: 'setFret', noteId, fret: 7 }] };
      }
      return { answer: `回答：${request}` };
    });
    const first = await fixture.backend.invoke<'runs.create'>('runs.create', fixture.input);
    await fixture.backend.waitForRun(first.id);
    const request = await fixture.backend.invoke('runs.request', { projectId: fixture.project.project.id, runId: first.id });
    expect(request?.run.id).toBe(first.id);
    expect(request?.message).toMatchObject({ role: 'user', text: fixture.input.prompt, context: [fixture.context] });
    const edit = await fixture.backend.invoke('runs.create', { ...fixture.input, kind: 'edit', prompt: '请改第一小节' });
    await fixture.backend.waitForRun(edit.id);
    const later = await fixture.backend.invoke('runs.create', { ...fixture.input, prompt: '后来提出的新问题' });
    await fixture.backend.waitForRun(later.id);
    await fixture.backend.invoke('runs.resume', { projectId: fixture.project.project.id, runId: edit.id });
    await fixture.backend.waitForRun(edit.id);
    const edits = fixture.calls.filter(call => (call.context as { request: string }).request === '请改第一小节');
    expect(edits).toHaveLength(2);
    expect(edits[0]?.context).toEqual(edits[1]?.context);
    const history = (edits[0]!.context as { history: Array<{ text: string }> }).history;
    expect(history.map(message => message.text)).toEqual(['解释这一段', '回答：解释这一段']);
    expect((await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id })).runs.find(run => run.id === edit.id)?.status).toBe('completed');
  });

  it('preserves a later draft changed while an accepted request is being prepared', async () => {
    const fixture = await setup();
    const draft: ComposerDraft = { id: randomUUID(), prompt: fixture.input.prompt, kind: 'ask', context: [fixture.context] };
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft });
    const later = { ...draft, context: [reference(fixture.base, 1)] };
    await fixture.backend.invoke('drafts.save', { projectId: fixture.project.project.id, draft: later });
    const run = await fixture.backend.invoke('runs.create', { ...fixture.input, draftId: draft.id });
    await fixture.backend.waitForRun(run.id);
    expect((await fixture.backend.invoke('projects.open', { projectId: fixture.project.project.id })).composerDraft).toEqual(later);
  });
});
