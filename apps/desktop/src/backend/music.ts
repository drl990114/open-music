import { randomInt, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { AudioAsset, MusicLyricLine, MusicLyrics, MusicPage, MusicRun, MusicRunInput, MusicRunStatus, ResolvedMusicService } from '../shared/contracts.ts';
import { MUSIC_LYRICS_MAX_LENGTH, MUSIC_STYLE_MAX_LENGTH, normalizeMusicServiceURL } from '../shared/music-service.ts';
import { saveMusicAsset, verifyMusicAsset } from './music-assets.ts';
import { MusicServiceClient, MusicServiceError, type RemoteMusicJob } from './music-service.ts';
import { now, requireId, type ProjectStore } from './store.ts';

export { testMusicService } from './music-service.ts';

const runRecord = 'music-run';
const stateRecord = 'music-state';
const assetRecord = 'music-asset';
const preferredRecord = 'music-preferred';
const lyricsRecord = 'music-lyrics';
export const musicScoreRevisionRecord = 'music-score-revision';
const terminalStates: MusicRunStatus[] = ['ready', 'failed', 'cancelled', 'expired'];
const knownRefusals = ['auth', 'busy', 'notReady', 'rejected'];
const reconnectMessage = '任务跟踪已中断。可重新连接原来的成歌服务。';
const unknownMessage = '成歌服务可能已收到请求。继续时会使用同一个请求编号。';

interface MusicState {
  scoreId: string;
  submitAttempted?: boolean;
  cancelRequested?: boolean;
}

interface StoredMusicLyrics { sha256: string; lines: MusicLyricLine[] }

function validateLyricTiming(lines: MusicLyricLine[], durationSeconds?: number) {
  let previousStart = -1;
  let previousEnd = -1;
  for (const { startMs, endMs } of lines) {
    if (endMs !== undefined && (startMs === undefined || endMs <= startMs)) throw new Error('歌词结束时间必须晚于开始时间。');
    if (startMs === undefined) continue;
    if (startMs <= previousStart || startMs < previousEnd) throw new Error('歌词时间必须递增且不能重叠。');
    if (durationSeconds !== undefined && (startMs / 1000 >= durationSeconds || (endMs ?? startMs) / 1000 > durationSeconds)) {
      throw new Error('歌词时间超出音频时长。');
    }
    previousStart = startMs;
    previousEnd = endMs ?? startMs;
  }
}

interface ActiveMusicRun {
  run: MusicRun;
  controller: AbortController;
  allowCancel: boolean;
  task: Promise<void>;
}

interface MusicManagerOptions {
  resolveService: () => Promise<ResolvedMusicService>;
  emit: (store: ProjectStore, run: MusicRun, recordingChanged: boolean) => void;
  fetch?: typeof fetch;
  pollIntervalMs?: number;
}

function runKey(projectId: string, runId: string) { return `${projectId}/${runId}`; }

function remoteFailure(remote: RemoteMusicJob) {
  switch (remote.error?.code) {
    case 'timeout': return '成歌服务超过执行时限。';
    case 'worker_interrupted': return '成歌服务在执行时重启了。';
    case 'invalid_generation': return '成歌服务无法生成此内容，请调整风格或歌词。';
    default: return '成歌服务未能完成生成。';
  }
}

export class MusicManager {
  private readonly active = new Map<string, ActiveMusicRun>();
  private readonly recovered = new WeakSet<ProjectStore>();
  private readonly pollIntervalMs: number;
  private closing = false;

  constructor(private readonly options: MusicManagerOptions) {
    this.pollIntervalMs = options.pollIntervalMs ?? 2_000;
  }

  list(store: ProjectStore, options: { cursor?: string; limit?: number }): MusicPage {
    const before = options.cursor === undefined ? undefined : Number(options.cursor);
    if (before !== undefined && (!/^\d+$/u.test(options.cursor ?? '') || !Number.isSafeInteger(before) || before < 1)) throw new Error('分页游标无效');
    const page = store.page<MusicRun>(runRecord, { before, limit: Math.max(1, Math.min(100, options.limit ?? 20)) });
    const preferredAudioId = store.get<string>(preferredRecord, 'current');
    const preferredRun = before === undefined && preferredAudioId && !page.items.some(run => run.audio?.id === preferredAudioId)
      ? store.get<MusicRun>(runRecord, preferredAudioId) : undefined;
    return {
      runs: page.items.map(run => this.withScoreRevision(store, run)),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      ...(preferredAudioId ? { preferredAudioId } : {}),
      ...(preferredRun ? { preferredRun: this.withScoreRevision(store, preferredRun) } : {}),
    };
  }

  defaultRecording(store: ProjectStore) {
    const preferredId = store.get<string>(preferredRecord, 'current');
    const preferred = preferredId ? store.get<AudioAsset>(assetRecord, preferredId) : undefined;
    const audio = preferred?.format === 'flac' ? preferred : store.page<AudioAsset>(runRecord, {
      limit: 1,
      where: "json_extract(value, '$.audio.format') = 'flac'",
      projection: "json_extract(value, '$.audio')",
    }).items[0];
    if (!audio) return undefined;
    const { id, runId, durationSeconds } = audio;
    return { id, runId, ...(durationSeconds === undefined ? {} : { durationSeconds }) };
  }

  private withScoreRevision(store: ProjectStore, run: MusicRun): MusicRun {
    const scoreRevisionId = store.get<string>(musicScoreRevisionRecord, run.id);
    return scoreRevisionId ? { ...run, scoreRevisionId } : run;
  }

  get(store: ProjectStore, runId: string) {
    return this.withScoreRevision(store, store.require<MusicRun>(runRecord, requireId(runId)));
  }

  async scoreBytes(store: ProjectStore, run: MusicRun) {
    if (!run.score) throw new Error('此歌曲版本尚无可用的 ABC 曲谱。');
    const asset = store.require<AudioAsset>(assetRecord, requireId(run.score.id));
    if (asset.format !== 'abc' || asset.runId !== run.id || asset.sha256 !== run.score.sha256)
      throw new Error('成歌文件丢失或完整性校验失败。');
    const chunks: Buffer[] = [];
    await verifyMusicAsset(store, asset, chunk => chunks.push(chunk));
    return Buffer.concat(chunks, asset.bytes);
  }

  create(store: ProjectStore, input: MusicRunInput): MusicRun {
    if (this.closing) throw new Error('应用正在关闭。');
    const projectId = store.project().id;
    const id = requireId(input.requestId);
    const baseURL = normalizeMusicServiceURL(input.baseURL);
    const style = input.style.trim();
    const lyrics = input.lyrics.trim();
    if (projectId !== input.projectId || !style || !lyrics || style.length > MUSIC_STYLE_MAX_LENGTH || lyrics.length > MUSIC_LYRICS_MAX_LENGTH) throw new Error('成歌请求或作品无效。');

    const existing = store.get<MusicRun>(runRecord, id);
    if (existing) {
      if (existing.baseURL !== baseURL || existing.style !== style || existing.lyrics !== lyrics) throw new Error('该请求编号已用于其他成歌输入。');
      return existing;
    }
    const date = now();
    const run: MusicRun = { id, projectId, style, lyrics, baseURL, seed: randomInt(2 ** 32), status: 'submitting', createdAt: date, updatedAt: date };
    store.transaction(() => {
      store.put(stateRecord, run.id, { scoreId: randomUUID() } satisfies MusicState);
      store.put(runRecord, run.id, run);
    });
    this.emit(store, run);
    this.launch(store, run, true);
    return structuredClone(run);
  }

  recover(store: ProjectStore) {
    if (this.closing || this.recovered.has(store)) return;
    this.recovered.add(store);
    let before: number | undefined;
    do {
      const page = store.page<MusicRun>(runRecord, {
        before, limit: 100, where: "json_extract(value, '$.status') NOT IN ('ready','failed','cancelled','expired')",
      });
      for (const run of page.items) {
        if (this.active.has(runKey(run.projectId, run.id))) continue;
        if (run.remoteId) this.launch(store, run, false);
        else if (run.status === 'submitting' || run.status === 'cancel-requested') {
          const state = store.require<MusicState>(stateRecord, run.id);
          this.update(store, run, {
            status: state.submitAttempted ? 'submission-unknown' : 'disconnected',
            error: state.submitAttempted ? unknownMessage : reconnectMessage,
          });
        }
      }
      before = page.nextCursor ? Number(page.nextCursor) : undefined;
    } while (before !== undefined);
  }

  resume(store: ProjectStore, runId: string): MusicRun {
    if (this.closing) throw new Error('应用正在关闭。');
    const run = store.require<MusicRun>(runRecord, requireId(runId));
    const retryScore = run.status === 'ready' && run.remoteId && !run.score && run.scoreError;
    if ((terminalStates.includes(run.status) && !retryScore) || this.active.has(runKey(run.projectId, run.id))) return run;
    this.launch(store, run, true);
    return structuredClone(run);
  }

  cancel(store: ProjectStore, runId: string): MusicRun {
    if (this.closing) throw new Error('应用正在关闭。');
    const key = runKey(store.project().id, requireId(runId));
    const active = this.active.get(key);
    const run = active?.run ?? store.require<MusicRun>(runRecord, runId);
    if (terminalStates.includes(run.status) || run.status === 'downloading') return structuredClone(run);
    const state = store.require<MusicState>(stateRecord, run.id);
    if (!run.remoteId && !state.submitAttempted) {
      this.update(store, run, { status: 'cancelled', stage: undefined, error: undefined });
      active?.controller.abort();
      return structuredClone(run);
    }
    if (!run.remoteId && !active) throw new Error('请先继续提交以确认成歌服务的任务编号。');
    store.put(stateRecord, run.id, { ...state, cancelRequested: true });
    this.update(store, run, { status: 'cancel-requested', error: undefined });
    if (active) active.allowCancel = true;
    else this.launch(store, run, true);
    return structuredClone(run);
  }

  async prefer(store: ProjectStore, assetId: string) {
    const asset = await this.assetInfo(store, assetId);
    if (asset.format !== 'flac') throw new Error('只有已保存的音频可设为作品试听。');
    const run = store.require<MusicRun>(runRecord, assetId);
    store.put(preferredRecord, 'current', assetId);
    this.emit(store, run, true);
  }

  assetInfo(store: ProjectStore, assetId: string) {
    const asset = store.require<AudioAsset>(assetRecord, requireId(assetId));
    return verifyMusicAsset(store, asset);
  }

  lyrics(store: ProjectStore, assetId: string, lines?: MusicLyricLine[]): MusicLyrics {
    const asset = store.require<AudioAsset>(assetRecord, requireId(assetId));
    const projectId = store.project().id;
    if (asset.format !== 'flac' || asset.projectId !== projectId) throw new Error('该产物不支持歌词。');
    const run = store.require<MusicRun>(runRecord, requireId(asset.runId));
    if (run.projectId !== projectId || run.audio?.id !== asset.id || run.audio.sha256 !== asset.sha256) throw new Error('该产物不支持歌词。');

    if (lines !== undefined) {
      validateLyricTiming(lines, asset.durationSeconds);
      if (lines.length) store.put(lyricsRecord, asset.id, { sha256: asset.sha256, lines } satisfies StoredMusicLyrics);
      else store.delete(lyricsRecord, asset.id);
      return lines.length ? { lyrics: run.lyrics, lines } : { lyrics: run.lyrics };
    }

    const saved = store.get<StoredMusicLyrics>(lyricsRecord, asset.id);
    return saved?.sha256 === asset.sha256 ? { lyrics: run.lyrics, lines: saved.lines } : { lyrics: run.lyrics };
  }

  isBusy(projectId: string) {
    return Array.from(this.active.values()).some(({ run }) => run.projectId === projectId);
  }

  async close() {
    this.closing = true;
    for (const active of this.active.values()) active.controller.abort();
    await Promise.allSettled(Array.from(this.active.values(), active => active.task));
  }

  private emit(store: ProjectStore, run: MusicRun, recordingChanged = false) {
    try { this.options.emit(store, structuredClone(run), recordingChanged); }
    catch { /* The project store has the authoritative state. */ }
  }

  private update(store: ProjectStore, run: MusicRun, patch: Partial<MusicRun>, asset?: AudioAsset) {
    if (!asset && Object.entries(patch).every(([field, value]) => run[field as keyof MusicRun] === value)) return;
    const updated = { ...run, ...patch, updatedAt: now() };
    store.transaction(() => {
      if (asset) store.put(assetRecord, asset.id, asset);
      store.put(runRecord, run.id, updated);
    });
    Object.assign(run, updated);
    this.emit(store, run, asset?.format === 'flac');
  }

  private launch(store: ProjectStore, run: MusicRun, allowCancel: boolean) {
    const key = runKey(run.projectId, run.id);
    const controller = new AbortController();
    const active: ActiveMusicRun = { run, controller, allowCancel, task: Promise.resolve() };
    this.active.set(key, active);
    active.task = this.execute(store, active).finally(() => this.active.delete(key));
    void active.task.catch(() => {});
  }

  private async submit(store: ProjectStore, run: MusicRun, client: MusicServiceClient, signal: AbortSignal) {
    signal.throwIfAborted();
    const state = store.require<MusicState>(stateRecord, run.id);
    store.put(stateRecord, run.id, { ...state, submitAttempted: true });
    this.update(store, run, { status: state.cancelRequested ? 'cancel-requested' : 'submitting', error: undefined });
    try {
      const remote = await client.submit(run, signal);
      this.update(store, run, { remoteId: remote.id });
      return remote;
    } catch (error) {
      if (!state.submitAttempted && error instanceof MusicServiceError && knownRefusals.includes(error.code)) {
        const current = store.require<MusicState>(stateRecord, run.id);
        store.put(stateRecord, run.id, { ...current, submitAttempted: false });
      }
      throw error;
    }
  }

  private async getJob(client: MusicServiceClient, remoteId: string, signal: AbortSignal) {
    for (let attempt = 0; ; attempt++) {
      try { return await client.job(remoteId, signal); }
      catch (error) {
        if (signal.aborted || attempt >= 2 || !(error instanceof MusicServiceError) || error.code !== 'unavailable') throw error;
        await delay(error.retryAfterMs ?? this.pollIntervalMs * 2 ** attempt, undefined, { signal });
      }
    }
  }

  private async downloadScore(store: ProjectStore, run: MusicRun, client: MusicServiceClient, remoteId: string, signal: AbortSignal) {
    try {
      const { scoreId } = store.require<MusicState>(stateRecord, run.id);
      const score = await client.download(remoteId, 'abc', signal, (response, requestSignal) => saveMusicAsset(store, run, scoreId, 'abc', response, requestSignal));
      this.update(store, run, { score, scoreError: undefined }, score);
    } catch (error) {
      if (signal.aborted) throw error;
      this.update(store, run, { scoreError: error instanceof MusicServiceError ? error.message : 'ABC 乐谱下载失败。' });
    }
  }

  private async complete(store: ProjectStore, run: MusicRun, client: MusicServiceClient, remote: RemoteMusicJob, signal: AbortSignal) {
    this.update(store, run, { status: 'downloading', stage: undefined, truncated: remote.status === 'truncated', error: undefined });
    let audioError: unknown;
    if (!run.audio) {
      try {
        const audio = await client.download(remote.id, 'flac', signal, (response, requestSignal) => saveMusicAsset(store, run, run.id, 'flac', response, requestSignal));
        this.update(store, run, { audio }, audio);
      } catch (error) { audioError = error; }
    }
    signal.throwIfAborted();
    if (!run.score) {
      if (remote.result?.score_url === null) this.update(store, run, { scoreError: '成歌服务未返回 ABC 乐谱。' });
      else await this.downloadScore(store, run, client, remote.id, signal);
    }
    if (audioError) throw audioError;
    this.update(store, run, { status: 'ready' });
  }

  private async resolveService(signal: AbortSignal) {
    signal.throwIfAborted();
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try { return await Promise.race([this.options.resolveService(), aborted]); }
    finally { if (onAbort) signal.removeEventListener('abort', onAbort); }
  }

  private async execute(store: ProjectStore, active: ActiveMusicRun) {
    const { run, controller: { signal } } = active;
    const retryScore = run.status === 'ready';
    try {
      let service: ResolvedMusicService;
      try {
        service = await this.resolveService(signal);
        if (!service.apiKey || normalizeMusicServiceURL(service.baseURL) !== run.baseURL) throw new MusicServiceError('endpoint');
      } catch { throw new MusicServiceError('endpoint'); }
      signal.throwIfAborted();
      const client = new MusicServiceClient(service, this.options.fetch);
      if (retryScore && run.remoteId) { await this.downloadScore(store, run, client, run.remoteId, signal); return; }
      let remote = run.remoteId ? undefined : await this.submit(store, run, client, signal);
      const remoteId = run.remoteId;
      if (!remoteId) throw new MusicServiceError('protocol');
      let cancelSent = false;
      for (;;) {
        signal.throwIfAborted();
        const state = store.require<MusicState>(stateRecord, run.id);
        if (active.allowCancel && state.cancelRequested && !cancelSent && (!remote || remote.status === 'queued' || remote.status === 'running')) {
          remote = await client.job(remoteId, signal, true);
          cancelSent = true;
        } else remote ??= await this.getJob(client, remoteId, signal);

        switch (remote.status) {
          case 'succeeded': case 'truncated': await this.complete(store, run, client, remote, signal); return;
          case 'cancelled': this.update(store, run, { status: 'cancelled', stage: undefined, error: undefined }); return;
          case 'failed': this.update(store, run, { status: 'failed', stage: undefined, error: remoteFailure(remote) }); return;
          case 'queued': case 'running': {
            const cancelRequested = active.allowCancel && store.require<MusicState>(stateRecord, run.id).cancelRequested;
            this.update(store, run, { status: remote.cancel_requested || cancelRequested ? 'cancel-requested' : remote.status, stage: remote.stage, error: undefined });
          }
        }
        await delay(this.pollIntervalMs, undefined, { signal });
        remote = undefined;
      }
    } catch (error) {
      const cause = error instanceof MusicServiceError ? error : undefined;
      if (run.status === 'cancelled') return;
      if (retryScore) {
        if (!signal.aborted) this.update(store, run, { scoreError: cause?.message ?? 'ABC 乐谱下载失败。' });
        return;
      }
      const state = store.require<MusicState>(stateRecord, run.id);
      if (!run.remoteId && state.submitAttempted) {
        this.update(store, run, { status: 'submission-unknown', error: unknownMessage });
      } else if (cause?.code === 'artifactMissing' || cause?.code === 'jobMissing') {
        if (run.audio) this.update(store, run, { status: 'ready', stage: undefined, error: undefined, ...(!run.score ? { scoreError: cause.message } : {}) });
        else this.update(store, run, { status: 'expired', stage: undefined, error: cause.message });
      } else if (cause?.code === 'rejected' || cause?.code === 'invalidAudio' || cause?.code === 'limit') {
        this.update(store, run, { status: 'failed', stage: undefined, error: cause.message });
      } else {
        this.update(store, run, { status: 'disconnected', error: signal.aborted ? reconnectMessage : cause?.message ?? reconnectMessage });
      }
    }
  }
}
