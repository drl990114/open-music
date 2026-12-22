import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
export const bundledSoundfont = {
  manifestPath: join(repoRoot, 'assets/soundfonts/recorded-gm/manifest.json'),
  outputPath: join(repoRoot, 'public/soundfont/recorded-gm/Recorded_GM.sf3'),
};

const hashPattern = /^[a-f0-9]{64}$/;
const validSize = (value) => Number.isSafeInteger(value) && value > 0;
export async function matchesAsset(path, bytes, sha256) {
  try {
    if ((await stat(path)).size !== bytes) return false;
    const hash = createHash('sha256');
    for await (const buffer of createReadStream(path)) hash.update(buffer);
    return hash.digest('hex') === sha256;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Reconstruct the reviewed bank without retaining a second full buffer in RAM.
 * Failed/missing chunks never overwrite a previously prepared bank. */
export async function prepareSoundfont({ manifestPath, outputPath }) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (!validSize(manifest.bytes) || !hashPattern.test(manifest.sha256)
    || !Array.isArray(manifest.chunks) || !manifest.chunks.length
    || manifest.chunks.some((part) => !/^[a-zA-Z0-9_.-]+$/.test(part.filename)
      || !validSize(part.bytes) || part.bytes > 64 * 1024 * 1024 || !hashPattern.test(part.sha256))
    || manifest.chunks.reduce((sum, part) => sum + part.bytes, 0) !== manifest.bytes)
    throw new Error('Invalid bundled soundfont manifest');
  if (await matchesAsset(outputPath, manifest.bytes, manifest.sha256)) return false;
  await mkdir(dirname(outputPath), { recursive: true });
  const temporary = `${outputPath}.${randomUUID()}.tmp`;
  let target;
  try {
    target = await open(temporary, 'wx');
    const wholeHash = createHash('sha256');
    for (const part of manifest.chunks) {
      const path = join(dirname(manifestPath), part.filename);
      if ((await stat(path)).size !== part.bytes)
        throw new Error(`Soundfont chunk size mismatch: ${part.filename}`);
      const hash = createHash('sha256');
      let size = 0;
      for await (const buffer of createReadStream(path)) {
        size += buffer.length;
        if (size > part.bytes) throw new Error(`Soundfont chunk changed: ${part.filename}`);
        hash.update(buffer);
        wholeHash.update(buffer);
        await target.writeFile(buffer);
      }
      if (size !== part.bytes || hash.digest('hex') !== part.sha256)
        throw new Error(`Soundfont chunk checksum mismatch: ${part.filename}`);
    }
    if (wholeHash.digest('hex') !== manifest.sha256)
      throw new Error('Bundled soundfont checksum mismatch');
    await target.sync();
    await target.close();
    target = undefined;
    await rename(temporary, outputPath);
    return true;
  } finally {
    await target?.close();
    await rm(temporary, { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const changed = await prepareSoundfont(bundledSoundfont);
  console.info(changed ? 'Prepared bundled recorded soundfont.' : 'Bundled recorded soundfont verified.');
}
