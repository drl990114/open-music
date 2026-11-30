import { z } from 'zod';
import type { MusicRun, ResolvedMusicService } from '../shared/contracts.ts';
import { normalizeMusicServiceURL } from '../shared/music-service.ts';

const requestTimeoutMs = 15_000;
const downloadTimeoutMs = 120_000;
const jsonLimit = 128 * 1024;
const absentJobId = '0'.repeat(32);

const stages = z.enum(['queued', 'claimed_waiting', 'planning', 'semantic', 'synthesis', 'decode', 'saving', 'finished']);
const remoteJobSchema = z.object({
  id: z.string().regex(/^[a-f\d]{32}$/u).refine(id => id !== absentJobId),
  status: z.enum(['queued', 'running', 'succeeded', 'truncated', 'failed', 'cancelled']),
  stage: z.unknown().transform(value => stages.safeParse(value).data),
  cancel_requested: z.boolean().optional(),
  result: z.object({ score_url: z.string().nullable().optional() }).nullish(),
  error: z.object({ code: z.unknown() }).nullish(),
});
export type RemoteMusicJob = z.infer<typeof remoteJobSchema>;

const messages = {
  auth: '成歌服务拒绝了访问密钥。请检查设置。',
  busy: '成歌服务队列已满，请稍后继续。',
  notReady: '成歌服务正在加载或暂停接收任务，请稍后继续。',
  unavailable: '无法连接成歌服务，请检查网络和服务状态。',
  protocol: '成歌服务响应不符合 YuE2-Turbo 协议。',
  jobMissing: '成歌服务已找不到该任务。',
  artifactMissing: '成歌服务已找不到该文件。',
  rejected: '成歌服务拒绝了本次请求。',
  endpoint: '请在设置中恢复任务原来的成歌服务地址和密钥。',
  limit: '成歌文件超过本地下载大小限制。',
  invalidAudio: '成歌服务返回了无效的 FLAC 音频。',
  invalidScore: '成歌服务返回了无效的 ABC 乐谱。',
  storage: '无法保存成歌文件，请检查作品目录和可用空间。',
} as const;
export type MusicServiceErrorCode = keyof typeof messages;

export class MusicServiceError extends Error {
  constructor(readonly code: MusicServiceErrorCode, readonly retryAfterMs?: number) { super(messages[code]); }
}

export function responseSize(response: Response, limit: number) {
  const length = response.headers.get('content-length');
  if (length === null) return undefined;
  if (!/^\d+$/u.test(length) || Number(length) > limit) throw new MusicServiceError('limit');
  if (!response.headers.has('content-encoding') || response.headers.get('content-encoding') === 'identity') return Number(length);
  return undefined;
}

async function readJSON(response: Response): Promise<unknown> {
  if (response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json' || !response.body) {
    throw new MusicServiceError('protocol');
  }
  const expected = responseSize(response, jsonLimit);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > jsonLimit) throw new MusicServiceError('protocol');
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (expected !== undefined && expected !== length) throw new MusicServiceError('protocol');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new MusicServiceError('protocol'); }
}

async function hasDetail(response: Response, detail: string) {
  const parsed = z.object({ detail: z.literal(detail) }).safeParse(await readJSON(response));
  return parsed.success;
}

async function requireJob(response: Response, remoteId?: string) {
  const parsed = remoteJobSchema.safeParse(await readJSON(response));
  if (!parsed.success || (remoteId && parsed.data.id !== remoteId)) throw new MusicServiceError('protocol');
  return parsed.data;
}

function retryAfter(response: Response) {
  const header = response.headers.get('retry-after');
  if (!header) return undefined;
  const ms = /^\d+$/u.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.min(30_000, Math.max(1000, ms)) : undefined;
}

export class MusicServiceClient {
  private readonly baseURL: string;
  constructor(private readonly service: ResolvedMusicService, private readonly fetcher: typeof fetch = fetch) {
    this.baseURL = normalizeMusicServiceURL(service.baseURL);
  }

  private async request<T>(path: string, init: RequestInit, signal: AbortSignal, consume: (response: Response, signal: AbortSignal) => Promise<T>, download = false) {
    const deadline = AbortSignal.timeout(download ? downloadTimeoutMs : requestTimeoutMs);
    const requestSignal = AbortSignal.any([signal, deadline]);
    let response: Response | undefined;
    try {
      requestSignal.throwIfAborted();
      response = await this.fetcher(`${this.baseURL}${path}`, { ...init, signal: requestSignal, redirect: 'error', cache: 'no-store' });
      return await consume(response, requestSignal);
    } catch (error) {
      if (error instanceof MusicServiceError) throw error;
      throw new MusicServiceError('unavailable');
    } finally {
      // Error and cancellation paths must release the response without buffering its body.
      await response?.body?.cancel().catch(() => {});
    }
  }

  private auth() {
    if (!this.service.apiKey) throw new MusicServiceError('auth');
    return { Authorization: `Bearer ${this.service.apiKey}` };
  }

  async test(signal: AbortSignal) {
    await this.request('/health/ready', {}, signal, async response => {
      if (response.status === 503) throw new MusicServiceError('notReady');
      const ready = response.status === 200 && z.object({ status: z.literal('ready') }).safeParse(await readJSON(response)).success;
      if (!ready) throw new MusicServiceError('protocol');
    });
    await this.request(`/v1/jobs/${absentJobId}`, { headers: this.auth() }, signal, async response => {
      if (response.status === 401 || response.status === 403) throw new MusicServiceError('auth');
      if (response.status !== 404 || !await hasDetail(response, 'Job not found')) throw new MusicServiceError('protocol');
    });
  }

  submit(run: MusicRun, signal: AbortSignal) {
    return this.request('/v1/jobs', {
      method: 'POST',
      headers: { ...this.auth(), 'Content-Type': 'application/json', 'Idempotency-Key': `${run.projectId}:${run.id}` },
      body: JSON.stringify({ style: run.style, lyrics: run.lyrics, cot: 'full', n: 1, seed: run.seed }),
    }, signal, async response => {
      if (response.status === 200 || response.status === 202) return requireJob(response);
      if (response.status === 401 || response.status === 403) throw new MusicServiceError('auth');
      if (response.status === 429 && await hasDetail(response, 'Queue is full')) throw new MusicServiceError('busy', retryAfter(response));
      if (response.status === 503 && await hasDetail(response, 'Inference worker is not ready')) throw new MusicServiceError('notReady', retryAfter(response));
      if ([409, 413, 422].includes(response.status)) throw new MusicServiceError('rejected');
      throw new MusicServiceError('unavailable');
    });
  }

  job(remoteId: string, signal: AbortSignal, cancel = false) {
    return this.request(`/v1/jobs/${encodeURIComponent(remoteId)}${cancel ? '/cancel' : ''}`, {
      method: cancel ? 'POST' : 'GET', headers: this.auth(),
    }, signal, async response => {
      if (response.status === 200) return requireJob(response, remoteId);
      if (response.status === 401 || response.status === 403) throw new MusicServiceError('auth');
      if (response.status === 404 && await hasDetail(response, 'Job not found')) throw new MusicServiceError('jobMissing');
      if (response.status === 429 || response.status === 503) throw new MusicServiceError('unavailable', retryAfter(response));
      throw new MusicServiceError(response.status >= 500 ? 'unavailable' : 'protocol');
    });
  }

  download<T>(remoteId: string, format: 'flac' | 'abc', signal: AbortSignal, consume: (response: Response, signal: AbortSignal) => Promise<T>) {
    return this.request(`/v1/jobs/${encodeURIComponent(remoteId)}/${format === 'flac' ? 'audio' : 'score'}`, { headers: this.auth() }, signal, async (response, requestSignal) => {
      if (response.status === 200) return consume(response, requestSignal);
      if (response.status === 401 || response.status === 403) throw new MusicServiceError('auth');
      if (response.status === 404 && z.object({ detail: z.enum(['Job not found', 'Artifact not found']) }).safeParse(await readJSON(response)).success) {
        throw new MusicServiceError('artifactMissing');
      }
      throw new MusicServiceError(response.status >= 500 ? 'unavailable' : 'protocol');
    }, true);
  }
}

export async function testMusicService(service: ResolvedMusicService, fetcher: typeof fetch = fetch) {
  try {
    await new MusicServiceClient(service, fetcher).test(AbortSignal.timeout(requestTimeoutMs * 2));
    return { ok: true, message: 'YuE2-Turbo 成歌服务可用。' };
  } catch (error) {
    return { ok: false, message: error instanceof MusicServiceError ? error.message : messages.unavailable };
  }
}
