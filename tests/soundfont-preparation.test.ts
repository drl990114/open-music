import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { prepareSoundfont } from '../scripts/prepare-soundfonts.mjs';

const directories: string[] = [];
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'openmusic-font-chunks-'));
  directories.push(directory);
  const chunks = [Buffer.from('RIFF test bank '), Buffer.from('second chunk'), Buffer.from(' remaining samples')];
  const bytes = Buffer.concat(chunks);
  const manifest = { bytes: bytes.length, sha256: hash(bytes), chunks: chunks.map((chunk, i) => ({ filename: `bank.${i}.part`, bytes: chunk.length, sha256: hash(chunk) })) };
  const manifestPath = join(directory, 'manifest.json');
  await Promise.all(chunks.map((chunk, i) => writeFile(join(directory, manifest.chunks[i].filename), chunk)));
  await writeFile(manifestPath, JSON.stringify(manifest));
  return { directory, bytes, manifest, manifestPath, outputPath: join(directory, 'bank.sf3') };
}

it('reassembles exact bytes once and leaves a verified bank untouched on subsequent installs', async () => {
  const input = await fixture();
  expect(await prepareSoundfont(input)).toBe(true);
  expect(await readFile(input.outputPath)).toEqual(input.bytes);
  const previous = await stat(input.outputPath);
  // A verified output is sufficient; source chunks need not be read again.
  await rm(join(input.directory, input.manifest.chunks[0].filename));
  expect(await prepareSoundfont(input)).toBe(false);
  expect((await stat(input.outputPath)).mtimeMs).toBe(previous.mtimeMs);
});

it.each(['missing', 'corrupt', 'whole-hash'] as const)('preserves the existing bank and removes temporary output after %s source failure', async failure => {
  const input = await fixture();
  const previous = Buffer.from('existing bank remains available');
  await writeFile(input.outputPath, previous);
  const chunk = join(input.directory, input.manifest.chunks[1].filename);
  if (failure === 'missing') await rm(chunk);
  else if (failure === 'corrupt') await writeFile(chunk, Buffer.alloc(input.manifest.chunks[1].bytes, 13));
  else {
    input.manifest.sha256 = '0'.repeat(64);
    await writeFile(input.manifestPath, JSON.stringify(input.manifest));
  }
  await expect(prepareSoundfont(input)).rejects.toThrow();
  expect(await readFile(input.outputPath)).toEqual(previous);
  expect((await readdir(input.directory)).some(filename => filename.endsWith('.tmp'))).toBe(false);
});

it('replaces a damaged prepared bank only after validating all source chunks', async () => {
  const input = await fixture();
  await writeFile(input.outputPath, Buffer.alloc(input.bytes.length, 0));
  expect(await prepareSoundfont(input)).toBe(true);
  expect(await readFile(input.outputPath)).toEqual(input.bytes);
});
