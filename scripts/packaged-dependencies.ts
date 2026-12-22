import { extractFile, listPackage } from '@electron/asar';
import { deepStrictEqual } from 'node:assert';
import { posix } from 'node:path';

interface Manifest {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  link?: boolean;
  resolved?: string;
}

// Both npm's lockfile and the archive describe a tree of package directories.
// Restrict resolution to that tree. Node's normal lookup can reach the checkout.
export function checkRuntimeDependencies(packages: Map<string, Manifest>, source: 'lockfile' | 'archive', workspaces: readonly string[] = []) {
  function lookup(owner: string, name: string) {
    let directory = owner;
    while (true) {
      const path = posix.join(directory, 'node_modules', name);
      const entry = packages.get(path);
      if (entry) return entry.link ? entry.resolved : path;
      if (!directory) return;
      directory = posix.dirname(directory);
      if (directory === '.') directory = '';
    }
  }

  const missing = new Set<string>();
  const reachable = new Set(['', ...workspaces]);
  // Check the production host on its own, or include selected source workspaces.
  // For an actual archive, check all included packages, even extra files.
  if (source === 'archive') for (const directory of packages.keys()) reachable.add(directory);
  for (const directory of reachable) {
    const pkg = packages.get(directory);
    if (!pkg) throw new Error(`Missing package manifest at ${directory || 'app root'}`);
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      if (pkg.optionalDependencies?.[name]) continue;
      const resolved = lookup(directory, name);
      if (resolved) reachable.add(resolved);
      else missing.add(`${directory || 'app'} requires ${name}`);
    }
  }
  for (const directory of reachable) {
    const pkg = packages.get(directory)!;
    for (const name of Object.keys(pkg.peerDependencies ?? {})) {
      if (pkg.peerDependenciesMeta?.[name]?.optional) continue;
      const resolved = lookup(directory, name);
      if (!resolved || !reachable.has(resolved)) missing.add(`${directory || 'app'} requires peer ${name}`);
    }
  }
  if (missing.size) throw new Error(`Missing desktop runtime dependencies\n${[...missing].join('\n')}`);
}

export function checkArchiveDependencies(archive: string, hostDependencies: Record<string, string>) {
  const packages = new Map<string, Manifest>();
  for (const file of listPackage(archive, { isPack: false })) {
    // ASAR reads native paths on Windows. Normalize only the dependency keys.
    const nativePath = file.slice(1);
    const path = nativePath.replaceAll('\\', '/');
    // Exclude subpath markers such as zod/v4/package.json.
    if (!/^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)*package\.json$/.test(path)) continue;
    const directory = path === 'package.json' ? '' : posix.dirname(path);
    packages.set(directory, JSON.parse(extractFile(archive, nativePath).toString('utf8')));
  }
  checkRuntimeDependencies(packages, 'archive');
  // A stale or stripped manifest can otherwise hide a missing external dependency.
  deepStrictEqual(packages.get('')?.dependencies, hostDependencies, 'Packaged dependencies differ from the desktop host');
}
