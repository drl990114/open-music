import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_YUE2_ABC_BYTES } from '@local-score/importers/yue2-abc';
import type { AudioAsset, MusicRun } from '../shared/contracts.ts';
import { MusicServiceError, responseSize } from './music-service.ts';
import { now, requireId, type ProjectStore } from './store.ts';

const audioLimit = 200 * 1024 * 1024;
const scoreLimit = MAX_YUE2_ABC_BYTES;
const formats = {
  flac: { limit: audioLimit, mimeTypes: ['audio/flac', 'audio/x-flac'], invalid: 'invalidAudio' },
  abc: { limit: scoreLimit, mimeTypes: ['text/plain', 'text/vnd.abc'], invalid: 'invalidScore' },
} as const;
const readOnlyFile = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

async function mediaDirectory(store: ProjectStore, create: boolean) {
  const root = store.directory;
  if (!(await lstat(root)).isDirectory()) throw new MusicServiceError('storage');
  const project = await realpath(root);
  const media = join(project, 'media');
  if (create) await mkdir(media, { recursive: true, mode: 0o700 });
  if (!(await lstat(media)).isDirectory() || await realpath(media) !== media) throw new MusicServiceError('storage');
  return media;
}

async function validateFlac(file: FileHandle, bytes: number) {
  const invalid = () => new MusicServiceError('invalidAudio');
  const header = Buffer.alloc(42);
  if ((await file.read(header, 0, header.length, 0)).bytesRead !== header.length
    || header.toString('ascii', 0, 4) !== 'fLaC'
    || (header[4] & 127) !== 0
    || header.readUIntBE(5, 3) !== 34) throw invalid();

  const sampleRate = header.readUIntBE(18, 3) >>> 4;
  const samples = (header[21] & 15) * 2 ** 32 + header.readUInt32BE(22);
  if (sampleRate < 1 || samples < 1) throw invalid();

  let position = header.length;
  let last = Boolean(header[4] & 128);
  const metadata = Buffer.alloc(4);
  for (let count = 0; !last; count++) {
    if (count === 128 || position + 4 >= bytes || (await file.read(metadata, 0, 4, position)).bytesRead !== 4) throw invalid();
    last = Boolean(metadata[0] & 128);
    if ((metadata[0] & 127) === 127) throw invalid();
    position += 4 + metadata.readUIntBE(1, 3);
  }
  const frame = Buffer.alloc(2);
  if (position + 6 >= bytes || (await file.read(frame, 0, 2, position)).bytesRead !== 2 || frame[0] !== 0xff || (frame[1] & 0xfe) !== 0xf8) throw invalid();
  return samples / sampleRate;
}

async function validateAbc(file: FileHandle, bytes: number) {
  const contents = Buffer.alloc(bytes);
  let offset = 0;
  while (offset < bytes) {
    const { bytesRead } = await file.read(contents, offset, bytes - offset, offset);
    if (!bytesRead) throw new MusicServiceError('invalidScore');
    offset += bytesRead;
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(contents);
  const invalidControl = contents.some(byte => (byte < 32 && ![9, 10, 13].includes(byte)) || byte === 127);
  if (!/^\s*X:[^\S\r\n]*\d+[^\S\r\n]*\r?\n/u.test(text) || invalidControl) throw new MusicServiceError('invalidScore');
}

export async function saveMusicAsset(
  store: ProjectStore, run: MusicRun, assetId: string, format: AudioAsset['format'], response: Response, signal: AbortSignal,
): Promise<AudioAsset> {
  const { limit, mimeTypes, invalid } = formats[format];
  const mimeType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (!response.body || !mimeTypes.some(mime => mime === mimeType)) throw new MusicServiceError(invalid);
  const expected = responseSize(response, limit);
  const name = `${requireId(assetId)}.${format}`;
  let media: string;
  let file: FileHandle;
  let temporary: string;
  try {
    media = await mediaDirectory(store, true);
    temporary = join(media, `.${name}.part`);
    // A retry of this same asset owns the deterministic temporary file left by a crash.
    await rm(temporary, { force: true });
    file = await open(temporary, 'wx+', 0o600);
  } catch { throw new MusicServiceError('storage'); }

  const hash = createHash('sha256');
  let bytes = 0;
  let durationSeconds: number | undefined;
  const reader = response.body.getReader();
  try {
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > limit) throw new MusicServiceError('limit');
        hash.update(value);
        try { await file.writeFile(value); } catch { throw new MusicServiceError('storage'); }
      }
      if (!bytes || (expected !== undefined && expected !== bytes)) throw new MusicServiceError(invalid);
      try {
        if (format === 'flac') durationSeconds = await validateFlac(file, bytes);
        else await validateAbc(file, bytes);
      } catch { throw new MusicServiceError(invalid); }
      signal.throwIfAborted();
      try { await file.sync(); } catch { throw new MusicServiceError('storage'); }
    } finally { await file.close(); }
    signal.throwIfAborted();
    try {
      if (await mediaDirectory(store, false) !== media) throw new MusicServiceError('storage');
      await rename(temporary, join(media, name));
    } catch { throw new MusicServiceError('storage'); }
  } finally {
    reader.releaseLock();
    await rm(temporary, { force: true }).catch(() => {});
  }
  return {
    id: assetId, projectId: run.projectId, runId: run.id, format,
    name: `YuE2-${run.id.slice(0, 8)}.${format}`, path: `media/${name}`, bytes,
    sha256: hash.digest('hex'), ...(durationSeconds !== undefined ? { durationSeconds } : {}), createdAt: now(),
  };
}

export async function verifyMusicAsset(store: ProjectStore, asset: AudioAsset, consume?: (chunk: Buffer) => void) {
  try {
    const { limit } = formats[asset.format];
    const expectedName = `${requireId(asset.id)}.${asset.format}`;
    if (asset.projectId !== store.project().id || asset.path !== `media/${expectedName}` || !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || asset.bytes > limit) throw new Error();
    const path = join(await mediaDirectory(store, false), expectedName);
    if (!(await lstat(path)).isFile() || await realpath(path) !== path) throw new Error();
    const file = await open(path, readOnlyFile);
    try {
      const before = await file.stat();
      if (!before.isFile() || before.size !== asset.bytes) throw new Error();
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const chunk of file.createReadStream({ autoClose: false, end: asset.bytes - 1 })) {
        bytes += (chunk as Buffer).byteLength;
        hash.update(chunk);
        consume?.(chunk as Buffer);
      }
      const after = await file.stat();
      if (after.size !== asset.bytes || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
        || before.dev !== after.dev || before.ino !== after.ino || bytes !== asset.bytes || hash.digest('hex') !== asset.sha256) throw new Error();
      return { path, name: asset.name, format: asset.format, bytes: asset.bytes, sha256: asset.sha256, identity: { dev: after.dev, ino: after.ino, mtimeMs: after.mtimeMs } };
    } finally { await file.close(); }
  } catch { throw new Error('成歌文件丢失或完整性校验失败。'); }
}
