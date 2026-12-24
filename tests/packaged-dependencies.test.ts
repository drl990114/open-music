import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { createPackage, uncache } from '@electron/asar';
import { expect, it } from 'vitest';
import { checkArchiveDependencies, checkRuntimeDependencies } from '../scripts/packaged-dependencies.ts';

it('resolves host dependencies independently and desktop source peers without unrelated workspaces', async () => {
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  expect(Object.keys(lock.packages).filter(path => path.endsWith('node_modules/better-sqlite3'))).toEqual(['node_modules/better-sqlite3']);
  checkRuntimeDependencies(new Map(Object.entries(lock.packages)), 'lockfile');
  checkRuntimeDependencies(new Map(Object.entries(lock.packages)), 'lockfile', ['apps/desktop']);
});

it('rejects a peer installed only by npm or by an unrelated workspace', () => {
  const packages = {
    '': { dependencies: { studio: '1' } },
    'node_modules/studio': { link: true, resolved: 'packages/studio' },
    'packages/studio': { dependencies: { checkpoint: '1' } },
    'node_modules/checkpoint': { peerDependencies: { core: '1' } },
    'node_modules/core': {},
    'apps/website': { dependencies: { core: '1' } },
  };
  expect(() => checkRuntimeDependencies(new Map(Object.entries(packages)), 'lockfile')).toThrow('checkpoint requires peer core');
  checkRuntimeDependencies(new Map(Object.entries({ ...packages, '': { dependencies: { studio: '1', core: '1' } } })), 'lockfile');
});

it('reports a missing transitive dependency and tolerates absent platform-specific dependencies', () => {
  const packages = {
    '': { dependencies: { studio: '1' } },
    'node_modules/studio': { dependencies: { renderer: '1' }, optionalDependencies: { platform: '1' } },
  };
  expect(() => checkRuntimeDependencies(new Map(Object.entries(packages)), 'archive')).toThrow('studio requires renderer');
  const nested = { ...packages, 'node_modules/studio/node_modules/renderer': {} };
  checkRuntimeDependencies(new Map(Object.entries(nested)), 'archive');
});

it('checks nested dependencies in the archive without falling back to the checkout or sibling packages', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'openmusic archive '));
  const source = join(directory, 'source');
  const archive = join(directory, 'app.asar');
  const dependencies = { left: '1', right: '1' };
  async function manifest(path: string, value: object) {
    await mkdir(join(source, path), { recursive: true });
    await writeFile(join(source, path, 'package.json'), JSON.stringify(value));
  }
  try {
    await manifest('', { dependencies });
    await manifest('node_modules/left', { dependencies: { '@langchain/core': '1' } });
    await manifest('node_modules/left/node_modules/@langchain/core', {});
    await manifest('node_modules/right', {
      peerDependencies: { '@langchain/core': '1', optional: '1' },
      peerDependenciesMeta: { optional: { optional: true } },
      optionalDependencies: { platform: '1' },
    });
    // createPackage returns the output stream while its last write may still be pending.
    await finished(await createPackage(source, archive));
    expect(() => checkArchiveDependencies(archive, dependencies)).toThrow('right requires peer @langchain/core');
    uncache(archive);
    await manifest('node_modules/@langchain/core', {});
    await manifest('node_modules/@langchain/core/dist', { type: 'module' });
    await finished(await createPackage(source, archive));
    checkArchiveDependencies(archive, dependencies);
    expect(() => checkArchiveDependencies(archive, { ...dependencies, updater: '1' })).toThrow('Packaged dependencies differ');
  } finally {
    uncache(archive);
    await rm(directory, { recursive: true, force: true });
  }
});
