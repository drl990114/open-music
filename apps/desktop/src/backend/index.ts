import { lstat, readFile, realpath, stat, mkdir, rm } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute, extname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { validateSong } from '@local-score/importers';
import { importGuitarPro } from '@local-score/importers/guitar-pro';
import { importYue2Abc } from '@local-score/importers/yue2-abc';
import { validateDocumentIdentity } from '@local-score/engine';
import type { RawPart, SongDocument } from '@local-score/engine/model';
import { createScoreSnapshot, documentHash } from '@local-score/score-tools/edits';
import { exportScore, renderScoreWav } from '@local-score/score-tools/exporter';
import { defaultSoundfont } from '@local-score/player-ui/soundfonts';
import { defaultTrackSoundfonts } from '@local-score/player-ui/track-soundfonts';
import { Catalog, ProjectStore, atomicFile, now, hashBytes, artifactFilename, type WelcomeSeed } from './store.ts';
import { GenerationManager, testProvider, type GenerationOptions } from './generation.ts';
import { MusicManager, musicScoreRevisionRecord, testMusicService } from './music.ts';
import type { ApiMap, ApiMethod, AppEvent, Artifact, ArtifactFileInfo, ComposerDraft, Conversation, ExportFormat, Message, MixSettings, Project, ProjectDetail, ResolvedMusicService, Run, RunInput, ScoreRevision, ScoreRevisionSummary, ScoreSnapshot, TemplateId, WorkspacePage } from '../shared/contracts.ts';
import { SCORE_IMPORT_EXTENSIONS } from '../shared/file-formats.ts';
import { MUSIC_LYRICS_MAX_LENGTH, MUSIC_STYLE_MAX_LENGTH, normalizeMusicServiceURL } from '../shared/music-service.ts';
import { createWelcomeScore, WELCOME_SCORE_ID, WELCOME_SCORE_TITLE } from './welcome-score.ts';
import { createWavCredits } from './wav-credits.ts';
import { isMusicStyleId } from '@local-score/music-generation/presets';

export interface BackendOptions {
  dataRoot: string;
  assetRoot: string;
  projectsDirectory: string;
  emit: (event: AppEvent) => void;
  resolveProvider: GenerationOptions['resolveProvider'];
  resolveMusicService?: () => Promise<ResolvedMusicService>;
  musicFetch?: typeof fetch;
  musicPollIntervalMs?: number;
  createModel?: GenerationOptions['createModel'];
  /** Desktop moves a validated project package to the OS trash; never rm. */
  trashProject?: (directory: string) => Promise<void>;
}
const uuid = z.string().uuid();
const projectInput = z.object({ projectId: uuid });
const pageCursor = z.string().regex(/^[1-9]\d{0,15}$/).optional()
  .refine(value => value === undefined || Number.isSafeInteger(Number(value)), '分页游标无效');
const pageLimit = z.number().int().min(1).max(100).default(20);
const musicPageInput = projectInput.extend({ cursor: pageCursor, limit: pageLimit }).strict();
const musicRunInput = projectInput.extend({
  requestId: uuid,
  baseURL: z.string().transform(normalizeMusicServiceURL),
  style: z.string().trim().min(1).max(MUSIC_STYLE_MAX_LENGTH),
  lyrics: z.string().trim().min(1).max(MUSIC_LYRICS_MAX_LENGTH),
}).strict();
const musicRunIdentifier = projectInput.extend({ runId: uuid }).strict();
const musicAssetIdentifier = projectInput.extend({ assetId: uuid }).strict();
const lyricTime = z.number().int().nonnegative().optional();
const musicLyricLine = z.object({
  text: z.string().max(MUSIC_LYRICS_MAX_LENGTH).refine(text => !!text.trim() && !/[\r\n]/u.test(text)),
  startMs: lyricTime,
  endMs: lyricTime,
}).strict();
const musicLyricsSaveInput = musicAssetIdentifier.extend({
  lines: z.array(musicLyricLine).max(1_000).refine(lines =>
    lines.reduce((length, line) => length + line.text.length, 0) <= MUSIC_LYRICS_MAX_LENGTH),
}).strict();
const title = z.string().trim().min(1).max(160);
const snapshotSchema = z.object({ song: z.unknown(), identity: z.unknown().optional(), editorRevision: z.number().int().min(0), selection: z.unknown().optional() });
const styleIdSchema = z.string().refine(isMusicStyleId, '请选择支持的音乐风格；自定义风格可写在描述中');
const instrumentsSchema = z.array(z.string().trim().min(1).max(100)).max(16).refine(names => new Set(names).size === names.length, '不能重复选择同一种乐器');
const contextAttachmentSchema = z.object({ id: uuid, revisionId: uuid, documentHash: z.string().min(1).max(128), partId: z.string().min(1).max(200), measureIds: z.array(z.string().min(1).max(200)).min(1).max(1024), label: z.string().min(1).max(200), startMeasure: z.number().int().min(1), endMeasure: z.number().int().min(1) }).strict();
const contextAttachmentsSchema = z.array(contextAttachmentSchema).max(8).refine(items => new Set(items.map(item => item.id)).size === items.length, '上下文片段不能重复');
const composerDraftSchema = z.object({ id: uuid, prompt: z.string().max(16000), kind: z.enum(['compose', 'edit', 'ask']), version: z.literal(2).optional(), context: contextAttachmentsSchema.optional(), execution: z.object({ profileId: z.string().min(1).max(160).optional(), durationSeconds: z.number(), difficulty: z.enum(['beginner', 'intermediate', 'advanced']), maxCalls: z.number(), instruments: instrumentsSchema.optional(), styleId: styleIdSchema.optional(), editScope: z.enum(['passages', 'whole']).optional(), scopeEnabled: z.boolean().optional(), scope: z.object({ partId: z.string().min(1).max(200), measureIds: z.array(z.string().min(1).max(200)).max(75000) }).strict().optional() }).strict().optional() }).strict();
const pageInput = projectInput.extend({ collection: z.enum(['revisions', 'candidates', 'messages', 'runs', 'artifacts']), cursor: pageCursor, limit: pageLimit, query: z.string().max(200).optional(), source: z.enum(['all', 'manual', 'ai', 'import', 'restore', 'generation', 'ai-edit', 'song']).optional(), format: z.enum(['all', 'json', 'gp', 'mid', 'wav']).optional() });
const revisionProjection = "json_set(json_remove(value,'$.song','$.identity','$.selection','$.editorRevision'),'$.overview',json_object('tracks',json_array_length(value,'$.song.parts'),'measures',(SELECT MAX(json_array_length(part.value,'$.measures')) FROM json_each(records.value,'$.song.parts') AS part)))";
const runInput = z.object({ projectId: uuid, profileId: z.string().min(1).max(160), kind: z.enum(['compose', 'edit', 'ask']), prompt: z.string().trim().min(1).max(8000), draftId: uuid.optional(), context: contextAttachmentsSchema.optional(), baseRevisionId: uuid.optional(), snapshot: snapshotSchema.optional(), scope: z.object({ partIds: z.array(z.string().max(200)).max(25), measureIds: z.array(z.string().max(200)).max(75000) }).optional(), durationSeconds: z.number().min(2).max(1200).optional(), instruments: instrumentsSchema.refine(names => names.length > 0, '请至少选择一种乐器').optional(), styleId: styleIdSchema.optional(), difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(), maxCalls: z.number().int().min(1).max(4096).optional() });
const soundfontSchema = z.object({ name: z.string().min(1).max(160), sf2Url: z.string().max(2000), gain: z.number().min(0).max(4).optional(), bank: z.number().int().min(0).max(16383).optional(), program: z.number().int().min(0).max(127).optional(), sha256: z.string().regex(/^[a-f0-9]{64}$/).optional() });
const mixSchema = z.object({ tracks: z.array(z.object({ partId: z.number().int(), volume: z.number().min(0).max(127), muted: z.boolean(), solo: z.boolean() })).max(25), soundfont: soundfontSchema.optional(), trackSoundfonts: z.record(z.string(), soundfontSchema).optional() });

export function normalizeSnapshot(value: unknown): ScoreSnapshot {
  const input = snapshotSchema.parse(value);
  const song = validateSong(input.song);
  const snapshot = createScoreSnapshot(song, input.editorRevision);
  if (input.identity !== undefined) {
    validateDocumentIdentity(input.identity as ScoreSnapshot['identity'] & object, song);
    snapshot.identity = structuredClone(input.identity) as NonNullable<ScoreSnapshot['identity']>;
  }
  if (input.selection !== undefined) {
    snapshot.selection = z.object({ partId: z.number().int(), measure: z.number().int().min(0), voice: z.number().int().min(0), beat: z.number().int().min(0), string: z.number().min(0).max(15).refine(value => Number.isInteger(value * 2), '弦位必须是整格或鼓谱半格'), note: z.number().int().min(0).optional() }).parse(input.selection);
  }
  return snapshot;
}
export function templateScore(template: TemplateId, name: string): SongDocument {
  const instruments = template === 'piano' ? [{ name: '钢琴', program: 0, tuning: [0] }] : template === 'guitar' ? [{ name: '吉他', program: 24, tuning: [64, 59, 55, 50, 45, 40] }] : [{ name: '主音吉他', program: 29, tuning: [64, 59, 55, 50, 45, 40] }, { name: '节奏吉他', program: 27, tuning: [64, 59, 55, 50, 45, 40] }, { name: '贝斯', program: 33, tuning: [43, 38, 33, 28] }, { name: '鼓', program: 1024, tuning: [0, 0, 0, 0, 0, 0] }];
  const parts: RawPart[] = instruments.map((instrument, partId) => ({ partId, name: instrument.name, instrumentId: instrument.program, strings: instrument.tuning.length, tuning: instrument.tuning, frets: instrument.tuning.length === 1 ? 127 : 36, automations: { tempo: [{ bpm: 100, type: 1, measure: 0, position: 0 }] }, measures: Array.from({ length: 4 }, () => ({ signature: [4, 4], voices: [{ beats: [{ type: 1, duration: [1, 1], rest: true, notes: [{ rest: true }] }] }] })) }));
  return validateSong({ title: name, artist: '', songId: 0, revisionId: 0, defaultTrack: 0, source: 'file', parts });
}

export async function createBackend(options: BackendOptions) {
  const catalog = await Catalog.create(options.dataRoot, options.projectsDirectory, options.emit);
  let closed = false;
  let welcomeTask: Promise<ProjectDetail | null> | undefined;
  let welcomeTaskExplicit = false;
  const activeExports = new Set<{ controller: AbortController; task: Promise<Artifact> }>();
  const operations = new Set<Promise<unknown>>();
  let deletion: Promise<void> | undefined;
  const deletingMessage = '正在删除作品，请完成后再操作';
  function operate<T>(work: () => T | Promise<T>): Promise<T> {
    if (closed) return Promise.reject(new Error('后端已关闭'));
    if (deletion) return Promise.reject(new Error(deletingMessage));
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    operations.add(pending);
    const complete = () => { operations.delete(pending); finish(); };
    // Register before entering synchronous callbacks, but start accepted work
    // immediately so a subsequent close drains it rather than rejecting it.
    try { return Promise.resolve(work()).finally(complete); }
    catch (error) { complete(); return Promise.reject(error); }
  }
  function page(store: ProjectStore, input: z.infer<typeof pageInput>): WorkspacePage {
    const { collection, cursor, limit, query, source, format } = input;
    const where: string[] = [];
    const parameters: string[] = [];
    if (collection === 'revisions' || collection === 'candidates') {
      where.push("json_extract(value,'$.status')=?"); parameters.push(collection === 'candidates' ? 'candidate' : 'accepted');
      if (source && source !== 'all') {
        if (source === 'ai') where.push("json_extract(value,'$.source') IN ('generation','ai-edit')");
        else { where.push("json_extract(value,'$.source')=?"); parameters.push(source); }
      }
      if (query?.trim()) {
        where.push("revision_matches_query(json_extract(value,'$.summary'), json_extract(value,'$.source'), ?) = 1");
        parameters.push(query.trim());
      }
      const result = store.page<ScoreRevisionSummary>('revision', { before: cursor ? Number(cursor) : undefined, limit, where: where.join(' AND '), parameters, projection: revisionProjection });
      return { [collection]: result.items, ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}) };
    }
    if (collection === 'artifacts') {
      if (format && format !== 'all') { where.push("json_extract(value,'$.format')=?"); parameters.push(format); }
      if (query?.trim()) { where.push("instr(lower(json_extract(value,'$.name')),lower(?))>0"); parameters.push(query.trim()); }
    }
    const kind = { messages: 'message', runs: 'run', artifacts: 'artifact' }[collection];
    const result = store.page<Message | Run | Artifact>(kind, { before: cursor ? Number(cursor) : undefined, limit, where: where.join(' AND '), parameters });
    return { [collection]: collection === 'messages' ? result.items.reverse() : result.items, ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}) };
  }
  function detail(store: ProjectStore, compact = false): ProjectDetail {
    const composerDraft = store.get<ComposerDraft>('composer-draft', 'current');
    const recording = music.defaultRecording(store);
    const optional = { ...(composerDraft ? { composerDraft } : {}), ...(recording ? { recording } : {}) };
    if (compact) {
      const project = store.project();
      const pages = Object.fromEntries((['revisions', 'candidates', 'messages', 'runs', 'artifacts'] as const).map(collection => [collection, page(store, { projectId: project.id, collection, limit: 20 })]));
      const current = project.currentRevisionId ? store.get<ScoreRevision>('revision', project.currentRevisionId) : undefined;
      const activeRuns = (store.db.prepare("SELECT value FROM records WHERE kind='run' AND json_extract(value,'$.status') IN ('running','created') ORDER BY rowid DESC").all() as Array<{ value: string }>).map(row => JSON.parse(row.value) as Run);
      const runs = [...new Map([...(pages.runs.runs ?? []), ...activeRuns].map(run => [run.id, run])).values()];
      return { project, revisions: current ? [current] : [], revisionSummaries: [...(pages.revisions.revisions ?? []), ...(pages.candidates.candidates ?? [])], messages: pages.messages.messages ?? [], runs, artifacts: pages.artifacts.artifacts ?? [], pages: Object.fromEntries(Object.entries(pages).map(([key, value]) => [key, { ...(value.nextCursor ? { nextCursor: value.nextCursor } : {}) }])), conversations: store.list<Conversation>('conversation'), ...optional };
    }
    return { project: store.project(), revisions: store.list<ScoreRevision>('revision').reverse(), messages: store.list<Message>('message'), runs: store.list<Run>('run').reverse(), artifacts: store.list<Artifact>('artifact').reverse(), conversations: store.list<Conversation>('conversation'), ...optional };
  }
  async function updateProject(store: ProjectStore, update: Partial<Project>) {
    const project = { ...store.project(), ...update, updatedAt: now() };
    store.put('project', 'current', project);
    // SQLite is authoritative. project.json is a discoverable, rebuildable
    // manifest; a failed cache sync must not report a committed revision as
    // rejected and leave the renderer stuck on its former CAS base.
    try { await atomicFile(join(store.directory, 'project.json'), JSON.stringify(project, null, 2)); }
    catch {
      catalog.event({ type: 'backend', projectId: project.id, payload: { status: 'project-manifest-warning', message: '作品已保存到数据库，但 project.json 清单同步失败。请检查项目目录写权限；修复后再次保存会重建清单。' } });
    }
    catalog.event({ type: 'project', projectId: project.id, payload: project });
    return project;
  }
  async function writeRevision(store: ProjectStore, snapshot: ScoreSnapshot, info: Pick<ScoreRevision, 'source' | 'status' | 'summary' | 'parentId' | 'runId' | 'musicRunId' | 'changedMeasures' | 'changedPassages'> & { id?: string }, compareCurrent = false, previousDefaultTitle?: string) {
    const checked = normalizeSnapshot(snapshot);
    const revision: ScoreRevision = { ...checked, id: info.id ?? randomUUID(), projectId: store.project().id, createdAt: now(), hash: documentHash(checked.song), ...info };
    if (info.source === 'ai-edit' && info.parentId) {
      const parent = store.db.prepare("SELECT json_extract(value,'$.musicRunId') AS musicRunId FROM records WHERE kind='revision' AND id=?").get(info.parentId) as { musicRunId: string | null } | undefined;
      if (parent?.musicRunId) revision.musicRunId = parent.musicRunId;
    }
    await atomicFile(join(store.directory, 'revisions', `${revision.id}.json`), JSON.stringify(revision));
    store.transaction(() => {
      if (compareCurrent) currentMatches(store, info.parentId);
      store.put('revision', revision.id, revision);
      if (info.source === 'song' && info.musicRunId) store.put(musicScoreRevisionRecord, info.musicRunId, revision.id);
      if (revision.status === 'accepted') {
        const project = store.project();
        const title = project.title === previousDefaultTitle ? revision.song.title : project.title;
        store.put('project', 'current', { ...project, title, currentRevisionId: revision.id, updatedAt: now() });
      }
    });
    if (info.source === 'song' && info.musicRunId) {
      catalog.event({ type: 'music', projectId: revision.projectId, runId: info.musicRunId, payload: { scoreRevisionId: revision.id } });
    }
    await updateProject(store, {});
    return revision;
  }
  const generations = new GenerationManager({ catalog, resolveProvider: options.resolveProvider, createModel: options.createModel, saveCandidate: (store, snapshot, { run, ...info }) => writeRevision(store, snapshot, { ...info, source: run.kind === 'compose' ? 'generation' : 'ai-edit', status: 'candidate', parentId: run.baseRevisionId, runId: run.id }) });
  generations.recover();
  const music = new MusicManager({
    resolveService: options.resolveMusicService ?? (async () => { throw new Error('请先在设置中配置成歌服务'); }),
    fetch: options.musicFetch,
    pollIntervalMs: options.musicPollIntervalMs,
    emit: (_store, run, recordingChanged) => catalog.event({
      type: 'music', projectId: run.projectId, runId: run.id, payload: { status: run.status, ...(recordingChanged ? { recordingChanged: true } : {}) },
    }),
  });
  const scoreConversions = new Map<string, Promise<ScoreRevision>>();
  function scoreFromSong(store: ProjectStore, runId: string): Promise<ScoreRevision> {
    const run = music.get(store, runId);
    if (run.scoreRevisionId) return Promise.resolve(store.require<ScoreRevision>('revision', run.scoreRevisionId));
    const key = `${run.projectId}/${run.id}`;
    const pending = scoreConversions.get(key);
    if (pending) return pending;
    const project = store.project();
    const conversion = music.scoreBytes(store, run).then(bytes => {
      const song = importYue2Abc(bytes, project.title);
      return writeRevision(store, createScoreSnapshot(song), {
        source: 'song', status: 'candidate', summary: 'YuE2 歌曲旋律与和弦',
        parentId: project.currentRevisionId, musicRunId: run.id,
      });
    }).finally(() => scoreConversions.delete(key));
    scoreConversions.set(key, conversion);
    return conversion;
  }
  function welcomeSnapshot() {
    const snapshot = createScoreSnapshot(createWelcomeScore());
    const parts = [...snapshot.song.parts].sort((a, b) => Number(b.partId === snapshot.song.defaultTrack) - Number(a.partId === snapshot.song.defaultTrack));
    findSelection: for (const part of parts) for (const [measure, bar] of part.measures.entries()) for (const [voice, lane] of bar.voices.entries()) for (const [beat, event] of lane.beats.entries()) {
      if (event.rest) continue;
      const note = event.notes.findIndex(value => !value.rest && Number.isFinite(value.fret));
      if (note >= 0) { snapshot.selection = { partId: part.partId, measure, voice, beat, string: event.notes[note].string ?? 0, note }; break findSelection; }
    }
    return snapshot;
  }
  async function refreshWelcomeArrangement(store: ProjectStore, seed: WelcomeSeed) {
    const snapshot = welcomeSnapshot();
    const hash = documentHash(snapshot.song);
    const original = store.require<ScoreRevision>('revision', seed.revisionId);
    const parentId = store.project().currentRevisionId;
    const current = parentId ? store.require<ScoreRevision>('revision', parentId) : undefined;
    if (original.hash === hash || current?.hash === hash) return;
    // Stable across crashes and retries, including an update the user discarded
    // or a previous arrangement they deliberately restored from history.
    const digest = hashBytes(`${WELCOME_SCORE_ID}:${store.project().id}:${hash}`);
    const id = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
    const previous = store.get<ScoreRevision>('revision', id);
    if (previous) {
      if (previous.hash !== hash) throw new Error('示范曲更新版本不匹配，已保留当前曲谱。');
      return;
    }
    const baseline = current ? store.get<{ revisionId: string }>('welcome-arrangement', current.hash) : undefined;
    const pristine = current && documentHash(current.song) === current.hash
      && (current.id === seed.revisionId || baseline?.revisionId === current.id);
    // Persist the intended revision before file writes. An interrupted write
    // can resume with the same ID; it never rewrites an existing user revision.
    store.put('welcome-arrangement', hash, { revisionId: id });
    const info = { id, source: 'manual' as const, parentId, summary: `内置示范曲新版编配 · Updated built-in arrangement · ${snapshot.song.title}` };
    if (pristine) {
      try {
        await writeRevision(store, snapshot, { ...info, status: 'accepted' }, true, seed.project.title);
        return;
      } catch (error) {
        // Saving while the update file was written wins. Offer the complete
        // built-in arrangement for review rather than replacing that save.
        if (store.project().currentRevisionId === parentId || store.get('revision', id)) throw error;
      }
    }
    await writeRevision(store, snapshot, { ...info, status: 'candidate', summary: `${info.summary} · 待试听，当前修改保持不变 / Preview before applying; your edits are kept` });
  }
  function welcome(explicit: boolean): Promise<ProjectDetail | null> {
    if (closed) return Promise.reject(new Error('后端已关闭'));
    if (welcomeTask) return explicit && !welcomeTaskExplicit ? welcomeTask.then(() => welcome(true)) : welcomeTask;
    const task = (async () => {
      if (!explicit && catalog.storageError()) return null;
      if (!explicit) { await catalog.refreshDiscovery(); if (catalog.storageError()) return null; }
      const seed = catalog.claimWelcome(WELCOME_SCORE_ID, WELCOME_SCORE_TITLE, explicit);
      if (!seed) {
        if (explicit && catalog.storageError()) throw new Error(catalog.storageError());
        return null;
      }
      if (seed.state === 'complete') {
        let store: ProjectStore;
        try {
          if (!(await stat(join(seed.project.directory, 'project.sqlite'))).isFile()) throw new Error('项目文件缺失');
          store = catalog.get(seed.project.id);
        } catch {
          if (!explicit) return null;
          throw new Error('示范曲项目已移动、缺失或损坏。请恢复原项目目录后重试；不会覆盖已有作品或重复创建。');
        }
        if (explicit) await refreshWelcomeArrangement(store, seed);
        return detail(store, true);
      }
      if (catalog.storageError()) { if (explicit) throw new Error(catalog.storageError()); return null; }
      const store = await catalog.materializeWelcome(seed);
      if (!store.get<ScoreRevision>('revision', seed.revisionId)) {
        if (store.project().currentRevisionId) throw new Error('示范曲已有编辑版本，初始化已停止，未替换当前曲谱。');
        const snapshot = welcomeSnapshot();
        await writeRevision(store, snapshot, { id: seed.revisionId, source: 'manual', status: 'accepted', summary: '内置示范曲原始版本 · Original demo score' }, true, seed.project.title);
      }
      if (!store.get<ComposerDraft>('composer-draft', 'current')) store.put('composer-draft', 'current', { id: randomUUID(), prompt: '', kind: 'edit', version: 2 });
      catalog.completeWelcome(seed);
      if (explicit) await refreshWelcomeArrangement(store, seed);
      catalog.event({ type: 'project', projectId: seed.project.id, payload: store.project() });
      return detail(store, true);
    })();
    welcomeTask = task; welcomeTaskExplicit = explicit;
    void task.finally(() => { if (welcomeTask === task) welcomeTask = undefined; }).catch(() => undefined);
    return task;
  }
  function currentMatches(store: ProjectStore, expected: string | undefined) {
    if (store.project().currentRevisionId !== expected) throw new Error('当前曲谱版本已变化，请先保存或重新加载，不能覆盖其他修改');
  }
  async function readSoundfont(input: NonNullable<MixSettings['soundfont']>) {
    let raw = input.sf2Url;
    if (raw.startsWith('openmusic://app/')) raw = new URL(raw).pathname;
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) throw new Error('导出仅使用应用本地音源');
    const local = decodeURIComponent(raw).replace(/^\/+/, '');
    if (!local.startsWith('soundfont/') || !/\.sf[23]$/i.test(local)) throw new Error('音源路径不在允许的资源目录内');
    const root = await realpath(options.assetRoot);
    const path = await realpath(resolve(root, local));
    const diff = relative(root, path);
    if (diff.startsWith('..') || isAbsolute(diff)) throw new Error('音源路径越界');
    if ((await stat(path)).size > 512 * 1024 * 1024) throw new Error('音源文件过大');
    const bytes = new Uint8Array(await readFile(path));
    const sha256 = hashBytes(bytes);
    if (input.sha256 && input.sha256 !== sha256) throw new Error('音源内容已变化，请重新选择');
    return { bytes, settings: { ...input, sf2Url: `/${local}`, sha256 } };
  }
  async function createArtifact(input: { projectId: string; revisionId: string; format: ExportFormat; mix?: MixSettings }, signal: AbortSignal) {
    signal.throwIfAborted();
    const store = catalog.get(input.projectId);
    const revision = store.require<ScoreRevision>('revision', input.revisionId);
    let mix = input.mix;
    let creditText: string | undefined;
    let output: { bytes: Uint8Array; extension: string; warnings: string[] };
    if (input.format === 'wav') {
      const selected = mix?.soundfont ?? defaultSoundfont;
      const font = await readSoundfont(selected);
      const trackSoundfonts: Record<number, { bytes: Uint8Array; name?: string; gain?: number; bank?: number; program?: number }> = {};
      const recorded: NonNullable<MixSettings['trackSoundfonts']> = {};
      for (const [key, source] of Object.entries(mix?.trackSoundfonts ?? defaultTrackSoundfonts(revision.song, { ...selected, gain: selected.gain ?? defaultSoundfont.gain }))) {
        const partId = Number(key);
        if (!revision.song.parts.some(part => part.partId === partId && part.instrumentId !== 1024)) throw new Error('逐轨音源引用了不存在的旋律轨');
        const trackFont = await readSoundfont(source);
        trackSoundfonts[partId] = { bytes: trackFont.bytes, name: source.name, gain: source.gain, bank: source.bank, program: source.program };
        recorded[partId] = trackFont.settings;
      }
      if (mix?.tracks.some(track => !revision.song.parts.some(part => part.partId === track.partId))) throw new Error('混音引用了不存在的音轨');
      const tracks = mix?.tracks ?? revision.song.parts.map(part => {
        const value = part.midiVolume ?? (revision.song.source === 'file' ? part.volume : undefined);
        return { partId: part.partId, volume: typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(127, Math.round(value))) : 100, muted: false, solo: false };
      });
      output = await renderScoreWav(revision.song, { soundfont: font.bytes, sampleRate: 44100, gain: selected.gain ?? defaultSoundfont.gain, mix: tracks, trackSoundfonts, signal });
      mix = { tracks, soundfont: font.settings, trackSoundfonts: recorded };
      creditText = await createWavCredits(options.assetRoot, mix);
    } else output = exportScore(revision.song, { format: input.format });
    const id = randomUUID();
    const directory = join(store.directory, 'artifacts');
    const path = join(directory, `${id}.${input.format}`);
    signal.throwIfAborted();
    const credits = creditText === undefined ? undefined : { filename: `${id}.credits.txt`, sha256: hashBytes(creditText), bytes: Buffer.byteLength(creditText) };
    const creditsPath = credits && join(directory, credits.filename);
    const artifact: Artifact = { id, projectId: input.projectId, revisionId: revision.id, format: input.format, name: `${revision.song.title.replace(/[\\/:*?"<>|]/g, '-') || 'score'}.${input.format}`, createdAt: now(), sha256: hashBytes(output.bytes), path, warnings: [...output.warnings], ...(mix ? { mix } : {}), ...(credits ? { credits } : {}) };
    try {
      await atomicFile(path, output.bytes);
      if (creditsPath && creditText !== undefined) await atomicFile(creditsPath, creditText);
      signal.throwIfAborted();
      store.put('artifact', id, artifact);
    } catch (error) {
      await Promise.allSettled([rm(path, { force: true }), ...(creditsPath ? [rm(creditsPath, { force: true })] : [])]);
      throw error;
    }
    catalog.event({ type: 'export', projectId: input.projectId, payload: { artifact, warnings: output.warnings } });
    return artifact;
  }
  async function exportArtifact(input: { projectId: string; revisionId: string; format: ExportFormat; mix?: MixSettings }) {
    const controller = new AbortController();
    const task = Promise.resolve().then(() => createArtifact(input, controller.signal));
    const entry = { controller, task }; activeExports.add(entry);
    try { return await task; } finally { activeExports.delete(entry); }
  }
  function invoke<K extends ApiMethod>(method: K, raw: ApiMap[K]['input']): Promise<ApiMap[K]['output']>;
  function invoke(method: string, raw: unknown): Promise<unknown>;
  async function invoke(method: string, raw: unknown): Promise<unknown> {
    if (method === 'projects.delete') {
      if (closed) throw new Error('后端已关闭');
      const { projectId } = projectInput.strict().parse(raw);
      if (deletion || operations.size || generations.hasActiveTasks() || activeExports.size || welcomeTask || music.isBusy(projectId))
        throw new Error('请等待生成、导出、保存或当前操作完成后再删除');
      if (!options.trashProject) throw new Error('当前运行环境不支持系统废纸篓，未执行删除');
      const task = Promise.resolve().then(async () => {
        if (await catalog.trashProject(projectId, options.trashProject!))
          catalog.event({ type: 'project', projectId, payload: { deleted: true } });
      }).finally(() => { if (deletion === task) deletion = undefined; });
      deletion = task;
      return task;
    }
    return operate(() => execute(method, raw));
  }
  async function execute(method: string, raw: unknown): Promise<unknown> {
    if (closed) throw new Error('后端已关闭');
    let output: unknown;
    switch (method) {
      case 'projects.list': output = catalog.list(); break;
      case 'projects.welcome': {
        const result = await welcome(z.object({ explicit: z.boolean().optional() }).strict().parse(raw ?? {}).explicit ?? false);
        if (result) music.recover(catalog.get(result.project.id));
        output = result;
        break;
      }
      case 'projects.create': {
        const input = z.object({ title, template: z.enum(['piano', 'guitar', 'band']), constraints: z.string().max(16000).default('') }).parse(raw);
        const store = await catalog.create(input);
        await writeRevision(store, createScoreSnapshot(templateScore(input.template, input.title)), { source: 'manual', status: 'accepted', summary: '创建空白曲谱' });
        output = detail(store); break;
      }
      case 'projects.open': {
        const input = projectInput.extend({ compact: z.boolean().optional() }).parse(raw);
        const store = catalog.get(input.projectId);
        music.recover(store);
        output = detail(store, input.compact);
        break;
      }
      case 'projects.page': { const input = pageInput.parse(raw); output = page(catalog.get(input.projectId), input); break; }
      case 'drafts.save': {
        const { projectId, draft } = projectInput.extend({ draft: composerDraftSchema }).parse(raw);
        catalog.get(projectId).put('composer-draft', 'current', draft);
        output = draft; break;
      }
      case 'conversations.list': output = catalog.get(projectInput.parse(raw).projectId).list<Conversation>('conversation'); break;
      case 'conversations.messages': {
        const input = projectInput.extend({ conversationId: uuid }).parse(raw);
        const store = catalog.get(input.projectId);
        store.require<Conversation>('conversation', input.conversationId);
        output = store.list<Message>('message').filter(message => message.conversationId === input.conversationId); break;
      }
      case 'projects.update': {
        const { projectId, ...update } = projectInput.extend({ title: title.optional(), constraints: z.string().max(16000).optional() }).parse(raw);
        output = await updateProject(catalog.get(projectId), update); break;
      }
      case 'revisions.get': { const input = projectInput.extend({ revisionId: uuid }).parse(raw); output = catalog.get(input.projectId).require<ScoreRevision>('revision', input.revisionId); break; }
      case 'revisions.adopt': {
        const input = projectInput.extend({ revisionId: uuid, expectedCurrentRevisionId: uuid.optional(), allowStaleBase: z.boolean().optional() }).parse(raw);
        const store = catalog.get(input.projectId); currentMatches(store, input.expectedCurrentRevisionId);
        const revision = store.require<ScoreRevision>('revision', input.revisionId);
        if (revision.status !== 'candidate') throw new Error('只能采用候选版本');
        if (revision.parentId !== store.project().currentRevisionId && !input.allowStaleBase) throw new Error('候选基于旧版本，请先试听并确认采用完整候选，或在最新版本上重新生成');
        const accepted = { ...revision, status: 'accepted' as const };
        await atomicFile(join(store.directory, 'revisions', `${revision.id}.json`), JSON.stringify(accepted));
        store.transaction(() => {
          currentMatches(store, input.expectedCurrentRevisionId);
          if (store.require<ScoreRevision>('revision', revision.id).status !== 'candidate') throw new Error('候选状态已变化');
          store.put('revision', accepted.id, accepted);
          store.put('project', 'current', { ...store.project(), currentRevisionId: accepted.id, updatedAt: now() });
        });
        await updateProject(store, {}); output = accepted; break;
      }
      case 'revisions.discard': {
        const input = projectInput.extend({ revisionId: uuid }).parse(raw); const store = catalog.get(input.projectId);
        const revision = store.require<ScoreRevision>('revision', input.revisionId);
        if (revision.status !== 'candidate') throw new Error('只能丢弃未采用候选');
        revision.status = 'discarded';
        const unlinkedRun = store.transaction(() => {
          store.put('revision', revision.id, revision);
          if (revision.source === 'song' && revision.musicRunId && store.get(musicScoreRevisionRecord, revision.musicRunId) === revision.id) {
            store.delete(musicScoreRevisionRecord, revision.musicRunId);
            return revision.musicRunId;
          }
        });
        if (unlinkedRun) catalog.event({ type: 'music', projectId: input.projectId, runId: unlinkedRun, payload: { scoreRevisionId: null } });
        await atomicFile(join(store.directory, 'revisions', `${revision.id}.json`), JSON.stringify(revision));
        catalog.event({ type: 'project', projectId: input.projectId, payload: store.project() }); output = undefined; break;
      }
      case 'revisions.restore': {
        const input = projectInput.extend({ revisionId: uuid, expectedCurrentRevisionId: uuid.optional() }).parse(raw); const store = catalog.get(input.projectId);
        currentMatches(store, input.expectedCurrentRevisionId); const source = store.require<ScoreRevision>('revision', input.revisionId);
        if (source.status !== 'accepted') throw new Error('只能恢复已经采用的历史版本，候选请通过采用操作检查版本冲突');
        output = await writeRevision(store, { ...source, editorRevision: source.editorRevision + 1 }, { source: 'restore', status: 'accepted', parentId: store.project().currentRevisionId, musicRunId: source.musicRunId, summary: `恢复版本 ${source.createdAt}` }, true); break;
      }
      case 'runs.create': {
        const input = runInput.parse(raw);
        const normalized: RunInput = { ...input, ...(input.snapshot ? { snapshot: normalizeSnapshot(input.snapshot) } : {}) } as RunInput;
        // Always anchor full composition candidates as well as edits to the
        // current persisted revision so a late result cannot overwrite work.
        normalized.baseRevisionId ??= catalog.get(input.projectId).project().currentRevisionId;
        output = await generations.create(normalized); break;
      }
      case 'runs.request': {
        const { projectId, runId } = projectInput.extend({ runId: uuid }).parse(raw);
        const store = catalog.get(projectId);
        const run = store.get<Run>('run', runId);
        const message = store.page<Message>('message', {
          limit: 1,
          where: "json_extract(value, '$.runId') = ? AND json_extract(value, '$.role') = 'user'",
          parameters: [runId],
        }).items[0] ?? null;
        const scope = !message?.context?.length && store.get<{ input: Pick<RunInput, 'scope'> }>('run-internal', runId)?.input.scope;
        if (scope && (scope.partIds.length || scope.measureIds.length)) throw new Error('此任务使用旧版曲谱范围。请在当前曲谱上重新选择片段，再发起修改。');
        output = run && message ? { run, message } : null;
        break;
      }
      case 'runs.cancel': { const input = projectInput.extend({ runId: uuid }).parse(raw); output = generations.cancel(input.projectId, input.runId); break; }
      case 'runs.resume': { const input = projectInput.extend({ runId: uuid }).parse(raw); output = await generations.resume(input.projectId, input.runId); break; }
      case 'runs.events': output = catalog.events(z.object({ after: z.number().int().min(0) }).parse(raw).after); break;
      case 'music.list': {
        const { projectId, cursor, limit } = musicPageInput.parse(raw);
        const store = catalog.get(projectId);
        music.recover(store);
        output = music.list(store, { cursor, limit });
        break;
      }
      case 'music.create': {
        const input = musicRunInput.parse(raw);
        output = await music.create(catalog.get(input.projectId), input);
        break;
      }
      case 'music.get': case 'music.createScore': {
        const { projectId, runId } = musicRunIdentifier.parse(raw);
        const store = catalog.get(projectId);
        output = method === 'music.get' ? music.get(store, runId) : await scoreFromSong(store, runId);
        break;
      }
      case 'music.resume': {
        const { projectId, runId } = musicRunIdentifier.parse(raw);
        output = await music.resume(catalog.get(projectId), runId);
        break;
      }
      case 'music.cancel': {
        const { projectId, runId } = musicRunIdentifier.parse(raw);
        output = await music.cancel(catalog.get(projectId), runId);
        break;
      }
      case 'music.prefer': {
        const { projectId, assetId } = musicAssetIdentifier.parse(raw);
        await music.prefer(catalog.get(projectId), assetId);
        break;
      }
      case 'music.lyrics.get': {
        const { projectId, assetId } = musicAssetIdentifier.parse(raw);
        output = music.lyrics(catalog.get(projectId), assetId);
        break;
      }
      case 'music.lyrics.save': {
        const checked = musicLyricsSaveInput.safeParse(raw);
        if (!checked.success) throw new Error('歌词行或时间格式无效。');
        const { projectId, assetId, lines } = checked.data;
        output = music.lyrics(catalog.get(projectId), assetId, lines);
        break;
      }
      case 'exports.create': output = await exportArtifact(projectInput.extend({ revisionId: uuid, format: z.enum(['json', 'gp', 'mid', 'wav']), mix: mixSchema.optional() }).parse(raw)); break;
      default: throw new Error(`此方法由桌面主进程处理：${method}`);
    }
    return output;
  }
  return {
    invoke,
    importFile(input: { name: string; bytes: Uint8Array; projectId?: string }) { return operate(async () => {
      if (!input.projectId && catalog.storageError()) throw new Error(catalog.storageError());
      if (input.bytes.byteLength > 64 * 1024 * 1024) throw new Error('导入文件不能超过 64 MiB');
      const extension = extname(input.name).toLowerCase();
      const fallbackTitle = basename(input.name, extname(input.name)) || basename(input.name);
      let song: SongDocument;
      if (extension === '.json') {
        const value = JSON.parse(new TextDecoder().decode(input.bytes));
        const source = value.song ?? value;
        song = validateSong(source);
        if (typeof source.title !== 'string' || !source.title.trim()) song.title = fallbackTitle;
      } else if (extension === '.abc') song = importYue2Abc(input.bytes, fallbackTitle);
      else if (SCORE_IMPORT_EXTENSIONS.some(value => `.${value}` === extension)) song = validateSong(await importGuitarPro(input.bytes, { fallbackTitle }));
      else throw new Error('支持 JSON、Guitar Pro 和 YuE2 ABC 曲谱');
      const store = input.projectId ? catalog.get(input.projectId) : await catalog.create({ title: song.title || basename(input.name), template: 'piano', constraints: '' });
      const imported = join(store.directory, 'imports'); await mkdir(imported, { recursive: true });
      await atomicFile(join(imported, `${randomUUID()}${extension}`), input.bytes);
      await writeRevision(store, createScoreSnapshot(song), { source: 'import', status: 'accepted', parentId: store.project().currentRevisionId, summary: `导入 ${basename(input.name)}` });
      return detail(store);
    }); },
    artifactPath(projectId: string, artifactId: string) { return operate(async () => {
      const store = catalog.get(projectId); const artifact = store.require<Artifact>('artifact', uuid.parse(artifactId));
      const path = join(store.directory, 'artifacts', artifactFilename(basename(artifact.path)));
      if (hashBytes(await readFile(path)) !== artifact.sha256) throw new Error('产物完整性校验失败');
      return path;
    }); },
    artifactInfo(projectId: string, artifactId: string) { return operate(async (): Promise<ArtifactFileInfo> => {
      const store = catalog.get(projectId);
      const id = uuid.parse(artifactId);
      const artifact = store.require<Artifact>('artifact', id);
      const directory = join(store.directory, 'artifacts');
      const path = join(directory, artifactFilename(basename(artifact.path)));
      const bytes = await readFile(path);
      if (hashBytes(bytes) !== artifact.sha256) throw new Error('产物完整性校验失败');
      const info: ArtifactFileInfo = { path, name: artifact.name, format: artifact.format };
      if (!artifact.credits) return info;
      const credits = artifact.credits;
      if (artifact.format !== 'wav' || credits.filename !== `${id}.credits.txt`) throw new Error('音源署名文件完整性校验失败');
      const creditsPath = join(directory, credits.filename);
      const stored = await lstat(creditsPath).catch(() => undefined);
      if (!stored?.isFile() || stored.size !== credits.bytes || stored.size > 1024 * 1024) throw new Error('音源署名文件完整性校验失败');
      const contents = await readFile(creditsPath);
      if (hashBytes(contents) !== credits.sha256) throw new Error('音源署名文件完整性校验失败');
      info.wav = { credits: contents.toString('utf8'), bytes: bytes.byteLength, sha256: artifact.sha256 };
      return info;
    }); },
    setProjectsDirectory(path: string) { return operate(async () => {
      const previous = await catalog.setDirectory(path);
      try { generations.recover(); return previous; }
      catch (error) { catalog.restoreDirectory(previous); throw error; }
    }); },
    restoreProjectsDirectory(state: Parameters<typeof catalog.restoreDirectory>[0]) {
      if (closed) throw new Error('后端已关闭');
      if (deletion) throw new Error(deletingMessage);
      catalog.restoreDirectory(state);
    },
    storageError: () => catalog.storageError(),
    testProvider,
    testMusicService: (service: ResolvedMusicService) => testMusicService(service, options.musicFetch),
    musicAssetInfo(projectId: string, assetId: string) {
      return operate(() => {
        const input = musicAssetIdentifier.parse({ projectId, assetId });
        return music.assetInfo(catalog.get(input.projectId), input.assetId);
      });
    },
    async close() {
      if (closed) return; closed = true;
      for (const { controller } of activeExports) controller.abort(new Error('应用关闭，音频导出已取消'));
      const generationClose = generations.close();
      await Promise.allSettled([...operations, ...(deletion ? [deletion] : []), generationClose, music.close()]);
      if (welcomeTask) await Promise.allSettled([welcomeTask]);
      catalog.close();
    },
    /** Awaits execution for integration tests and graceful CLI integrations. */
    waitForRun: (id: string) => generations.wait(id),
  };
}
export type Backend = Awaited<ReturnType<typeof createBackend>>;
