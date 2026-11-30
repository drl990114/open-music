import { afterEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { exportDestination, exportDialogOptions, saveArtifactCopy, saveWavWithCredits } from '../apps/desktop/src/main/file-delivery';
const roots: string[] = [];
async function directory() { const root = await mkdtemp(join(tmpdir(), 'openmusic-delivery-')); roots.push(root); return root; }
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

it('suggests readable score names and confines suggestions to a filename', () => {
  expect(exportDialogOptions({ name: 'Evening study.mid', format: 'mid' }, 'en')).toEqual({ title: 'Export score', defaultPath: 'Evening study.mid', filters: [{ name: 'MID', extensions: ['mid'] }] });
  expect(exportDialogOptions({ name: '../../标题.json', format: 'json' }, 'zh-CN').defaultPath).toBe('标题.json');
  expect(exportDialogOptions({ name: 'C:\\folder\\Nocturne?.wav', format: 'wav' }, 'en').defaultPath).toBe('Nocturne-.wav');
});
it('adds the format extension to extensionless choices and preserves explicit names', () => {
  expect(exportDestination('/tmp/Melody', 'mid')).toBe('/tmp/Melody.mid');
  expect(exportDestination('/tmp/Melody.MID', 'mid')).toBe('/tmp/Melody.MID');
});
it('offers FLAC and ABC filename extensions for generated assets', () => {
  expect(exportDialogOptions({ name: 'YuE2.flac', format: 'flac' }, 'en')).toEqual({ title: 'Save generated file', defaultPath: 'YuE2.flac', filters: [{ name: 'FLAC', extensions: ['flac'] }] });
  expect(exportDialogOptions({ name: '../../track.abc', format: 'abc' }, 'zh-CN').defaultPath).toBe('track.abc');
  expect(exportDestination('/tmp/Track', 'abc')).toBe('/tmp/Track.abc');
});
it('replaces an existing export only after the complete copy is ready and cleans temporary files', async () => {
  const root = await directory(); const source = join(root, 'artifact.mid'); const destination = join(root, 'my-piece.mid');
  await writeFile(source, 'complete-new-file'); await writeFile(destination, 'previous-file');
  await saveArtifactCopy(source, destination);
  expect(await readFile(destination, 'utf8')).toBe('complete-new-file');
  await saveArtifactCopy(source, source); expect(await readFile(source, 'utf8')).toBe('complete-new-file');
  expect((await readdir(root)).filter(name => name.startsWith('.openmusic-export-'))).toEqual([]);
});
it('preserves the destination on copy failure and removes incomplete delivery files on rename failure', async () => {
  const root = await directory(); const source = join(root, 'artifact.json'); const destination = join(root, 'saved.json');
  await writeFile(destination, 'previous-file');
  await expect(saveArtifactCopy(join(root, 'missing'), destination)).rejects.toThrow();
  expect(await readFile(destination, 'utf8')).toBe('previous-file');
  await writeFile(source, 'complete'); const folder = join(root, 'folder'); await mkdir(folder);
  await expect(saveArtifactCopy(source, folder)).rejects.toThrow();
  expect(await readdir(folder)).toEqual([]);
  expect((await readdir(root)).filter(name => name.startsWith('.openmusic-export-'))).toEqual([]);
});
it('saves a verified generated file atomically and refuses a same-size replacement during the save dialog', async () => {
  const root = await directory();
  const source = join(root, 'source.flac');
  const destination = join(root, 'song.flac');
  const original = 'fLaC01234';
  await writeFile(source, original);
  const { dev, ino, mtimeMs, size } = await stat(source);
  const integrity = { bytes: size, sha256: createHash('sha256').update(original).digest('hex'), identity: { dev, ino, mtimeMs } };
  await saveArtifactCopy(source, destination, integrity);
  expect(await readFile(destination, 'utf8')).toBe(original);
  await rename(source, join(root, 'original.flac'));
  await writeFile(source, 'fLaC43210');
  await expect(saveArtifactCopy(source, destination, integrity)).rejects.toThrow('完整性校验失败');
  expect(await readFile(destination, 'utf8')).toBe(original);
  expect((await readdir(root)).filter(name => name.startsWith('.openmusic-export-'))).toEqual([]);
});

it('saves paired WAV credits using the chosen stem and permits retry with identical credits', async () => {
  const root = await directory();
  const source = join(root, 'artifact.wav');
  const destination = join(root, 'Renamed.wav');
  const wav = 'RIFF example';
  const info = { credits: '音源署名\n', bytes: Buffer.byteLength(wav), sha256: createHash('sha256').update(wav).digest('hex') };
  await writeFile(source, wav);
  await saveWavWithCredits(source, destination, info);
  await saveWavWithCredits(source, destination, info);
  expect(await readFile(destination, 'utf8')).toBe(wav);
  expect(await readFile(join(root, 'Renamed.credits.txt'), 'utf8')).toBe(info.credits);
  expect((await readdir(root)).sort()).toEqual(['Renamed.credits.txt', 'Renamed.wav', 'artifact.wav'].sort());
});

it('preserves existing files on a credits conflict and removes new credits when WAV delivery fails', async () => {
  const root = await directory();
  const source = join(root, 'artifact.wav');
  const wav = 'RIFF example';
  const info = { credits: 'Soundfont credits\n', bytes: Buffer.byteLength(wav), sha256: createHash('sha256').update(wav).digest('hex') };
  const occupied = join(root, 'Occupied.wav');
  const occupiedCredits = join(root, 'Occupied.credits.txt');
  const blocked = join(root, 'Blocked.wav');
  await writeFile(source, wav);
  await writeFile(occupied, 'previous recording');
  await writeFile(occupiedCredits, 'other credits');
  await mkdir(blocked);

  await expect(saveWavWithCredits(source, occupied, info)).rejects.toThrow('同名音源署名文件已存在');
  expect(await readFile(occupied, 'utf8')).toBe('previous recording');
  expect(await readFile(occupiedCredits, 'utf8')).toBe('other credits');
  await expect(saveWavWithCredits(source, blocked, info)).rejects.toThrow();
  expect((await readdir(root)).sort()).toEqual(['Blocked.wav', 'Occupied.credits.txt', 'Occupied.wav', 'artifact.wav'].sort());
});
