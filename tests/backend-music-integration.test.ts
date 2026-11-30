import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { createEditContext } from '@local-score/score-tools/edits';
import { createBackend, type Backend, type BackendOptions } from '../apps/desktop/src/backend/index';
import { ProjectStore } from '../apps/desktop/src/backend/store';
import { normalizeMusicServiceURL } from '../apps/desktop/src/shared/music-service';
import type { AppEvent, AudioAsset, MusicLyricLine, MusicRun } from '../apps/desktop/src/shared/contracts';
import { scoreFixture } from './score-fixture';

// A complete 120 ms, 48 kHz stereo FLAC with STREAMINFO and two audio frames.
const flac = new Uint8Array(Buffer.from('ZkxhQ4AAACISABIAAAAOAAAOC7gC8AAAFoC8JDKwwIUUKtcH7S7yDT0P//haGADWAAAAAAAABmb/+DoYARQAAAAAAABfuw==', 'base64'));
const abc = 'X:1\nT:Test\nM:4/4\nL:1/4\nK:C\nV:Vocal\nC4 |\nV:Ins\nz4 |\n';
// Flushing asset files and committing SQLite writes can exceed one second on CI.
const assetPublicationWaitOptions = { timeout: 10_000 };

describe('desktop song generation', () => {
  it('resumes the remote task on reopen and publishes assets without changing the score', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openmusic-song-'));
    const baseURL = 'https://music.example.test/studio';
    const apiKey = 'integration-test-secret';
    const remoteId = '12ab'.repeat(8);
    const events: AppEvent[] = [];
    const calls: Array<{ path: string; method: string; idempotency?: string; body?: unknown }> = [];
    let finished = false;
    let offline = false;
    let backend: Backend | undefined;
    const options: BackendOptions = {
      dataRoot: join(root, 'data'),
      projectsDirectory: join(root, 'projects'),
      assetRoot: resolve(import.meta.dirname, '../public'),
      resolveProvider: async () => { throw new Error('No score model should be used'); },
      resolveMusicService: async () => {
        if (offline) throw new Error('The service is unavailable');
        return { baseURL, apiKey };
      },
      emit: event => events.push(event),
      musicPollIntervalMs: 15,
      musicFetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const headers = new Headers(init?.headers);
        const method = init?.method ?? 'GET';
        expect(headers.get('Authorization')).toBe(`Bearer ${apiKey}`);
        const route = '/studio/v1/jobs';
        if (path === route && method === 'POST') {
          calls.push({ path, method, idempotency: headers.get('Idempotency-Key') ?? undefined, body: JSON.parse(String(init?.body)) });
          return Response.json({ id: remoteId, status: 'queued', stage: 'queued', result: null }, { status: 202 });
        }
        calls.push({ path, method });
        if (path === `${route}/${remoteId}`) return Response.json(finished ? {
          id: remoteId, status: 'succeeded', stage: 'finished',
          result: { audio_url: `/v1/jobs/${remoteId}/audio`, score_url: `/v1/jobs/${remoteId}/score`, audio_seconds: 0.12, sample_rate: 48000 },
        } : { id: remoteId, status: 'queued', stage: 'queued', result: null });
        if (path === `${route}/${remoteId}/audio`) return new Response(flac, { headers: { 'content-type': 'audio/flac', 'content-length': String(flac.length) } });
        if (path === `${route}/${remoteId}/score`) return new Response(abc);
        throw new Error('Unexpected service request');
      },
    };
    try {
      backend = await createBackend(options);
      const song = scoreFixture();
      song.parts[0].measures = song.parts[0].measures.slice(0, 1);
      const before = await backend.importFile({ name: 'song.json', bytes: new TextEncoder().encode(JSON.stringify(song)) });
      const projectId = before.project.id;
      expect(before.recording).toBeUndefined();
      const soundfont = { name: 'Finger Bass', sf2Url: '/soundfont/freepats/Finger_Bass_YR.sf2', gain: 0.1, bank: 0, program: 0 };
      const partId = song.parts[0].partId;
      const wavRequest = {
        projectId, revisionId: before.revisions[0].id, format: 'wav' as const,
        mix: {
          tracks: [{ partId, volume: 100, muted: false, solo: false }],
          soundfont,
          trackSoundfonts: { [partId]: soundfont },
        },
      };
      const originalWav = await backend.invoke<'exports.create'>('exports.create', wavRequest);
      const requestId = randomUUID();
      const input = { projectId, requestId, baseURL, style: 'Mandarin folk', lyrics: '[Verse]\n月色落在窗前' };
      const run = await backend.invoke('music.create', input);
      expect(run.id).toBe(requestId);
      await vi.waitFor(async () => {
        const page = await backend!.invoke('music.list', { projectId });
        expect(page.runs[0]?.remoteId).toBe(remoteId);
      });
      expect(calls[0]).toMatchObject({
        method: 'POST', idempotency: expect.any(String),
        body: { n: 1, cot: 'full', style: input.style, lyrics: input.lyrics, seed: run.seed },
      });
      await backend.close();

      finished = true;
      backend = await createBackend(options);
      await backend.invoke('projects.open', { projectId, compact: true });
      await vi.waitFor(async () => {
        const page = await backend!.invoke('music.list', { projectId });
        expect(page.runs[0]).toMatchObject({ status: 'ready', score: { format: 'abc' }, audio: { format: 'flac' } });
      }, assetPublicationWaitOptions);
      const completed = (await backend.invoke('music.list', { projectId })).runs[0]!;
      const audioId = completed.audio!.id;
      const recording = { id: audioId, runId: requestId, durationSeconds: completed.audio!.durationSeconds };
      expect((await backend.invoke('projects.open', { projectId, compact: true })).recording).toEqual(recording);
      expect(calls.filter(call => call.method === 'POST')).toHaveLength(1);

      const newerId = randomUUID();
      await backend.invoke('music.create', { ...input, requestId: newerId });
      await vi.waitFor(async () => {
        expect((await backend!.invoke('music.get', { projectId, runId: newerId })).status).toBe('ready');
      }, assetPublicationWaitOptions);
      finished = false;
      const queuedId = randomUUID();
      await backend.invoke('music.create', { ...input, requestId: queuedId });
      await vi.waitFor(async () => {
        expect((await backend!.invoke('music.get', { projectId, runId: queuedId })).remoteId).toBe(remoteId);
      });
      expect((await backend.invoke('projects.open', { projectId })).recording?.id).toBe(newerId);
      const beforePrefer = events.length;
      await backend.invoke('music.prefer', { projectId, assetId: audioId });
      expect((await backend.invoke('music.list', { projectId })).preferredAudioId).toBe(audioId);
      expect(events.slice(beforePrefer)).toContainEqual(expect.objectContaining({
        type: 'music', projectId, runId: requestId, payload: { status: 'ready', recordingChanged: true },
      }));

      offline = true;
      const audio = await backend.musicAssetInfo(projectId, audioId);
      const score = await backend.musicAssetInfo(projectId, completed.score!.id);
      expect(await readFile(audio.path)).toEqual(Buffer.from(flac));
      expect(await readFile(score.path, 'utf8')).toBe(abc);
      const other = await backend.invoke('projects.create', { title: 'Other project', template: 'piano', constraints: '' });
      expect(other.recording).toBeUndefined();
      await expect(backend.musicAssetInfo(other.project.id, audioId)).rejects.toThrow();
      const after = await backend.invoke('projects.open', { projectId });
      expect(after.recording).toEqual(recording);
      expect(after.project.currentRevisionId).toBe(before.project.currentRevisionId);
      expect(after.revisions).toEqual(before.revisions);
      expect(after.artifacts.map(artifact => artifact.id)).toEqual([originalWav.id]);
      const repeatedWav = await backend.invoke<'exports.create'>('exports.create', wavRequest);
      expect(repeatedWav.sha256).toBe(originalWav.sha256);
      const replay = await backend.invoke('runs.events', { after: 0 });
      expect(replay).toEqual(expect.arrayContaining([expect.objectContaining({
        type: 'music', projectId, runId: requestId, payload: { status: 'ready' },
      })]));
      for (const stream of [events, replay]) {
        expect(JSON.stringify(stream)).not.toContain(input.lyrics);
        expect(JSON.stringify(stream)).not.toContain(apiKey);
      }
    } finally {
      await backend?.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('normalizes endpoint identities and rejects credential-bearing or insecure remote URLs', () => {
    expect(normalizeMusicServiceURL(' https://MUSIC.example.test:443/serve/ ')).toBe('https://music.example.test/serve');
    expect(normalizeMusicServiceURL('http://[::1]:8000/')).toBe('http://[::1]:8000');
    for (const value of ['http://music.example.test', 'https://user:pass@music.example.test', 'https://music.example.test/?token=1', 'https://music.example.test/#x', 'https:music.example.test']) {
      expect(() => normalizeMusicServiceURL(value)).toThrow();
    }
  });

  it('saves reviewed lyric lines for the exact local recording and rejects invalid boundaries', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openmusic-timed-lyrics-'));
    const baseURL = 'https://example.test';
    const remoteId = '12ab'.repeat(8);
    const lyrics = '[Verse]\r\n月色落在窗前\r\n\r\n[Chorus]\r\n月色落在窗前';
    const options: BackendOptions = {
      dataRoot: join(root, 'data'), projectsDirectory: join(root, 'projects'), assetRoot: root, emit: () => {},
      resolveProvider: async () => { throw new Error('Unexpected LLM call'); },
      resolveMusicService: async () => ({ baseURL, apiKey: 'test' }),
      musicFetch: async url => {
        const path = new URL(String(url)).pathname;
        if (path.endsWith('/audio')) return new Response(flac, { headers: { 'content-type': 'audio/flac' } });
        if (path.endsWith('/score')) return new Response(abc);
        return Response.json({ id: remoteId, status: 'succeeded', stage: 'finished' }, { status: 202 });
      },
    };
    let backend: Backend | undefined;
    try {
      backend = await createBackend(options);
      const { project } = await backend.invoke('projects.create', { title: 'Timed lyrics', template: 'band' });
      const assetId = randomUUID();
      const target = { projectId: project.id, assetId };
      const runTarget = { projectId: project.id, runId: assetId };
      await backend.invoke('music.create', { projectId: project.id, requestId: assetId, baseURL, style: 'Folk', lyrics });
      await vi.waitFor(async () => {
        expect((await backend!.invoke('music.get', runTarget)).status).toBe('ready');
      }, assetPublicationWaitOptions);
      const run = await backend.invoke('music.get', runTarget);
      expect(await backend.invoke('music.lyrics.get', target)).toEqual({ lyrics });
      await expect(backend.invoke('music.lyrics.get', { ...target, assetId: run.score!.id })).rejects.toThrow('该产物不支持歌词');
      const { project: other } = await backend.invoke('projects.create', { title: 'Other project', template: 'band' });
      await expect(backend.invoke('music.lyrics.get', { ...target, projectId: other.id })).rejects.toThrow();

      const lines = [{ text: '月色', startMs: 0, endMs: 20 }, { text: '待核对' }, { text: '落在窗前', startMs: 40, endMs: 120 }];
      expect(await backend.invoke('music.lyrics.save', { ...target, lines })).toEqual({ lyrics, lines });
      const invalid: MusicLyricLine[][] = [
        [{ text: '  ' }], [{ text: '第一行\n第二行' }], [{ text: '晚风', startMs: -1 }], [{ text: '晚风', startMs: 0.5 }],
        [{ text: '晚风', startMs: Number.MAX_SAFE_INTEGER + 1 }],
        [{ text: '晚风', endMs: 20 }], [{ text: '晚风', startMs: 20, endMs: 20 }],
        [{ text: '一', startMs: 20 }, { text: '二', startMs: 20 }], [{ text: '一', startMs: 20 }, { text: '二', startMs: 10 }],
        [{ text: '一', startMs: 10, endMs: 30 }, { text: '待核对' }, { text: '二', startMs: 20 }],
        [{ text: '晚风', startMs: 120 }], [{ text: '晚风', startMs: 100, endMs: 121 }],
        [{ text: '晚'.repeat(9_000) }, { text: '风'.repeat(9_000) }], Array.from({ length: 1_001 }, () => ({ text: '月' })),
      ];
      for (const rejected of invalid) await expect(backend.invoke('music.lyrics.save', { ...target, lines: rejected })).rejects.toThrow();
      expect(await backend.invoke('music.lyrics.get', target)).toEqual({ lyrics, lines });
      const draftLines = [{ text: '一', startMs: 1, endMs: 30 }, { text: '二', startMs: 30 }];
      expect(await Promise.all([
        backend.invoke('music.lyrics.save', { ...target, lines: draftLines }),
        backend.invoke('music.lyrics.save', { ...target, lines }),
      ])).toEqual([{ lyrics, lines: draftLines }, { lyrics, lines }]);
      expect((await backend.invoke('music.get', runTarget)).lyrics).toBe(lyrics);
      await backend.close();

      backend = await createBackend({ ...options, resolveMusicService: async () => { throw new Error('Offline'); } });
      expect(await backend.invoke('music.lyrics.get', target)).toEqual({ lyrics, lines });
      expect(await backend.invoke('music.lyrics.save', { ...target, lines: [] })).toEqual({ lyrics });
      expect(await backend.invoke('music.lyrics.get', target)).toEqual({ lyrics });
      await backend.invoke('music.lyrics.save', { ...target, lines });
      await backend.close();

      const store = new ProjectStore(project.directory);
      try {
        const audio = { ...store.require<AudioAsset>('music-asset', assetId), sha256: '0'.repeat(64) };
        store.transaction(() => {
          store.put('music-asset', assetId, audio);
          store.put('music-run', assetId, { ...store.require<MusicRun>('music-run', assetId), audio });
        });
      } finally { store.close(); }
      backend = await createBackend(options);
      expect(await backend.invoke('music.lyrics.get', target)).toEqual({ lyrics });
    } finally { await backend?.close(); await rm(root, { recursive: true, force: true }); }
  });

  it('creates one offline candidate from a verified take, reviews it, and reopens its sources and exports', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openmusic-from-song-'));
    const original = abc.replace('K:C', 'Q:1/4=100\nK:C').replace('C4 |', '"Cmaj7"C4 |');
    const baseURL = 'https://example.test';
    const remoteId = '1234'.repeat(8);
    const musicFetch = vi.fn<typeof fetch>(async url => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/audio')) return new Response(flac, { headers: { 'content-type': 'audio/flac' } });
      if (path.endsWith('/score')) return new Response(original);
      return Response.json({ id: remoteId, status: 'succeeded', stage: 'finished' }, { status: 202 });
    });
    const options: BackendOptions = {
      dataRoot: join(root, 'data'), projectsDirectory: join(root, 'projects'), assetRoot: root, emit: () => {},
      resolveProvider: async () => { throw new Error('Unexpected LLM call'); },
      resolveMusicService: async () => ({ baseURL, apiKey: 'test' }), musicFetch,
    };
    let backend = await createBackend(options);
    try {
      const before = await backend.invoke('projects.create', { title: 'Band', template: 'band', constraints: '' });
      const projectId = before.project.id, requestId = randomUUID();
      const input = { projectId, runId: requestId };
      await backend.invoke('music.create', { projectId, requestId, baseURL, style: 'Folk', lyrics: 'Original words' });
      await vi.waitFor(async () => {
        expect((await backend.invoke('music.get', input)).status).toBe('ready');
      }, assetPublicationWaitOptions);
      const take = await backend.invoke('music.get', input);
      const abcFile = await backend.musicAssetInfo(projectId, take.score!.id);
      await backend.close();
      backend = await createBackend({ ...options, resolveMusicService: async () => { throw new Error('Offline'); } });
      musicFetch.mockClear();
      await writeFile(abcFile.path, original.replace('Cmaj7', 'Dmaj7'));
      await expect(backend.invoke('music.createScore', input)).rejects.toThrow('完整性');
      expect((await backend.invoke('projects.page', { projectId, collection: 'candidates' })).candidates).toHaveLength(0);
      await writeFile(abcFile.path, original);
      const [first, retry] = await Promise.all([backend.invoke('music.createScore', input), backend.invoke('music.createScore', input)]);
      expect(retry.id).toBe(first.id);
      expect(first).toMatchObject({ source: 'song', status: 'candidate', parentId: before.project.currentRevisionId, musicRunId: requestId });
      expect(first.song.parts[0].measures[0].voices[0].beats[0].chord?.text).toBe('Cmaj7');
      expect((await backend.invoke('projects.open', { projectId })).project.currentRevisionId).toBe(before.project.currentRevisionId);
      expect((await backend.invoke('music.list', { projectId })).runs[0].scoreRevisionId).toBe(first.id);
      const other = await backend.invoke('projects.create', { title: 'Other', template: 'piano', constraints: '' });
      await expect(backend.invoke('music.createScore', { ...input, projectId: other.project.id })).rejects.toThrow();
      await backend.invoke('revisions.discard', { projectId, revisionId: first.id });
      expect((await backend.invoke('music.get', input)).scoreRevisionId).toBeUndefined();
      const candidate = await backend.invoke('music.createScore', input);
      expect(candidate.id).not.toBe(first.id);
      const imported = await backend.importFile({ name: 'saved.ABC', bytes: new TextEncoder().encode(original), projectId });
      expect(imported.revisions[0].source).toBe('import');
      const adopt = { projectId, revisionId: candidate.id, expectedCurrentRevisionId: imported.project.currentRevisionId };
      await expect(backend.invoke('revisions.adopt', adopt)).rejects.toThrow('旧版本');
      const accepted = await backend.invoke('revisions.adopt', { ...adopt, allowStaleBase: true });
      expect(accepted.musicRunId).toBe(requestId);
      const midi = await backend.invoke('exports.create', { projectId, revisionId: accepted.id, format: 'mid' });
      expect((await readFile(await backend.artifactPath(projectId, midi.id))).subarray(0, 4).toString()).toBe('MThd');
      await backend.close();
      const settings = { provider: 'openai-compatible', model: 'fixture', mode: 'json', apiKey: 'fixture', baseURL: 'http://127.0.0.1:1/v1' } as const;
      backend = await createBackend({
        ...options,
        resolveProvider: async () => ({
          profile: { id: 'fixture', name: 'Fixture', provider: settings.provider, model: settings.model, outputMode: settings.mode, hasKey: true, keyStorage: 'session' },
          models: { planner: settings, composer: settings, reviewer: settings },
        }),
        createModel: () => ({ async generate(call) {
          const { score } = call.context as { score: ReturnType<typeof createEditContext> };
          expect(score.parts.map(part => part.name)).toEqual(['Vocal']);
          const bar = score.parts[0].measures[0];
          expect(bar.music.voices[0].beats[0].chord?.text).toBe('Cmaj7');
          const edit = call.schema.parse({ operations: [{ type: 'setChord', beatId: bar.identity.voices[0].beats[0].id, value: 'Am7' }] });
          call.validate?.(edit);
          return edit;
        } }),
      });
      expect((await backend.invoke('music.createScore', input)).id).toBe(accepted.id);
      expect((await backend.invoke('projects.page', { projectId, collection: 'revisions', source: 'song' })).revisions?.map(v => v.id)).toEqual([accepted.id]);
      const vocal = accepted.identity!.entities[0];
      const run = await backend.invoke('runs.create', { projectId, profileId: 'fixture', kind: 'edit', prompt: '把第一小节的和弦改成 Am7',
        baseRevisionId: accepted.id, scope: { partIds: [vocal.id], measureIds: [vocal.measures[0].id] } });
      await backend.waitForRun(run.id);
      const detail = await backend.invoke('projects.open', { projectId });
      expect(detail.runs[0]).toMatchObject({ id: run.id, status: 'completed' });
      const edited = detail.revisions.find(revision => revision.id === detail.runs[0].candidateRevisionId)!;
      expect(edited).toMatchObject({ source: 'ai-edit', musicRunId: requestId, parentId: accepted.id, status: 'candidate' });
      expect(edited.song.parts[0].measures[0].voices[0].beats[0].chord?.text).toBe('Am7');
      expect(edited.song.parts[1]).toEqual(accepted.song.parts[1]);
      expect(detail.project.currentRevisionId).toBe(accepted.id);
      await backend.invoke('revisions.adopt', { projectId, revisionId: edited.id, expectedCurrentRevisionId: accepted.id });
      const restored = await backend.invoke('revisions.restore', { projectId, revisionId: accepted.id, expectedCurrentRevisionId: edited.id });
      expect(restored.musicRunId).toBe(requestId);
      expect(restored.song.parts[0].measures[0].voices[0].beats[0].chord?.text).toBe('Cmaj7');
      expect(await readFile((await backend.musicAssetInfo(projectId, take.audio!.id)).path)).toEqual(Buffer.from(flac));
      expect(await readFile(abcFile.path, 'utf8')).toBe(original);
      expect(musicFetch).not.toHaveBeenCalled();
    } finally { await backend.close(); await rm(root, { recursive: true, force: true }); }
  });
});
