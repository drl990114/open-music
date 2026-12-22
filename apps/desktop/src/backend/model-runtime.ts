import { generateText, NoObjectGeneratedError, NoOutputGeneratedError } from 'ai';
import { createLanguageModel, createSdkCompositionModel, type CompositionModel, type ModelSettings } from '@local-score/music-generation/model';
import { AiEditOperationsSchema, applyAiEdit, createEditContext, createScoreSnapshot, documentHash } from '@local-score/score-tools/edits';
import type { ProviderTestResult, ProviderTestTarget, ResolvedProvider, Run } from '../shared/contracts.ts';
import { defaultProviderEndpoint } from '../shared/provider-presets.ts';

function createDesktopLanguageModel(settings: ModelSettings) {
  // A profile with a blank address opts into the official endpoint. Bind its
  // key to that endpoint even with environment overrides or HTTP redirects.
  return createLanguageModel({ ...settings, baseURL: settings.baseURL ?? defaultProviderEndpoint(settings.provider) },
    (input, init) => fetch(input, { ...init, redirect: 'error' }));
}

type ModelOptions = Parameters<typeof createSdkCompositionModel>[0];
type UsageOptions = Pick<ModelOptions, 'usedCalls' | 'maxCalls' | 'onAttempt' | 'onUsage'>;
export type ModelFactory = (provider: ResolvedProvider, options: ModelOptions) => CompositionModel;

export function createRunModel(provider: ResolvedProvider, kind: Run['kind'], usage: UsageOptions,
  create: ModelFactory = (_provider, options) => createSdkCompositionModel(options)) {
  const { models } = provider;
  const composer = createDesktopLanguageModel(models.composer);
  return create(provider, {
    ...usage,
    models: {
      composer,
      planner: kind === 'compose' ? createDesktopLanguageModel(models.planner) : composer,
      reviewer: kind === 'compose' ? createDesktopLanguageModel(models.reviewer) : composer,
    },
    modes: { planner: models.planner.mode, composer: models.composer.mode, reviewer: models.reviewer.mode },
  });
}

export async function testModel({ kind, model: settings }: ProviderTestTarget, editInstructions: string): Promise<ProviderTestResult> {
  const signal = AbortSignal.timeout(20_000);
  try {
    const model = createDesktopLanguageModel(settings);
    if (kind === 'connection') {
      const result = await generateText({ model, prompt: 'Reply with OK.', maxOutputTokens: 64, maxRetries: 0, abortSignal: signal });
      if (!result.text.trim()) return { ok: false, message: '模型未返回文本。' };
      return { ok: true, message: '模型已返回文本。' };
    }
    const snapshot = createScoreSnapshot({ title: 'Model check', artist: '', songId: 0, revisionId: 0, defaultTrack: 0, source: 'file', parts: [{
      partId: 0, name: 'Piano', instrumentId: 0, tuning: [0], strings: 1, frets: 127,
      measures: [{ signature: [4, 4], voices: [{ beats: [{ type: 1, duration: [1, 1], notes: [{ string: 0, fret: 60, velocity: 80 }] }] }] }],
    }] });
    const part = snapshot.identity.entities[0];
    const measure = part.measures[0];
    const scope = { partIds: [part.id], measureIds: [measure.id] };
    const baseHash = documentHash(snapshot.song);
    const adapter = createSdkCompositionModel({ models: { planner: model, composer: model, reviewer: model }, modes: { composer: settings.mode }, maxAttempts: 1, maxCalls: 1, maxOutputTokens: 512 });
    await adapter.generate({ stage: 'repair', schema: AiEditOperationsSchema, signal, instructions: editInstructions,
      context: { request: 'Set the only note’s velocity to 64 using one setVelocity operation.', score: createEditContext(snapshot, scope) },
      validate(value) {
        const [operation] = value.operations;
        if (value.operations.length !== 1 || operation?.type !== 'setVelocity' || operation.noteId !== measure.voices[0].beats[0].notes[0] || operation.velocity !== 64) throw new Error('未返回预期的单音符修改。');
        const edit = applyAiEdit(snapshot, scope, value, { baseRevision: snapshot.editorRevision, baseHash });
        if (edit.snapshot.song.parts[0].measures[0].voices[0].beats[0].notes[0].velocity !== 64) throw new Error('未返回预期的单音符修改。');
      },
    });
    return { ok: true, message: '作曲模型返回了有效的单小节修改。' };
  } catch (error) {
    if (signal.aborted) return { ok: false, message: '模型测试超时，请检查服务后重试。' };
    if (kind === 'score' && (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error) || error instanceof Error && error.message.startsWith('结构或曲谱校验失败:'))) {
      return { ok: false, message: '作曲模型没有按当前输出模式返回有效的修改。请检查该模型的输出模式。' };
    }
    throw error;
  }
}
