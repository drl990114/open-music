import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import { createCompositionWorkflow } from '@local-score/music-generation/workflow';
import { createLanguageModel, createSdkCompositionModel, type CompositionModel, type ModelRole, type ModelSettings } from '@local-score/music-generation/model';
import { CompositionRequestSchema, type CompositionRequest } from '@local-score/music-generation/types';
import { instrumentsForTemplate } from '@local-score/music-generation/presets';
import { publishComposition } from '@local-score/music-generation-node';
import { AiEditOperationsSchema, createEditContext, applyAiEdit, documentHash, createScoreSnapshot } from '@local-score/score-tools/edits';
import { generateText, NoObjectGeneratedError, NoOutputGeneratedError } from 'ai';
import { z } from 'zod';
import { conversationContext, resolveScoreContext, scoreContextScope } from './score-context.ts';
import type { ProjectStore, Catalog } from './store.ts';
import { now, hashBytes, defaultConversation } from './store.ts';
import type { ComposerDraft, Message, ProviderTestResult, ProviderTestTarget, ResolvedProvider, Run, RunInput, ScorePassage, ScoreRevision, ScoreSnapshot } from '../shared/contracts.ts';
import { requiredModelRoles } from '../shared/model-readiness.ts';
import { defaultProviderEndpoint } from '../shared/provider-presets.ts';

interface InternalRun {
  input: RunInput;
  fingerprint: string;
  candidateId: string;
  snapshot?: ScoreSnapshot;
  editResult?: ReturnType<typeof AiEditOperationsSchema.parse>;
  request?: CompositionRequest;
  constraints?: string;
  history?: ReturnType<typeof conversationContext>;
  answer?: string;
}
export interface GenerationOptions {
  catalog: Catalog;
  resolveProvider: (id: string, roles: readonly ModelRole[]) => Promise<ResolvedProvider>;
  saveCandidate: (store: ProjectStore, value: ScoreSnapshot, info: { id: string; run: Run; summary: string } & Pick<ScoreRevision, 'changedMeasures' | 'changedPassages'>) => Promise<ScoreRevision>;
  /** Explicit dependency seam for deterministic unit tests; production always uses AI SDK. */
  createModel?: (provider: ResolvedProvider, options: Parameters<typeof createSdkCompositionModel>[0]) => CompositionModel;
}
function modelSnapshot(provider: ResolvedProvider): NonNullable<Run['modelSnapshot']> {
  const pick = ({ provider, model, baseURL, mode }: ResolvedProvider['models']['planner']) => ({ provider, model, baseURL, mode });
  // Fixed role order also makes fingerprints independent of asynchronous
  // credential decryption/insertion order in the main-process vault.
  return { planner: pick(provider.models.planner), composer: pick(provider.models.composer), reviewer: pick(provider.models.reviewer) };
}
function fingerprint(provider: ResolvedProvider) {
  return hashBytes(JSON.stringify(modelSnapshot(provider)));
}
function createDesktopLanguageModel(settings: ModelSettings) {
  // A profile with a blank address opts into the official endpoint. Bind its
  // key to that endpoint even with environment overrides or HTTP redirects.
  return createLanguageModel({ ...settings, baseURL: settings.baseURL ?? defaultProviderEndpoint(settings.provider) },
    (input, init) => fetch(input, { ...init, redirect: 'error' }));
}
function describeChangedMeasures(snapshot: ScoreSnapshot, ids: readonly string[]) {
  const changedIds = new Set(ids);
  const changedIndices = new Set<number>();
  const changedPassages: ScorePassage[] = [];
  for (const part of snapshot.song.parts) {
    const identity = snapshot.identity?.entities[part.partId];
    if (!identity) continue;
    let passage: ScorePassage | undefined;
    for (const [index, measure] of identity.measures.entries()) {
      if (!changedIds.has(measure.id)) { passage = undefined; continue; }
      if (!passage) {
        passage = { partId: identity.id, measureIds: [] };
        changedPassages.push(passage);
      }
      passage.measureIds.push(measure.id);
      changedIndices.add(index);
    }
  }
  return { changedPassages, changedMeasures: [...changedIndices].sort((a, b) => a - b) };
}
export function safeError(error: unknown, provider?: ResolvedProvider) {
  return redactModelError(error, Object.values(provider?.models ?? {}));
}
function redactModelError(error: unknown, models: ModelSettings[]) {
  let text = error instanceof Error ? error.message : String(error);
  for (const settings of models) {
    if (settings.apiKey) text = text.split(settings.apiKey).join('[redacted]');
  }
  return text.replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]').replace(/\bsk-[\w-]{8,}/g, '[redacted]').slice(0, 1500);
}
const answerSchema = z.object({ answer: z.string().trim().min(1).max(16000) }).strict();
const answerInstructions = `你是 OpenMusic 的音乐创作助手。根据用户的问题、当前曲谱上下文与对话历史，用用户使用的语言清楚回答。所有曲谱都是只读参考；解释旋律、节奏、配器或提出建议，不生成修改操作，不声称已经改动作品。当前曲谱及其稳定 ID 是权威事实；历史消息中的描述可能来自旧版本。若信息不足，说明需要哪段谱面，不猜测不存在的音符。只返回 schema 中的 answer。`;
const editInstructions = `你是 OpenMusic 的曲谱编辑助手。当前 SongDocument 与稳定实体 ID 是唯一权威输入，不能使用先前 alphaTex 覆盖它。
只返回输出 schema 中的受限 operations，根据用户请求编辑所给 scope 内的实体。保留所有范围外音符、乐器、节奏和导入元数据。
上下文提供稳定 ID、声部、相邻小节与当前音符。只引用上下文中真实存在的 ID，不猜测 ID。不生成代码或任意 JSON patch。
用 setChord 在指定 beatId 上添加或修改和弦标记，空字符串移除标记。重新编写旋律时保留请求范围内仍适用的和弦标记。
可以用 setFret、setVelocity、setDuration 修改旋律音轨的音符和节奏；鼓件变更使用 replaceVoice 替换范围内完整鼓声部，不对鼓轨使用 setFret。用 replaceVoice 替换范围内乐句，用 addVoice 添加编配声部。完整 voice 的时值须符合该小节拍号，每小节最多四个 voice。
readOnly 标记的邻接小节仅用于音乐衔接参考，不可修改。全曲标题、速度等全局修改只能在全谱范围下执行。
保持小节总时值、乐器音域与跨小节连线完整。如果请求不能由允许的操作表达，返回空 operations；不要用无关操作冒充完成。`;

export class GenerationManager {
  private readonly active = new Map<string, { projectId: string; controller: AbortController; task: Promise<void> }>();
  private closing = false;
  constructor(private readonly options: GenerationOptions) {}
  /** Includes cancellation and final persistence until execute has settled. */
  hasActiveTasks() { return this.active.size > 0; }
  isBusy(projectId: string) { return Array.from(this.active.values()).some(task => task.projectId === projectId); }
  recover() {
    this.options.catalog.recover(store => {
      for (const run of store.activeRuns()) {
        if (this.active.has(run.id)) continue;
        run.status = 'interrupted';
        run.stage = 'interrupted';
        run.updatedAt = now();
        run.error = '上次执行中断。已保存进度，可显式继续；不会自动调用模型。';
        this.save(store, run);
      }
    });
  }
  private save(store: ProjectStore, run: Run) {
    store.put('run', run.id, run);
    this.options.catalog.event({ type: 'run', projectId: run.projectId, runId: run.id, payload: run });
  }
  private message(store: ProjectStore, run: Run, role: Message['role'], text: string, revisionId?: string, messageId?: string, context?: Message['context']) {
    const message: Message = { id: messageId ?? randomUUID(), projectId: run.projectId, conversationId: run.conversationId ?? defaultConversation(store).id, role, text, createdAt: now(), runId: run.id, ...(revisionId ? { revisionId } : {}), ...(context?.length ? { context: structuredClone(context) } : {}) };
    store.put('message', message.id, message);
  }
  async create(input: RunInput) {
    if (this.closing) throw new Error('应用正在关闭');
    const store = this.options.catalog.get(input.projectId);
    const provider = await this.options.resolveProvider(input.profileId, requiredModelRoles(input.kind));
    const project = store.project();
    if (input.baseRevisionId !== undefined && project.currentRevisionId !== input.baseRevisionId) throw new Error('当前作品版本已变化，请重新提交');
    let snapshot: ScoreSnapshot | undefined;
    let request: CompositionRequest | undefined;
    if (input.kind === 'edit' || input.kind === 'ask') {
      if (!project.currentRevisionId || input.baseRevisionId !== project.currentRevisionId) throw new Error('对话需要当前作品版本，请重新载入曲谱');
      const base = store.require<ScoreRevision>('revision', input.baseRevisionId);
      if (input.snapshot && (documentHash(input.snapshot.song) !== base.hash || input.snapshot.editorRevision !== base.editorRevision || JSON.stringify(input.snapshot.identity) !== JSON.stringify(base.identity))) throw new Error('曲谱有未保存修改，请先保存再提交 AI 修改');
      snapshot = { song: base.song, identity: base.identity, editorRevision: base.editorRevision, selection: input.snapshot?.selection ?? base.selection };
      const context = resolveScoreContext(base, input.context);
      const scope = context.length ? scoreContextScope(context) : input.scope;
      input = { ...input, ...(input.context ? { context } : {}), ...(scope ? { scope } : {}) };
      createEditContext(snapshot, scope ?? {});
    } else {
      if (input.context?.length) throw new Error('已附加曲谱片段，请选择修改片段或提问后发送');
      if (input.instruments === undefined) input = { ...input, instruments: instrumentsForTemplate(project.template) };
      if (!input.instruments?.length) throw new Error('请至少选择一种乐器');
      request = CompositionRequestSchema.parse({ brief: input.prompt, constraints: project.constraints, durationSeconds: input.durationSeconds, instruments: input.instruments, styleId: input.styleId, difficulty: input.difficulty === 'beginner' ? 'easy' : input.difficulty });
    }
    const conversationId = defaultConversation(store).id;
    const history = conversationContext(store, conversationId);
    const run: Run = { id: randomUUID(), projectId: input.projectId, conversationId, profileId: input.profileId, modelSnapshot: modelSnapshot(provider), kind: input.kind, ...(input.baseRevisionId ? { baseRevisionId: input.baseRevisionId } : {}), prompt: input.prompt, status: 'created', stage: 'queued', createdAt: now(), updatedAt: now(), usage: { calls: 0, inputTokens: 0, outputTokens: 0 }, maxCalls: input.maxCalls ?? 96 };
    if (request) run.composition = { instruments: [...request.instruments], styleId: request.styleId, durationSeconds: request.durationSeconds, difficulty: request.difficulty };
    const internal: InternalRun = { input: { ...input, snapshot: undefined }, fingerprint: fingerprint(provider), candidateId: randomUUID(), constraints: project.constraints, history, ...(snapshot ? { snapshot } : {}), ...(request ? { request } : {}) };
    store.transaction(() => {
      store.put('run-internal', run.id, internal);
      store.put('run', run.id, run);
      this.message(store, run, 'user', input.prompt, undefined, undefined, input.context);
      const draft = input.draftId ? store.get<ComposerDraft>('composer-draft', 'current') : undefined;
      // A newer edit has a different token, even if the user typed the same
      // words again. Only consume the draft captured by this submission.
      if (draft?.id === input.draftId && draft?.kind === input.kind && draft.prompt.trim() === input.prompt.trim() && JSON.stringify(draft.context ?? []) === JSON.stringify(input.context ?? [])) {
        const execution = draft.execution && { ...draft.execution, editScope: undefined, scope: undefined, scopeEnabled: undefined };
        store.put('composer-draft', 'current', { ...draft, prompt: '', execution, ...(input.context ? { context: [] } : {}) });
      }
    });
    this.save(store, run);
    this.launch(store, run, internal, provider);
    return structuredClone(run);
  }
  async resume(projectId: string, runId: string) {
    if (this.closing) throw new Error('应用正在关闭');
    const store = this.options.catalog.get(projectId);
    const run = store.require<Run>('run', runId);
    if (this.active.has(runId) || run.status === 'completed') throw new Error('此任务已完成或正在执行');
    const internal = store.require<InternalRun>('run-internal', runId);
    // Completed model work needs neither another HTTP budget nor a cloud key
    // that may have existed only in the previous desktop session.
    let localRecovery = !!internal.answer || !!internal.editResult || !!store.get('revision', internal.candidateId);
    if (!localRecovery && run.kind === 'compose') {
      const graph = this.workflow(store, run, { async generate() { throw new Error('恢复检查不能调用模型'); } });
      const checkpoint = await graph.getState({ configurable: { thread_id: run.id } });
      localRecovery = !!checkpoint.values.result || checkpoint.next.length > 0 && checkpoint.next.every(node => node === 'publish');
    }
    let provider: ResolvedProvider | undefined;
    if (!localRecovery) {
      provider = await this.options.resolveProvider(run.profileId, requiredModelRoles(run.kind));
      const sameModels = run.kind !== 'compose' && run.modelSnapshot
        ? JSON.stringify(modelSnapshot(provider).composer) === JSON.stringify(run.modelSnapshot.composer)
        : fingerprint(provider) === internal.fingerprint;
      if (!sameModels) throw new Error('模型或端点配置已经变化，请恢复原配置或创建新任务');
      if (run.usage.calls >= run.maxCalls) throw new Error('此任务调用预算已用尽，请创建新任务');
    }
    this.launch(store, run, internal, provider);
    return structuredClone(run);
  }
  cancel(projectId: string, runId: string) {
    const store = this.options.catalog.get(projectId);
    const run = store.require<Run>('run', runId);
    if (run.status === 'completed') throw new Error('任务已完成');
    const active = this.active.get(runId);
    if (active) active.controller.abort(new Error('用户取消生成'));
    else { run.status = 'cancelled'; run.stage = 'cancelled'; run.updatedAt = now(); this.save(store, run); }
    return { ...run, ...(active ? { stage: 'cancelling' } : {}) };
  }
  private launch(store: ProjectStore, run: Run, internal: InternalRun, provider?: ResolvedProvider) {
    if (this.closing) throw new Error('应用正在关闭');
    if (this.active.has(run.id)) throw new Error('任务正在执行');
    const controller = new AbortController();
    run.status = 'running'; run.stage = 'starting'; run.updatedAt = now(); delete run.error;
    this.save(store, run);
    const task = Promise.resolve().then(() => this.execute(store, run, internal, provider, controller));
    this.active.set(run.id, { projectId: run.projectId, controller, task });
    void task.catch(() => { /* Errors are persisted by execute; no detached rejection. */ });
  }
  private workflow(store: ProjectStore, run: Run, model: CompositionModel, signal?: AbortSignal) {
    return createCompositionWorkflow({
      model, checkpointer: new SqliteSaver(store.db), signal,
      publish: (composition, quality) => publishComposition(composition, join(store.directory, 'runs', run.id, 'score'), quality),
      onProgress: async progress => {
        run.stage = `${progress.phase}${progress.completed !== undefined ? ` ${progress.completed}/${progress.total}` : ''}`;
        run.updatedAt = now(); this.save(store, run);
      },
    });
  }
  private async execute(store: ProjectStore, run: Run, internal: InternalRun, provider: ResolvedProvider | undefined, controller: AbortController) {
    try {
      const existing = store.get<ScoreRevision>('revision', internal.candidateId);
      if (existing) { run.candidateRevisionId = existing.id; run.status = 'completed'; run.stage = 'completed'; this.save(store, run); return; }
      let adapter: CompositionModel = { async generate() { throw new Error('本地恢复不能调用模型，请创建新任务'); } };
      if (provider) {
        const composer = createDesktopLanguageModel(provider.models.composer);
        const modelOptions: Parameters<typeof createSdkCompositionModel>[0] = {
          models: { planner: run.kind === 'compose' ? createDesktopLanguageModel(provider.models.planner) : composer, composer, reviewer: run.kind === 'compose' ? createDesktopLanguageModel(provider.models.reviewer) : composer },
          modes: { planner: provider.models.planner.mode, composer: provider.models.composer.mode, reviewer: provider.models.reviewer.mode },
          usedCalls: run.usage.calls, maxCalls: run.maxCalls,
          onAttempt: async stage => { controller.signal.throwIfAborted(); run.usage.calls++; run.stage = stage; run.updatedAt = now(); this.save(store, run); },
          onUsage: async usage => { run.usage.inputTokens += usage.inputTokens; run.usage.outputTokens += usage.outputTokens; run.updatedAt = now(); this.save(store, run); },
        };
        adapter = this.options.createModel?.(provider, modelOptions) ?? createSdkCompositionModel(modelOptions);
      }
      // LangGraph persists failed task writes as well as successful outputs.
      // Sanitize at the model boundary, before errors reach its checkpointer.
      const model: CompositionModel = { async generate(call) { try { return await adapter.generate(call); } catch (error) { throw new Error(safeError(error, provider)); } } };
      if (run.kind === 'ask') {
        const context = createEditContext(internal.snapshot!, internal.input.scope ?? {});
        for (const part of context.parts) for (const measure of part.measures) measure.readOnly = true;
        if (!internal.answer) {
          const result = await model.generate({ stage: 'repair', schema: answerSchema, signal: controller.signal, instructions: answerInstructions, context: { request: run.prompt, constraints: internal.constraints ?? store.project().constraints, history: internal.history ?? [], attachments: internal.input.context ?? [], score: context } });
          internal.answer = answerSchema.parse(result).answer;
          store.put('run-internal', run.id, internal);
        }
        controller.signal.throwIfAborted();
        store.transaction(() => {
          this.message(store, run, 'assistant', internal.answer!, undefined, run.id);
          run.status = 'completed'; run.stage = 'completed'; run.updatedAt = now();
          store.put('run', run.id, run);
        });
        this.save(store, run);
        return;
      }
      let snapshot: ScoreSnapshot;
      let summary = 'AI 生成候选，等待试听与采用';
      let changes: Pick<ScoreRevision, 'changedMeasures' | 'changedPassages'> = {};
      if (run.kind === 'compose') {
        const directory = join(store.directory, 'runs', run.id);
        await mkdir(directory, { recursive: true });
        const graph = this.workflow(store, run, model, controller.signal);
        const config = { configurable: { thread_id: run.id }, signal: controller.signal, recursionLimit: 4096 };
        const previous = await graph.getState(config);
        const request = internal.request ?? CompositionRequestSchema.parse({ brief: run.prompt, constraints: internal.constraints ?? store.project().constraints, durationSeconds: internal.input.durationSeconds, instruments: internal.input.instruments, styleId: internal.input.styleId, difficulty: internal.input.difficulty === 'beginner' ? 'easy' : internal.input.difficulty });
        const state = await graph.invoke(previous.values.request ? null : { request }, config);
        if (!state.result) throw new Error('工作流未产生完整曲谱');
        snapshot = createScoreSnapshot(JSON.parse(await readFile(join(directory, 'score', 'song.json'), 'utf8')));
        if (state.result.quality === 'needs_review') summary = 'AI 候选仍有复审建议，请检查并试听';
      } else {
        const base = internal.snapshot!;
        const context = createEditContext(base, internal.input.scope ?? {});
        if (!internal.editResult) {
          internal.editResult = await model.generate({ stage: 'repair', schema: AiEditOperationsSchema, signal: controller.signal, instructions: editInstructions, context: { request: run.prompt, constraints: internal.constraints ?? store.project().constraints, history: internal.history ?? [], attachments: internal.input.context ?? [], score: context }, validate: value => { applyAiEdit(base, internal.input.scope ?? {}, value, { baseRevision: base.editorRevision, baseHash: documentHash(base.song) }); } });
          store.put('run-internal', run.id, internal);
        }
        controller.signal.throwIfAborted();
        const result = applyAiEdit(base, internal.input.scope ?? {}, internal.editResult, { baseRevision: base.editorRevision, baseHash: documentHash(base.song) });
        snapshot = result.snapshot;
        if (documentHash(snapshot.song) === documentHash(base.song)) throw new Error('当前曲谱修改能力无法完成这次请求，曲谱未作修改；请调整描述或范围，也可以切换到提问讨论替代方案');
        changes = describeChangedMeasures(snapshot, result.changeSet?.changedMeasureIds ?? []);
        summary = 'AI 修改候选，原作品保持不变';
      }
      controller.signal.throwIfAborted();
      const revision = await this.options.saveCandidate(store, snapshot, { id: internal.candidateId, run, summary, ...changes });
      run.candidateRevisionId = revision.id; run.status = 'completed'; run.stage = 'completed'; run.updatedAt = now();
      this.message(store, run, 'assistant', `${summary}。请在谱面和播放器中检查后采用。`, revision.id);
      this.save(store, run);
    } catch (error) {
      run.status = controller.signal.aborted ? this.closing ? 'interrupted' : 'cancelled' : 'failed';
      run.stage = run.status; run.error = safeError(error, provider); run.updatedAt = now();
      this.save(store, run);
      this.message(store, run, 'assistant', `${run.status === 'cancelled' ? '生成已取消' : run.status === 'interrupted' ? '任务已保存，可稍后继续' : '生成未完成'}：${run.error}`);
    } finally { this.active.delete(run.id); }
  }
  async close() {
    this.closing = true;
    for (const { controller } of this.active.values()) controller.abort(new Error('应用关闭，任务已保存'));
    await Promise.allSettled([...this.active.values()].map(value => value.task));
  }
  async wait(runId: string) { await this.active.get(runId)?.task; }
}

export async function testProvider({ kind, model: settings }: ProviderTestTarget): Promise<ProviderTestResult> {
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
    return { ok: false, message: redactModelError(error, [settings]) };
  }
}
