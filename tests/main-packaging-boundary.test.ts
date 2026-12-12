import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import config from '../electron.vite.config';
import { API_METHODS, isApiMethod, isBackendMethod } from '../apps/desktop/src/shared/contracts';
import packageJson from '../package.json';

const root = resolve(import.meta.dirname, '..');
async function sourceFiles(directory: string): Promise<string[]> {
  return (await Promise.all((await readdir(directory, { withFileTypes: true })).map(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  }))).flat();
}

it('bundles every source-only workspace package imported by the main process or its backend utility process', async () => {
  const mode = config.main?.build?.externalizeDeps;
  const bundled = mode && typeof mode === 'object' ? mode.exclude ?? [] : [];
  const files = (await Promise.all(['main', 'backend'].map(directory => sourceFiles(join(root, 'apps/desktop/src', directory))))).flat();
  const sourceOnlyImports = new Set<string>();
  for (const path of files) {
    const file = ts.createSourceFile(path, await readFile(path, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const statement of file.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.importClause?.isTypeOnly) continue;
      const bindings = statement.importClause?.namedBindings;
      if (!statement.importClause?.name && bindings && ts.isNamedImports(bindings) && bindings.elements.every(element => element.isTypeOnly)) continue;
      const name = statement.moduleSpecifier.text;
      if (!name.startsWith('@local-score/')) continue;
      const packageName = name.split('/').slice(0, 2).join('/');
      const manifest = JSON.parse(await readFile(join(root, 'packages', packageName.slice('@local-score/'.length), 'package.json'), 'utf8'));
      const subpath = name.slice(packageName.length);
      const entry = manifest.exports[subpath ? `.${subpath}` : '.'];
      expect(entry, `Missing workspace export ${name}`).toBeDefined();
      if (typeof entry === 'string' && /\.tsx?$/.test(entry)) sourceOnlyImports.add(packageName);
    }
  }
  expect(sourceOnlyImports.size).toBeGreaterThan(0);
  for (const name of sourceOnlyImports)
    expect(mode === false || bundled.includes(name), `${name} must be bundled; packaged Node cannot load workspace TypeScript exports`).toBe(true);
});

it('keeps native SQLite external and available as an unpacked production dependency', () => {
  const mode = config.main?.build?.externalizeDeps;
  expect(mode).not.toBe(false);
  if (mode && typeof mode === 'object') expect(mode.exclude ?? []).not.toContain('better-sqlite3');
  expect(packageJson.dependencies['better-sqlite3']).toBeTruthy();
  expect(packageJson.build.asarUnpack).toContain('**/*.node');
});

it('keeps the public command list exhaustive and worker-only methods private', () => {
  for (const method of API_METHODS) expect(isApiMethod(method)).toBe(true);
  for (const name of ['__importFile', '__testProvider', '__close', 'constructor', 'toString', null]) {
    expect(isApiMethod(name)).toBe(false);
    expect(isBackendMethod(name)).toBe(false);
  }
  expect(isBackendMethod('projects.page')).toBe(true);
  expect(isBackendMethod('providers.save')).toBe(false);
  expect(isBackendMethod('music.preview')).toBe(false);
  expect(isBackendMethod('exports.saveAs')).toBe(false);
});
