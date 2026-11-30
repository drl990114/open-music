import { readFile, writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// The upstream core bundle exists but 1.8.4 does not export it. Unlike the
// browser entry it does not register its own global Worker message handler.
// Keep the original one-field patch in patches/ for provenance and distribution.
const root = fileURLToPath(new URL('../node_modules/@coderline/alphatab/', import.meta.url));
const filename = join(root, 'package.json');
const source = JSON.parse(await readFile(filename, 'utf8'));
if (source.name !== '@coderline/alphatab' || source.version !== '1.8.4') throw new Error('Review the alphaTab core export patch before changing the pinned version.');
const core = { types: './dist/alphaTab.d.ts', import: './dist/alphaTab.core.mjs', require: './dist/alphaTab.core.mjs' };
for (const path of Object.values(core)) await access(join(dirname(filename), path));
if (source.exports['./core'] && JSON.stringify(source.exports['./core']) !== JSON.stringify(core)) throw new Error('Unexpected alphaTab core export; refusing to overwrite it.');
if (!source.exports['./core']) {
  source.exports['./core'] = core;
  await writeFile(filename, JSON.stringify(source, null, 4) + '\n');
}
