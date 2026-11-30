import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MusicManager, testMusicService } from '../apps/desktop/src/backend/music';
import { ProjectStore } from '../apps/desktop/src/backend/store';
import type { MusicRunInput, Project, ResolvedMusicService } from '../apps/desktop/src/shared/contracts';

const service = { baseURL: 'https://yu.example.test/api', apiKey: 'private-yue-test-key' };
const remoteId = 'a1b2'.repeat(8);
const flac = new Uint8Array(Buffer.from('ZkxhQ4AAACISABIAAAAOAAAOC7gC8AAAFoC8JDKwwIUUKtcH7S7yDT0P//haGADWAAAAAAAABmb/+DoYARQAAAAAAABfuw==', 'base64'));
const abc = 'X:1\nT:候选\nM:4/4\nL:1/4\nK:C\nV:Vocal\nC4 |\nV:Ins\nz4 |\n';
const audioResponse = () => new Response(flac, { headers: { 'content-type': 'audio/flac', 'content-length': String(flac.length) } });
const queued = (code = 200) => Response.json({ id: remoteId, status: 'queued', stage: 'queued', result: null }, { status: code });
const finished = (status = 'succeeded') => Response.json({ id: remoteId, status, stage: 'finished', result: { score_url: 'https://ignore.example.test/output' } });
const absent = () => Response.json({ detail: 'Artifact not found' }, { status: 404 });

const stores: ProjectStore[] = [];
const managers: MusicManager[] = [];
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(managers.splice(0).map(manager => manager.close()));
  for (const store of stores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

async function setup(fetcher: typeof fetch, resolveService: () => Promise<ResolvedMusicService> = async () => service) {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-music-manager-'));
  roots.push(root);
  const directory = join(root, 'test.openmusic');
  await mkdir(directory);
  const store = new ProjectStore(directory, true);
  stores.push(store);
  const date = new Date().toISOString();
  const projectId = randomUUID();
  store.put('project', 'current', { id: projectId, title: 'Music', directory, createdAt: date, updatedAt: date, constraints: '', template: 'piano' } satisfies Project);
  const manager = new MusicManager({ resolveService, emit: vi.fn(), fetch: fetcher, pollIntervalMs: 5 });
  managers.push(manager);
  const input = { projectId, requestId: randomUUID(), baseURL: service.baseURL, style: 'Mandarin folk', lyrics: '[Verse]\n今夜有风' } satisfies MusicRunInput;
  const current = () => manager.list(store, {}).runs[0];
  return { manager, store, root, input, current };
}

describe('YuE2-Turbo remote protocol', () => {
  it('authenticates through the known absent job without submitting anything', async () => {
    const requests: Array<{ url: string; auth: string | null; method: string | undefined }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      expect(init?.redirect).toBe('error');
      requests.push({ url, auth: new Headers(init?.headers).get('authorization'), method: init?.method });
      return url.endsWith('/health/ready') ? Response.json({ status: 'ready' }) : Response.json({ detail: 'Job not found' }, { status: 404 });
    };
    await expect(testMusicService(service, fetcher)).resolves.toMatchObject({ ok: true });
    expect(requests).toEqual([
      { url: `${service.baseURL}/health/ready`, auth: null, method: undefined },
      { url: `${service.baseURL}/v1/jobs/${'0'.repeat(32)}`, auth: `Bearer ${service.apiKey}`, method: undefined },
    ]);
    const badProbe: typeof fetch = async input => String(input).endsWith('/health/ready')
      ? Response.json({ status: 'ready' }) : new Response(service.apiKey, { status: 404 });
    const result = await testMusicService(service, badProbe);
    expect(result.ok).toBe(false);
    expect(result.message).not.toContain(service.apiKey);

    const invalidKey: typeof fetch = async input => String(input).endsWith('/health/ready')
      ? Response.json({ status: 'ready' }) : Response.json({ detail: `Invalid ${service.apiKey}` }, { status: 401 });
    const rejected = await testMusicService(service, invalidKey);
    expect(rejected).toMatchObject({ ok: false, message: expect.stringContaining('访问密钥') });
    expect(rejected.message).not.toContain(service.apiKey);
  });
});

describe('project music tasks', () => {
  it('resumes ambiguous submission using exactly the original request and never follows returned URLs', async () => {
    const submissions: Array<{ body: string; key: string | null }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      expect(url.startsWith(`${service.baseURL}/v1/jobs`)).toBe(true);
      if (url.endsWith('/v1/jobs')) {
        submissions.push({ body: String(init?.body), key: new Headers(init?.headers).get('idempotency-key') });
        if (submissions.length === 1) throw new Error(service.apiKey);
        return queued(200);
      }
      if (url.endsWith('/audio')) return audioResponse();
      if (url.endsWith('/score')) return new Response(abc);
      return finished('truncated');
    };
    const { manager, store, input, current } = await setup(fetcher);
    const created = manager.create(store, input);
    expect(manager.create(store, input)).toEqual(created);
    expect(() => manager.create(store, { ...input, style: 'Jazz' })).toThrow();
    await vi.waitFor(() => expect(current().status).toBe('submission-unknown'));
    expect(JSON.stringify(current())).not.toContain(service.apiKey);
    expect(submissions).toHaveLength(1);
    await manager.close();
    const restarted = new MusicManager({ resolveService: async () => service, emit: vi.fn(), fetch: fetcher, pollIntervalMs: 5 });
    managers.push(restarted);
    restarted.recover(store);
    expect(restarted.isBusy(input.projectId)).toBe(false);
    expect(submissions).toHaveLength(1);
    restarted.resume(store, created.id);
    await vi.waitFor(() => expect(current()).toMatchObject({ status: 'ready', truncated: true, audio: { durationSeconds: 0.12 }, score: { format: 'abc' } }));
    expect(submissions).toHaveLength(2);
    expect(submissions[1]).toEqual(submissions[0]);
    expect(JSON.parse(submissions[0].body)).toEqual({ cot: 'full', n: 1, style: input.style, lyrics: input.lyrics, seed: created.seed });
  });

  it('cancels before submission and closes without waiting for a stalled credential broker', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const { manager, store, input, current } = await setup(fetcher, () => new Promise(() => {}));
    const first = manager.create(store, input);
    expect(manager.cancel(store, first.id).status).toBe('cancelled');
    await vi.waitFor(() => expect(manager.isBusy(input.projectId)).toBe(false));
    expect(current().status).toBe('cancelled');

    manager.create(store, { ...input, requestId: randomUUID() });
    await manager.close();
    expect(current().status).toBe('disconnected');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refuses changed endpoint credentials and performs remote cancellation for a known job', async () => {
    let baseURL = 'https://elsewhere.example.test';
    const calls: Array<{ url: string; method?: string }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method });
      if (url.endsWith('/cancel')) return Response.json({ id: remoteId, status: 'cancelled', stage: 'finished' });
      return queued(init?.method === 'POST' ? 202 : 200);
    };
    const { manager, store, input, current } = await setup(fetcher, async () => ({ ...service, baseURL }));
    const run = manager.create(store, input);
    await vi.waitFor(() => expect(current().status).toBe('disconnected'));
    expect(calls).toEqual([]);
    baseURL = service.baseURL;
    manager.resume(store, run.id);
    await vi.waitFor(() => expect(current()).toMatchObject({ status: 'queued', remoteId }));
    expect(manager.cancel(store, run.id).status).toBe('cancel-requested');
    await vi.waitFor(() => expect(current().status).toBe('cancelled'));
    expect(calls.filter(call => call.method === 'POST')).toEqual([
      { url: `${service.baseURL}/v1/jobs`, method: 'POST' },
      { url: `${service.baseURL}/v1/jobs/${remoteId}/cancel`, method: 'POST' },
    ]);
  });

  it('leaves a usable audio asset when ABC is absent and retries ABC independently', async () => {
    let serveScore = false;
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      if (url.endsWith('/v1/jobs')) return queued(202);
      if (url.endsWith('/audio')) return audioResponse();
      if (url.endsWith('/score')) return serveScore ? new Response(abc) : absent();
      return finished();
    });
    const { manager, store, input, current } = await setup(fetcher);
    const run = manager.create(store, input);
    await vi.waitFor(() => expect(current()).toMatchObject({ status: 'ready', scoreError: expect.any(String), audio: { format: 'flac' } }));
    const original = current().audio;
    manager.resume(store, run.id);
    await vi.waitFor(() => expect(manager.isBusy(input.projectId)).toBe(false));
    expect(current()).toMatchObject({ status: 'ready', audio: original });
    serveScore = true;
    manager.resume(store, run.id);
    await vi.waitFor(() => expect(current()).toMatchObject({ status: 'ready', score: { format: 'abc' }, audio: original }));
    expect(current().scoreError).toBeUndefined();
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/audio'))).toHaveLength(1);
    const score = await manager.assetInfo(store, current().score!.id);
    expect(await readFile(score.path, 'utf8')).toBe(abc);
  });

  it('keeps a validated score when FLAC is malformed and removes the incomplete file', async () => {
    const fetcher: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/v1/jobs')) return queued(202);
      if (url.endsWith('/audio')) return new Response('fLaC fake body', { headers: { 'content-type': 'audio/flac' } });
      if (url.endsWith('/score')) return new Response(abc);
      return finished();
    };
    const { manager, store, input, current } = await setup(fetcher);
    manager.create(store, input);
    await vi.waitFor(() => expect(current()).toMatchObject({ status: 'failed', score: { format: 'abc' } }));
    expect(current().audio).toBeUndefined();
    expect(await readdir(join(store.directory, 'media'))).toEqual([`${current().score!.id}.abc`]);
  });

  it('marks expired audio without silently submitting a new remote job', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      if (url.endsWith('/v1/jobs')) return queued(202);
      if (url.endsWith('/audio') || url.endsWith('/score')) return absent();
      return finished();
    });
    const { manager, store, input, current } = await setup(fetcher);
    const run = manager.create(store, input);
    await vi.waitFor(() => expect(current()).toMatchObject({ status: 'expired', error: expect.any(String) }));
    expect(current().audio).toBeUndefined();
    expect(manager.resume(store, run.id).status).toBe('expired');
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it('retries local storage failure on the original job and then publishes both files', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      if (url.endsWith('/v1/jobs')) return queued(202);
      if (url.endsWith('/audio')) return audioResponse();
      if (url.endsWith('/score')) return new Response(abc);
      return finished();
    });
    const { manager, store, input, current } = await setup(fetcher);
    const unavailable = join(store.directory, 'media');
    await writeFile(unavailable, 'Existing user data');
    const run = manager.create(store, input);
    await vi.waitFor(() => expect(current()).toMatchObject({ status: 'disconnected', remoteId, error: expect.stringContaining('无法保存') }));
    expect(current().audio).toBeUndefined();
    expect(await readFile(unavailable, 'utf8')).toBe('Existing user data');
    await rm(unavailable);
    manager.resume(store, run.id);
    await vi.waitFor(() => expect(current()).toMatchObject({ status: 'ready', remoteId, audio: { format: 'flac' }, score: { format: 'abc' } }));
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it('caps a streamed score without content-length and keeps the audio available', async () => {
    const largeScore = new Uint8Array(512 * 1024);
    const cancel = vi.fn();
    const fetcher: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/v1/jobs')) return queued(202);
      if (url.endsWith('/audio')) return audioResponse();
      if (url.endsWith('/score')) return new Response(new ReadableStream({ pull: controller => controller.enqueue(largeScore), cancel }), { headers: { 'content-type': 'text/plain' } });
      return finished();
    };
    const { manager, store, input, current } = await setup(fetcher);
    const run = manager.create(store, input);
    await vi.waitFor(() => expect(current()).toMatchObject({ status: 'ready', audio: { format: 'flac' }, scoreError: expect.stringContaining('大小限制') }));
    expect(await readdir(join(store.directory, 'media'))).toEqual([`${run.id}.flac`]);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('keeps the preferred take reachable outside the first page', async () => {
    const fetcher: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/v1/jobs')) return queued(202);
      if (url.endsWith('/audio')) return audioResponse();
      if (url.endsWith('/score')) return new Response(abc);
      return finished();
    };
    const { manager, store, input, current } = await setup(fetcher);
    const first = manager.create(store, input);
    await vi.waitFor(() => expect(current().status).toBe('ready'));
    await manager.prefer(store, first.id);
    const second = manager.create(store, { ...input, requestId: randomUUID() });
    const firstPage = manager.list(store, { limit: 1 });
    expect(firstPage).toMatchObject({ runs: [{ id: second.id }], preferredAudioId: first.id, preferredRun: { id: first.id }, nextCursor: expect.any(String) });
    expect(manager.list(store, { cursor: firstPage.nextCursor, limit: 1 })).toMatchObject({ runs: [{ id: first.id }], preferredAudioId: first.id });
  });

  it.skipIf(process.platform === 'win32')('rejects tampered bytes and symlinks at each asset path component', async () => {
    const fetcher: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/v1/jobs')) return queued(202);
      if (url.endsWith('/audio')) return audioResponse();
      if (url.endsWith('/score')) return new Response(abc);
      return finished();
    };
    const { manager, store, root, input, current } = await setup(fetcher);
    const run = manager.create(store, input);
    await vi.waitFor(() => expect(current().status).toBe('ready'));
    const verified = await manager.assetInfo(store, run.id);
    expect(verified.identity).toEqual({ dev: expect.any(Number), ino: expect.any(Number), mtimeMs: expect.any(Number) });

    await writeFile(verified.path, Buffer.alloc(verified.bytes));
    await expect(manager.assetInfo(store, run.id)).rejects.toThrow('完整性');
    await writeFile(verified.path, flac);
    const outside = join(root, 'outside.flac');
    await rename(verified.path, outside);
    await symlink(outside, verified.path);
    await expect(manager.assetInfo(store, run.id)).rejects.toThrow('完整性');
    await rm(verified.path);
    await rename(outside, verified.path);

    const media = join(store.directory, 'media');
    const movedMedia = join(root, 'moved-media');
    await rename(media, movedMedia);
    await symlink(movedMedia, media, 'dir');
    await expect(manager.assetInfo(store, run.id)).rejects.toThrow('完整性');
    await rm(media);
    await rename(movedMedia, media);

    const movedProject = join(root, 'moved-project');
    await rename(store.directory, movedProject);
    await symlink(movedProject, store.directory, 'dir');
    try { await expect(manager.assetInfo(store, run.id)).rejects.toThrow('完整性'); }
    finally { await rm(store.directory); await rename(movedProject, store.directory); }
  });
});
