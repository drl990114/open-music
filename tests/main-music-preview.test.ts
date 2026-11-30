import { createHash } from 'node:crypto';
import { mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { MusicPreview, type MusicFileInfo } from '../apps/desktop/src/main/music-preview';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function fixture(contents: string | Buffer = 'fLaC0123456789') {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-preview-'));
  roots.push(root);
  const path = join(root, 'song.flac');
  await writeFile(path, contents);
  const { size, dev, ino, mtimeMs } = await stat(path);
  const info: MusicFileInfo = { path, name: 'song.flac', format: 'flac', bytes: size, sha256: createHash('sha256').update(contents).digest('hex'), identity: { dev, ino, mtimeMs } };
  return { info, root };
}

it('serves an opaque URL and supports bounded single range reads for FLAC audio', async () => {
  const { info } = await fixture();
  const preview = new MusicPreview();
  preview.activate('project-a');
  await expect(preview.authorize('project-b', async () => info)).rejects.toThrow('所属作品');
  await expect(preview.authorize('project-a', async () => ({ ...info, format: 'abc' }))).rejects.toThrow('不支持试听');
  const url = await preview.authorize('project-a', async () => info);
  expect(url).toMatch(/^openmusic:\/\/app\/__music\/[0-9a-f]{48}$/);
  expect(url).not.toContain(info.path);
  const response = await preview.serve(new Request(url, { headers: { Range: 'bytes=4-6' } }));
  expect(response.status).toBe(206);
  expect(response.headers.get('content-range')).toBe('bytes 4-6/14');
  expect(response.headers.get('content-type')).toBe('audio/flac');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.text()).toBe('012');
  const tail = await preview.serve(new Request(url, { headers: { Range: 'bytes=-2' } }));
  expect(await tail.text()).toBe('89');
  const openEnded = await preview.serve(new Request(url, { headers: { Range: 'bytes=12-' } }));
  expect(await openEnded.text()).toBe('89');
  const invalid = await preview.serve(new Request(url, { headers: { Range: 'bytes=0-1,5-8' } }));
  expect(invalid.status).toBe(416);
  expect(invalid.headers.get('content-range')).toBe('bytes */14');
  const head = await preview.serve(new Request(url, { method: 'HEAD' }));
  expect(head.status).toBe(200);
  expect(head.headers.get('content-length')).toBe('14');
  expect(head.body).toBeNull();
});

it('allows only the configured Vite origin and invalidates pending and active grants when cleared', async () => {
  const { info } = await fixture();
  const origin = 'http://localhost:4242';
  const preview = new MusicPreview(`${origin}/app`);
  preview.activate('project-a');
  let finish!: (value: MusicFileInfo) => void;
  const pending = preview.authorize('project-a', () => new Promise(resolve => { finish = resolve; }));
  preview.clear('project-a');
  finish(info);
  await expect(pending).rejects.toThrow('已关闭');
  const oldURL = await preview.authorize('project-a', async () => info);
  expect((await preview.serve(new Request(oldURL, { headers: { Origin: 'http://localhost:4243' } }))).status).toBe(403);
  expect((await preview.serve(new Request(oldURL, { headers: { Origin: 'http://localhost:4243', Referer: `${origin}/` } }))).status).toBe(403);
  expect((await preview.serve(new Request(oldURL, { headers: { Referer: 'http://localhost:4243/' } }))).status).toBe(403);
  expect((await preview.serve(new Request(oldURL))).status).toBe(403);
  const mediaRange = await preview.serve(new Request(oldURL, { headers: { Referer: `${origin}/`, Range: 'bytes=0-3' } }));
  expect(mediaRange.status).toBe(206);
  expect(mediaRange.headers.get('access-control-allow-origin')).toBe(origin);
  expect(await mediaRange.text()).toBe('fLaC');
  const nativeRange = await preview.serve(new Request(oldURL, { referrer: `${origin}/`, headers: { Range: 'bytes=0-3' } }));
  expect(nativeRange.status).toBe(206);
  expect(await nativeRange.text()).toBe('fLaC');
  const preflight = await preview.serve(new Request(oldURL, { method: 'OPTIONS', headers: { Origin: origin } }));
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-origin')).toBe(origin);
  preview.activate('project-b');
  const url = await preview.authorize('project-b', async () => info);
  preview.clear('project-a', true);
  const request = (url: string) => new Request(url, { method: 'HEAD', headers: { Origin: origin } });
  expect((await preview.serve(request(oldURL))).status).toBe(404);
  expect((await preview.serve(request(url))).status).toBe(200);
  preview.clear('project-b', true);
  expect((await preview.serve(request(url))).status).toBe(404);
  await expect(preview.authorize('project-b', async () => info)).rejects.toThrow('所属作品');
});

it('rejects a same-size replacement of an authorized file', async () => {
  const { info, root } = await fixture();
  const preview = new MusicPreview();
  preview.activate('project-a');
  const url = await preview.authorize('project-a', async () => info);
  await rename(info.path, join(root, 'verified.flac'));
  await writeFile(info.path, Buffer.alloc(info.bytes));
  expect((await preview.serve(new Request(url))).status).toBe(404);
});

it('closes unfinished file reads before a project move or shutdown', async () => {
  const { info } = await fixture(Buffer.alloc(4 * 1024 * 1024));
  const preview = new MusicPreview();
  preview.activate('project-a');
  const url = await preview.authorize('project-a', async () => info);
  const response = await preview.serve(new Request(url));
  expect(response.status).toBe(200);
  preview.clear('project-a');
  await preview.waitForReads();
  expect((await preview.serve(new Request(url))).status).toBe(404);
  await response.body?.cancel().catch(() => undefined);
});
