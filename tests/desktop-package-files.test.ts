import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import type { FileMatcher } from 'app-builder-lib/out/fileMatcher.js';
import { expect, it } from 'vitest';
import { build } from '../package.json';
import { checkPackagedRuntime } from '../scripts/packaged-dependencies';

// Use the pinned builder's actual config normalization and file selection.
// The module collector and the app walker use different matchers in builder 26.
const require = createRequire(import.meta.url);
const { doMergeConfigs } = require('app-builder-lib/out/util/config/config.js');
const { getMainFileMatchers, getNodeModuleFileMatcher } = require('app-builder-lib/out/fileMatcher.js');
const { NodeModuleCopyHelper } = require('app-builder-lib/out/util/NodeModuleCopyHelper.js');
const root = resolve(import.meta.dirname, '..');
const sqlite = join('node_modules', 'better-sqlite3');

it.each([
  ['mac', 'arm64', 'darwin-arm64.node'],
  ['mac', 'x64', 'darwin-x64.node'],
  ['win', 'x64', 'win32-x64.node'],
  ['linux', 'x64', 'linux-x64.node'],
])('collects only the SQLite runtime for %s %s without widening the app file set', async (os, arch, binary) => {
  const config = doMergeConfigs([structuredClone(build)]);
  const target = config[os];
  const info = {
    config, projectDir: root, buildResourcesDir: 'build', debugLogger: { isEnabled: false },
    appInfo: { type: 'module' }, getWorkspaceRoot: async () => root,
  };
  const expand = (pattern: string) => pattern.replaceAll('${arch}', arch);
  const out = join(root, 'release');
  const dest = join(out, 'resources', 'app');
  const matchers: FileMatcher[] = getMainFileMatchers(root, dest, expand, target, { info }, out, false);
  const filters = matchers.map(matcher => matcher.createFilter());
  const file = statSync(join(root, 'package.json'));
  const included = (path: string) => filters.some(filter => filter(join(root, path), file));
  for (const path of ['package.json', 'out/main/index.js', 'out/preload/index.cjs', 'out/renderer/index.html']) {
    expect(included(path), path).toBe(true);
  }
  expect(['apps/desktop/src/main/index.ts', 'out/.DS_Store', 'out/main/index.d.ts', 'public/soundfont/recorded-gm/Recorded_GM.sf3',
    'assets/soundfonts/recorded-gm/manifest.json', 'node_modules/better-sqlite3/src/better_sqlite3.cpp'].filter(included)).toEqual([]);

  const matcher = getNodeModuleFileMatcher(root, dest, expand, target, info);
  const collector = new NodeModuleCopyHelper(matcher, info);
  const dir = join(root, sqlite);
  const selected: string[] = await collector.collectNodeModules({ name: 'better-sqlite3', dir }, [], sqlite);
  const paths = selected.map(path => relative(dir, path).replaceAll('\\', '/'));
  expect(paths.filter(path => path.endsWith('.node'))).toEqual([`prebuilds/${binary}`]);
  expect(paths.filter(path => /^(deps|src|build)\//.test(path))).toEqual([]);
  expect(paths).toEqual(expect.arrayContaining(['LICENSE', 'package.json', 'lib/index.js', 'lib/binding.js', 'lib/database.js']));

  // Exercise only the host's binary, outside the checkout. A child process also
  // releases the loaded .node file before fixture cleanup on Windows.
  if (binary !== `${process.platform}-${process.arch}.node`) return;
  const cwd = mkdtempSync(join(tmpdir(), 'OpenMusic SQLite '));
  try {
    for (const path of paths) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      copyFileSync(join(dir, path), join(cwd, path));
    }
    execFileSync(process.execPath, ['-e', `
      const db = require('.')(':memory:');
      db.exec('CREATE TABLE notes (pitch INTEGER); INSERT INTO notes VALUES (60)');
      require('node:assert/strict').equal(db.prepare('SELECT pitch FROM notes').pluck().get(), 60);
      db.close();
    `], { cwd });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

it('retains English and Simplified Chinese using each platform’s Electron locale names', () => {
  const config = doMergeConfigs([structuredClone(build)]);
  expect(config.mac.electronLanguages ?? config.electronLanguages).toEqual(['en', 'zh_CN']);
  for (const os of ['win', 'linux']) {
    expect(config[os].electronLanguages ?? config.electronLanguages).toEqual(['en-US', 'zh-CN']);
  }
});

it.each(['darwin', 'linux', 'win32'] as const)('rejects extra SQLite files and missing or redundant %s language packs', platform => {
  const directory = mkdtempSync(join(tmpdir(), 'OpenMusic runtime '));
  try {
    const mac = platform === 'darwin';
    const resources = join(directory, mac ? 'Contents/Resources' : 'resources');
    const module = join(resources, 'app.asar.unpacked', sqlite);
    const prebuilds = join(module, 'prebuilds');
    const locales = mac ? join(directory, 'Contents/Frameworks/Electron Framework.framework/Resources') : join(directory, 'locales');
    const check = () => checkPackagedRuntime(resources, platform, 'x64');
    mkdirSync(prebuilds, { recursive: true });
    writeFileSync(join(prebuilds, `${platform}-x64.node`), 'native');
    function addLocale(name: string) {
      const dir = mac ? join(locales, `${name}.lproj`) : locales;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, mac ? 'locale.pak' : `${name}.pak`), 'strings');
    }
    addLocale(mac ? 'en' : 'en-US');
    expect(check).toThrow('Unexpected Electron locales');
    addLocale(mac ? 'zh_CN' : 'zh-CN');
    check();
    const foreign = join(prebuilds, 'linuxmusl-arm64.node');
    writeFileSync(foreign, 'foreign');
    expect(check).toThrow('Unexpected SQLite prebuilds');
    rmSync(foreign);
    mkdirSync(join(module, 'deps'));
    expect(check).toThrow('SQLite build files included');
    rmSync(join(module, 'deps'), { recursive: true });
    addLocale('fr');
    expect(check).toThrow('Unexpected Electron locales');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
