import { readFile, readdir } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import sqliteCheckpoint from '@langchain/langgraph-checkpoint-sqlite/package.json';
import config from '../electron.vite.config';
import { API_METHODS, isApiMethod, isBackendMethod } from '../apps/desktop/src/shared/contracts';
import packageJson from '../package.json';
import desktopManifest from '../apps/desktop/package.json';
import generationNode from '../packages/music-generation-node/package.json';

const root = resolve(import.meta.dirname, '..');

interface Workspace {
  directory: string;
  manifest: {
    name: string;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    exports?: Record<string, unknown>;
  };
}

function runtimeImports(path: string, source: string) {
  const imports = new Set<string>();
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : node;
      if (clause?.isTypeOnly) return;
      const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      const hasDefault = ts.isImportDeclaration(node) && node.importClause?.name;
      if (!hasDefault && bindings && 'elements' in bindings && bindings.elements.length && bindings.elements.every(item => item.isTypeOnly)) return;
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.add(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
      const [name] = node.arguments;
      if (name && ts.isStringLiteralLike(name)) imports.add(name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile(path, source, ts.ScriptTarget.Latest));
  return [...imports].filter(name => !name.startsWith('.') && !name.startsWith('@/') && !isBuiltin(name) && name !== 'electron');
}

it('recognizes lazy and re-exported runtime imports without requiring type-only packages', () => {
  expect(runtimeImports('fixture.ts', `
    import type { T } from 'types';
    export { type Alias } from 'types';
    import { type Shape, create } from '@sdk/client';
    export * from 'reexport';
    const load = () => import('lazy');
    require('native');
  `)).toEqual(['@sdk/client', 'reexport', 'lazy', 'native']);
});

it('declares runtime imports in the consuming package and bundles source-only workspace modules', async () => {
  const workspaces = new Map<string, Workspace>();
  for (const entry of await readdir(join(root, 'packages'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const directory = join(root, 'packages', entry.name);
    const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    workspaces.set(manifest.name, { directory, manifest });
  }

  const failures = new Set<string>();
  const desktop: Workspace = { directory: join(root, 'apps/desktop'), manifest: desktopManifest };
  for (const { directory, manifest } of [desktop, ...workspaces.values()]) {
    const source = join(directory, 'src');
    const declared = { ...manifest.dependencies, ...manifest.peerDependencies };
    for (const file of await readdir(source, { recursive: true })) {
      if (!/\.[cm]?[jt]sx?$/.test(file) || file.endsWith('.d.ts')) continue;
      const path = join(source, file);
      for (const name of runtimeImports(path, await readFile(path, 'utf8'))) {
        const specifier = name.split('?')[0];
        const dependency = specifier.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/');
        if (!Object.hasOwn(declared, dependency) && dependency !== manifest.name)
          failures.add(`${relative(root, path)} imports undeclared dependency ${dependency}`);
        const workspace = workspaces.get(dependency);
        if (!workspace) continue;
        const entry = workspace.manifest.exports?.['.' + specifier.slice(dependency.length)];
        if (!entry) failures.add(`Missing workspace export ${specifier}`);
        if (typeof entry === 'string' && /\.tsx?$/.test(entry) && Object.hasOwn(packageJson.dependencies, dependency))
          failures.add(`${dependency} must be bundled because its entry is TypeScript`);
      }
    }
  }
  expect([...failures]).toEqual([]);
});

it('externalizes only desktop host dependencies and unpacks native SQLite', () => {
  expect(packageJson.workspaces).toContain('apps/desktop');
  expect(config.main?.build?.externalizeDeps).toBe(true);
  expect(config.preload?.build?.externalizeDeps).toBe(false);
  expect(Object.keys(packageJson.dependencies).sort()).toEqual(Object.keys(desktopManifest.peerDependencies).sort());
  for (const name of Object.keys(packageJson.dependencies)) expect(desktopManifest.dependencies).not.toHaveProperty(name);
  expect(packageJson.dependencies['better-sqlite3']).toBeTruthy();
  expect(packageJson.build.asarUnpack).toContain('**/*.node');
});

it('owns the SQLite checkpointer and its required peers in the Node workflow package', () => {
  // npm must apply the host SQLite override to the same checkpointer we test here.
  expect(generationNode.dependencies['@langchain/langgraph-checkpoint-sqlite']).toBe(sqliteCheckpoint.version);
  expect(packageJson.devDependencies['@langchain/langgraph-checkpoint-sqlite']).toBe(sqliteCheckpoint.version);
  expect(packageJson.overrides['better-sqlite3']).toBe('$better-sqlite3');
  for (const peer of Object.keys(sqliteCheckpoint.peerDependencies)) {
    expect(generationNode.dependencies, `Missing workflow dependency ${peer}`).toHaveProperty(peer);
  }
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
