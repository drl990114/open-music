import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { appendFile, copyFile, lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sparkleFeedName, validateSparklePublicKey, writeSparkleFeed } from './sparkle-feed.mjs';

const macArchitectures = ['arm64', 'x64'];

export function parseReleaseTag(tag) {
  if (typeof tag !== 'string' || tag.trim() !== tag || tag.includes('+'))
    throw new Error('RELEASE_TAG must be vX.Y.Z with an optional SemVer prerelease; build metadata is not supported.');
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/.exec(tag);
  if (!match || match[4]?.split('.').some(part => !part || (/^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))))
    throw new Error('RELEASE_TAG must be vX.Y.Z with a valid SemVer prerelease.');
  return { tag, version: tag.slice(1), prerelease: match[4] !== undefined };
}

function validateRepository(repository) {
  if (typeof repository !== 'string' || repository.trim() !== repository
    || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9_.-]{1,100}$/.test(repository)
    || ['.', '..'].includes(repository.split('/')[1]))
    throw new Error('GITHUB_REPOSITORY must be a GitHub owner/repository pair.');
  return repository;
}

export function validateReleaseMetadata({ tag, repository, packageVersion, lockfileVersion, lockPackageVersion, sha, tagSha }) {
  const release = parseReleaseTag(tag);
  validateRepository(repository);
  for (const [name, value] of [['package.json.version', packageVersion], ['package-lock.json.version', lockfileVersion], ["package-lock.json.packages[''].version", lockPackageVersion]]) {
    if (value !== release.version) throw new Error(`${name} must equal ${release.version}; received ${String(value)}.`);
  }
  if (typeof sha !== 'string' || typeof tagSha !== 'string'
    || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tagSha))
    throw new Error('HEAD and the existing release tag must resolve to valid Git commits.');
  if (sha !== tagSha) throw new Error(`The existing tag ${tag} does not point to HEAD.`);
  return { ...release, repository, sha };
}

export function updateChannel(tag) {
  const { version, prerelease } = parseReleaseTag(tag);
  return prerelease ? version.slice(version.indexOf('-') + 1).split('.')[0] : 'latest';
}

export function updateManifestName(tag, platform) {
  if (!['mac', 'win', 'linux'].includes(platform)) throw new Error(`Unsupported update platform: ${platform}`);
  return `${updateChannel(tag)}${platform === 'win' ? '' : `-${platform}`}.yml`;
}

export function expectedReleaseAssets(tag, target, updates = false, sparkle = false) {
  const { version, prerelease } = parseReleaseTag(tag);
  const targets = {
    'mac-arm64': [`OpenMusic-${version}-mac-arm64.dmg`, `OpenMusic-${version}-mac-arm64.zip`],
    'mac-x64': [`OpenMusic-${version}-mac-x64.dmg`, `OpenMusic-${version}-mac-x64.zip`],
    'win-x64': [`OpenMusic-${version}-win-x64-setup.exe`],
    // electron-builder expands the x64 architecture differently for these formats.
    'linux-x64': [`OpenMusic-${version}-linux-x86_64.AppImage`, `OpenMusic-${version}-linux-amd64.deb`],
  };
  if (updates) {
    for (const [key, names] of Object.entries(targets)) {
      names.push(...names.filter(name => /\.(zip|dmg|exe)$/.test(name)).map(name => `${name}.blockmap`));
      names.push(updateManifestName(tag, key.split('-')[0]));
    }
  }
  if (!target) {
    const names = [...new Set(Object.values(targets).flat())].sort();
    // Only the publish job creates appcasts. Native runners never sign archives.
    if (sparkle && updates && !prerelease) names.push(...macArchitectures.map(sparkleFeedName));
    return names;
  }
  const key = `${target.platform}-${target.arch}`;
  if (!Object.hasOwn(targets, key)) throw new Error(`Unsupported release target: ${key}.`);
  return targets[key];
}

async function lockedElectron(cwd, manifest, lock) {
  const version = manifest.devDependencies?.electron ?? manifest.dependencies?.electron;
  try { parseReleaseTag(`v${version}`); }
  catch { throw new Error('Electron must be pinned to an exact version in package.json before release.'); }
  const packageDirectory = join(cwd, 'node_modules', 'electron');
  const installed = JSON.parse(await readFile(join(packageDirectory, 'package.json'), 'utf8'));
  if (installed.version !== version || lock.packages?.['node_modules/electron']?.version !== version)
    throw new Error('Installed Electron and package-lock.json must match the exact package.json Electron version; run npm ci.');
  return { version, checksums: JSON.parse(await readFile(join(packageDirectory, 'checksums.json'), 'utf8')) };
}

function electronDownloadOptions(electron, build) {
  parseReleaseTag(`v${electron.version}`);
  if (build.electronVersion !== undefined && build.electronVersion !== electron.version)
    throw new Error('build.electronVersion must match the locked Electron package version.');
  const checksums = {};
  for (const target of ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64']) {
    const filename = `electron-v${electron.version}-${target}.zip`;
    const checksum = electron.checksums?.[filename];
    if (typeof checksum !== 'string' || !/^[a-f0-9]{64}$/.test(checksum))
      throw new Error(`The locked Electron package is missing a valid SHA-256 checksum for ${filename}.`);
    checksums[filename] = checksum;
  }
  // Electron's own install.js uses this npm-package checksum table. force:false
  // selects builder's @electron/get options without a fresh SHASUMS256 request;
  // mirrorOptions would discard checksums in builder 26.15's createDownloadOpts.
  return { force: false, checksums };
}

/** --config replaces package.json's build field, so carry the existing config forward. */
export async function prepareBuilderConfig({ repository, updateRepository, tag, build, outputPath, electron, releaseNotes, signingEnabled = false, notarizationEnabled = false, windowsSigningEnabled = false, sparklePublicKey, platform, arch }) {
  validateRepository(repository);
  if (updateRepository) validateRepository(updateRepository);
  if (!build || typeof build !== 'object' || Array.isArray(build)) throw new Error('package.json.build must be an object.');
  if (typeof outputPath !== 'string' || !outputPath.trim()) throw new Error('BUILDER_CONFIG is required for prepare.');
  if (notarizationEnabled && !signingEnabled) throw new Error('macOS notarization requires signing to be enabled.');
  const mac = { ...build.mac, type: 'distribution', forceCodeSigning: signingEnabled, hardenedRuntime: signingEnabled, notarize: notarizationEnabled };
  // An explicit ad-hoc identity disables certificate discovery. Signed jobs
  // must remove any inherited identity override so builder can discover it.
  if (signingEnabled) delete mac.identity;
  else mac.identity = '-';
  const config = {
    ...build,
    ...(electron ? { electronVersion: electron.version, electronDownload: electronDownloadOptions(electron, build) } : {}),
    mac,
    // Platform-specific false also overrides an inherited top-level setting;
    // a Mac certificate must never make an unsigned Windows job fail.
    win: { ...build.win, forceCodeSigning: windowsSigningEnabled },
    extraMetadata: {
      ...build.extraMetadata,
      homepage: `https://github.com/${repository}`,
      repository: { type: 'git', url: `https://github.com/${repository}.git` },
      author: { name: 'OpenMusic contributors' },
    },
    linux: { ...build.linux, maintainer: 'OpenMusic contributors' },
  };
  // Never inherit feed credentials or stale release destinations from build config.
  delete config.publish;
  delete config.extraMetadata.openMusicUpdates;
  for (const platform of ['mac', 'win', 'linux']) delete config[platform].publish;
  if (updateRepository) {
    const [owner, repo] = updateRepository.split('/');
    config.publish = { provider: 'github', owner, repo, channel: updateChannel(tag) };
    if (releaseNotes) config.releaseInfo = { ...build.releaseInfo, releaseNotes };
    config.extraMetadata.openMusicUpdates = { repository: updateRepository, macSigned: signingEnabled };
    config.generateUpdatesFilesForAllChannels = false;
    if (platform === 'mac' && sparklePublicKey && !parseReleaseTag(tag).prerelease) {
      const { applySparkleConfig } = await import('./sparkle-package.mjs');
      config.buildVersion = parseReleaseTag(tag).version;
      applySparkleConfig(config, { publicKey: validateSparklePublicKey(sparklePublicKey), arch, repository: updateRepository });
    }
  }
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(config, null, 2)}\n`, { flag: 'w' });
  return config;
}

export async function readReleaseNotes(changelogPath, version) {
  const changelog = await readFile(changelogPath, 'utf8');
  const { marked } = await import('marked');
  const tokens = marked.lexer(changelog);
  const isVersionHeading = token => token.type === 'heading' && token.depth === 2;
  const headings = tokens.filter(token => isVersionHeading(token) && token.text === version);
  if (headings.length !== 1) throw new Error(`Expected exactly one CHANGELOG.md section for ${version}.`);
  const start = tokens.indexOf(headings[0]);

  const notes = [];
  for (const token of tokens.slice(start + 1)) {
    if (isVersionHeading(token)) break;
    notes.push(token.raw);
  }
  const content = notes.join('').trim();
  if (!content) throw new Error(`Empty CHANGELOG.md section for ${version}.`);
  return content;
}

async function requireAsset(path) {
  let info;
  try { info = await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') throw new Error(`Missing release asset: ${path}`); throw error; }
  if (!info.isFile() || info.size === 0) throw new Error(`Release asset must be a non-empty regular file, not a symlink: ${path}`);
  return path;
}

async function requireEmptyDestination(directory) {
  await mkdir(directory, { recursive: true });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Release assets destination must be a real directory: ${directory}`);
  if ((await readdir(directory)).length) throw new Error(`Release assets destination must be empty: ${directory}`);
}

async function copyAssets(sources, destination) {
  await requireEmptyDestination(destination);
  for (const source of sources) await copyFile(source, join(destination, basename(source)), constants.COPYFILE_EXCL);
}

export async function stageReleaseAssets({ tag, platform, arch, releaseDirectory, assetsDirectory, updateRepository }) {
  if (updateRepository) validateRepository(updateRepository);
  const expected = expectedReleaseAssets(tag, { platform, arch }, !!updateRepository);
  const directory = await lstat(releaseDirectory);
  if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error(`Release source must be a real directory: ${releaseDirectory}`);
  const sources = await Promise.all(expected.map(name => requireAsset(join(releaseDirectory, name))));
  if (updateRepository) await validateUpdateManifest({ tag, platform, manifestPaths: [join(releaseDirectory, updateManifestName(tag, platform))],
    files: new Map(sources.map(path => [basename(path), path])), expectedInstallers: expectedReleaseAssets(tag, { platform, arch }) });
  await copyAssets(sources, assetsDirectory);
  return expected;
}

async function downloadedAssets(directory) {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Release downloads must be a real directory: ${directory}`);
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await downloadedAssets(path));
    else files.push(await requireAsset(path));
  }
  return files;
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/** Validate builder's manifest against actual bytes before merging or publishing. */
export async function validateUpdateManifest({ tag, platform, manifestPaths, files, expectedInstallers }) {
  const { load } = await import('js-yaml');
  const version = parseReleaseTag(tag).version;
  const entries = new Map();
  let first;
  for (const path of manifestPaths) {
    await requireAsset(path);
    const manifest = load(await readFile(path, 'utf8'));
    if (!manifest || typeof manifest !== 'object' || manifest.version !== version || !Array.isArray(manifest.files) || !manifest.files.length)
      throw new Error(`Invalid update manifest version or files: ${basename(path)}`);
    if (typeof manifest.releaseNotes !== 'string' || !manifest.releaseNotes.trim() || (first && first.releaseNotes !== manifest.releaseNotes))
      throw new Error(`Missing or inconsistent update release notes: ${basename(path)}`);
    first ??= manifest;
    for (const entry of manifest.files) {
      if (!entry || typeof entry.url !== 'string' || !expectedInstallers.includes(entry.url) || entries.has(entry.url))
        throw new Error(`Unexpected or duplicate update file: ${entry?.url}`);
      const artifact = files.get(entry.url);
      if (!artifact) throw new Error(`Missing update file: ${entry.url}`);
      const info = await lstat(await requireAsset(artifact));
      const hash = createHash('sha512');
      for await (const chunk of createReadStream(artifact)) hash.update(chunk);
      if (entry.sha512 !== hash.digest('base64') || entry.size !== info.size)
        throw new Error(`Update checksum or size mismatch: ${entry.url}`);
      entries.set(entry.url, entry);
    }
    // The legacy descriptor still emitted by builder must agree with files[].
    if (manifest.path !== undefined || manifest.sha512 !== undefined) {
      const legacy = manifest.files.find(entry => entry.url === manifest.path);
      if (!legacy || legacy.sha512 !== manifest.sha512) throw new Error(`Inconsistent legacy update descriptor: ${basename(path)}`);
    }
  }
  const missing = expectedInstallers.filter(name => !entries.has(name));
  if (missing.length) throw new Error(`Missing update manifest files: ${missing.join(', ')}`);
  const sorted = [...entries.values()].sort((a, b) => Number(!a.url.endsWith('.zip')) - Number(!b.url.endsWith('.zip')) || a.url.localeCompare(b.url));
  if (!sorted.length || !['mac', 'win', 'linux'].includes(platform)) throw new Error('Invalid update manifest platform');
  // Keep optional builder fields (including embedded block-map sizes) and make
  // ZIP the legacy mac descriptor, as electron-builder does in a single job.
  return { ...first, files: sorted, path: sorted[0].url, sha512: sorted[0].sha512 };
}

export async function collectReleaseAssets({ tag, releaseDirectory, assetsDirectory, updateRepository }) {
  if (updateRepository) validateRepository(updateRepository);
  const expected = expectedReleaseAssets(tag, undefined, !!updateRepository);
  const found = new Map();
  const macManifests = [];
  for (const path of await downloadedAssets(releaseDirectory)) {
    const name = basename(path);
    if (!expected.includes(name)) throw new Error(`Unexpected release asset: ${name}`);
    if (updateRepository && name === updateManifestName(tag, 'mac')) { macManifests.push(path); continue; }
    if (found.has(name)) throw new Error(`Duplicate release asset: ${name}`);
    found.set(name, path);
  }
  if (updateRepository) {
    if (macManifests.length !== 2) throw new Error('Expected one macOS update manifest from each architecture job.');
    found.set(updateManifestName(tag, 'mac'), macManifests[0]);
  }
  const missing = expected.filter(name => !found.has(name));
  if (missing.length) throw new Error(`Missing release assets: ${missing.join(', ')}`);
  let mergedMac;
  if (updateRepository) {
    for (const platform of ['mac', 'win', 'linux']) {
      const manifest = await validateUpdateManifest({ tag, platform, files: found,
        manifestPaths: platform === 'mac' ? macManifests : [found.get(updateManifestName(tag, platform))],
        expectedInstallers: expectedReleaseAssets(tag).filter(name => name.includes(`-${platform}-`)) });
      if (platform === 'mac') mergedMac = manifest;
    }
  }
  const macName = updateManifestName(tag, 'mac');
  await copyAssets(expected.filter(name => !mergedMac || name !== macName).map(name => found.get(name)), assetsDirectory);
  if (mergedMac) {
    const { dump } = await import('js-yaml');
    await writeFile(join(assetsDirectory, macName), dump(mergedMac, { lineWidth: -1, noRefs: true }), { flag: 'wx' });
  }
  const checksums = [];
  for (const name of expected) checksums.push(`${await sha256(join(assetsDirectory, name))}  ${name}\n`);
  await writeFile(join(assetsDirectory, 'SHA256SUMS'), checksums.join(''), { flag: 'wx' });
  return [...expected, 'SHA256SUMS'];
}

function gitCommit(cwd, ref) {
  try { return execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch { throw new Error(`Could not resolve existing Git reference ${ref}; fetch the release tag and its commit first.`); }
}

// Keep the signing process free of npm dependencies and never expose the
// private key to native build jobs, archive extraction, or the upload action.
async function signSparkleAssets({ tag, updateRepository, assetsDirectory, publicKey, privateKey, notesPath }) {
  if (!publicKey || !privateKey) throw new Error('Sparkle signing requires a stable update release and both Sparkle keys.');
  const { version } = parseReleaseTag(tag);
  const releaseNotes = await readFile(await requireAsset(notesPath), 'utf8');
  const sums = await requireAsset(join(assetsDirectory, 'SHA256SUMS'));
  const names = [];
  for (const arch of macArchitectures) {
    const name = sparkleFeedName(arch);
    const outputPath = join(assetsDirectory, name);
    const archivePath = await requireAsset(join(assetsDirectory, `OpenMusic-${version}-mac-${arch}.zip`));
    await writeSparkleFeed({ tag, arch, repository: updateRepository, publicKey, privateKey, archivePath, outputPath, releaseNotes });
    await appendFile(sums, `${await sha256(outputPath)}  ${name}\n`);
    names.push(name);
  }
  return names;
}

export async function main(argv = process.argv.slice(2), { cwd = process.cwd(), env = process.env, readGitCommit = gitCommit } = {}) {
  const [command] = argv;
  if (argv.length !== 1 || !['validate', 'prepare', 'stage', 'collect', 'sign-sparkle'].includes(command))
    throw new Error('Usage: node scripts/release.mjs <validate|prepare|stage|collect|sign-sparkle>');
  // Validate even for staging/collection before using the tag in a filename.
  const release = parseReleaseTag(env.RELEASE_TAG);
  const updateRepository = env.UPDATE_REPOSITORY || (env.REPOSITORY_VISIBILITY === 'public' ? env.GITHUB_REPOSITORY : undefined);
  if (updateRepository) validateRepository(updateRepository);
  const sparklePublicKey = updateRepository && !release.prerelease && env.SPARKLE_PUBLIC_KEY
    ? validateSparklePublicKey(env.SPARKLE_PUBLIC_KEY) : undefined;
  const assetsDirectory = resolve(cwd, env.RELEASE_ASSETS_DIR || 'release-assets');
  const notesPath = join(cwd, 'release-sparkle-notes.md');
  if (command === 'stage') return stageReleaseAssets({
    tag: release.tag, platform: env.RELEASE_PLATFORM, arch: env.RELEASE_ARCH, updateRepository,
    releaseDirectory: resolve(cwd, env.RELEASE_DIR || 'release'), assetsDirectory,
  });
  if (command === 'collect') {
    const names = await collectReleaseAssets({ tag: release.tag, updateRepository, releaseDirectory: resolve(cwd, env.RELEASE_DIR || 'release'), assetsDirectory });
    if (sparklePublicKey) await writeFile(notesPath, await readReleaseNotes(join(cwd, 'CHANGELOG.md'), release.version), { flag: 'wx' });
    return names;
  }
  if (command === 'sign-sparkle') return signSparkleAssets({
    tag: release.tag, updateRepository, assetsDirectory, publicKey: sparklePublicKey, privateKey: env.SPARKLE_PRIVATE_KEY, notesPath,
  });
  const [manifest, lock] = await Promise.all(['package.json', 'package-lock.json'].map(async name => JSON.parse(await readFile(join(cwd, name), 'utf8'))));
  const metadata = validateReleaseMetadata({
    tag: release.tag, repository: env.GITHUB_REPOSITORY,
    packageVersion: manifest.version, lockfileVersion: lock.version, lockPackageVersion: lock.packages?.['']?.version,
    sha: readGitCommit(cwd, 'HEAD'), tagSha: readGitCommit(cwd, `refs/tags/${release.tag}`),
  });
  if (command === 'prepare') await prepareBuilderConfig({
    repository: metadata.repository, updateRepository, tag: release.tag, build: manifest.build, outputPath: env.BUILDER_CONFIG ? resolve(cwd, env.BUILDER_CONFIG) : undefined,
    sparklePublicKey, platform: env.RELEASE_PLATFORM, arch: env.RELEASE_ARCH,
    electron: await lockedElectron(cwd, manifest, lock),
    releaseNotes: updateRepository ? await readReleaseNotes(join(cwd, 'CHANGELOG.md'), metadata.version) : undefined,
    signingEnabled: env.MAC_SIGNING_ENABLED === 'true', notarizationEnabled: env.MAC_NOTARIZATION_ENABLED === 'true', windowsSigningEnabled: env.WIN_SIGNING_ENABLED === 'true',
  });
  if (env.GITHUB_OUTPUT) {
    await appendFile(env.GITHUB_OUTPUT, `tag=${metadata.tag}\nversion=${metadata.version}\nprerelease=${metadata.prerelease}\nsha=${metadata.sha}\nupdate_repository=${updateRepository || ''}\n`);
    if (sparklePublicKey) await appendFile(env.GITHUB_OUTPUT, `sparkle_public_key=${sparklePublicKey}\n`);
  }
  return metadata;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(result => console.info(JSON.stringify(result))).catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
