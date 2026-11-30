import { constants } from 'node:fs';
import { copyFile, lstat, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { ArtifactFileInfo, ExportFormat } from '../shared/contracts';
import { matchesMusicFile, MUSIC_FILE_READ_FLAGS, type MusicFileInfo } from './music-preview';

type DeliveryFormat = ExportFormat | MusicFileInfo['format'];
type FileIntegrity = Pick<MusicFileInfo, 'bytes' | 'sha256'> & Partial<Pick<MusicFileInfo, 'identity'>>;
const activeCreditSaves = new Set<string>();

export function exportDialogOptions(artifact: { name: string; format: DeliveryFormat }, language: 'zh-CN' | 'en') {
  // Artifact metadata is a suggestion, never a path outside the user's choice.
  const music = artifact.format === 'flac' || artifact.format === 'abc';
  const cleaned = Array.from(basename(artifact.name.replace(/\\/g, '/')), character => character.charCodeAt(0) < 32 || '<>:"|?*'.includes(character) ? '-' : character).join('').replace(/[. ]+$/, '');
  const stem = cleaned.replace(music ? /\.(flac|abc)$/i : /\.(json|gp|mid|wav)$/i, '').slice(0, 160) || (music ? 'song' : 'score');
  return {
    title: music ? (language === 'en' ? 'Save generated file' : '保存生成文件') : (language === 'en' ? 'Export score' : '导出作品'),
    defaultPath: `${stem}.${artifact.format}`,
    filters: [{ name: artifact.format.toUpperCase(), extensions: [artifact.format] }],
  };
}

export function exportDestination(path: string, format: DeliveryFormat) {
  return extname(path) ? path : `${path}.${format}`;
}

/** Keep an existing destination intact until the complete copy is ready. */
export async function saveArtifactCopy(source: string, destination: string, integrity?: Pick<MusicFileInfo, 'bytes' | 'sha256' | 'identity'>) {
  if (resolve(source) === resolve(destination)) return;
  const temporary = join(dirname(destination), `.openmusic-export-${randomUUID()}.tmp`);
  try {
    if (integrity) await copyVerifiedFile(source, temporary, integrity);
    else await copyFile(source, temporary, constants.COPYFILE_EXCL);
    await rename(temporary, destination);
  } finally { await rm(temporary, { force: true }); }
}

export async function saveWavWithCredits(source: string, destination: string, wav: NonNullable<ArtifactFileInfo['wav']>) {
  if (resolve(source) === resolve(destination)) return;
  const creditsPath = destination.slice(0, destination.length - extname(destination).length) + '.credits.txt';
  const key = process.platform === 'win32' ? resolve(creditsPath).toLowerCase() : resolve(creditsPath);
  if (activeCreditSaves.has(key)) throw new Error('同名音源署名文件正在保存，请稍后重试。');
  activeCreditSaves.add(key);
  const temporary = join(dirname(destination), `.openmusic-export-${randomUUID()}.tmp`);
  const temporaryCredits = `${temporary}.credits`;
  const text = Buffer.from(wav.credits, 'utf8');
  let createdCredits = false;
  try {
    await copyVerifiedFile(source, temporary, wav);
    await writeFile(temporaryCredits, text, { flag: 'wx', mode: 0o600 });
    try {
      await copyFile(temporaryCredits, creditsPath, constants.COPYFILE_EXCL);
      createdCredits = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const existing = await lstat(creditsPath);
      if (!existing.isFile() || existing.size !== text.byteLength || !(await readFile(creditsPath)).equals(text))
        throw new Error('同名音源署名文件已存在，请选择另一个保存文件名。');
    }
    await rename(temporary, destination);
  } catch (error) {
    if (createdCredits) await rm(creditsPath, { force: true }).catch(() => undefined);
    throw error;
  } finally {
    await Promise.allSettled([rm(temporary, { force: true }), rm(temporaryCredits, { force: true })]);
    activeCreditSaves.delete(key);
  }
}

async function copyVerifiedFile(source: string, temporary: string, integrity: FileIntegrity) {
  const input = await open(source, MUSIC_FILE_READ_FLAGS);
  try {
    const stat = await input.stat();
    if (!stat.isFile() || stat.size !== integrity.bytes || (integrity.identity && !matchesMusicFile(stat, { bytes: integrity.bytes, identity: integrity.identity })))
      throw new Error('生成文件完整性校验失败');
    const output = await open(temporary, 'wx', 0o600);
    try {
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const chunk of input.createReadStream({ start: 0, end: integrity.bytes - 1, autoClose: false })) {
        bytes += chunk.length;
        hash.update(chunk);
        await output.writeFile(chunk);
      }
      if (bytes !== integrity.bytes || hash.digest('hex') !== integrity.sha256) throw new Error('生成文件完整性校验失败');
    } finally { await output.close(); }
  } finally { await input.close(); }
}
