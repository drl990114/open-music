import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectReleaseAssets, expectedReleaseAssets, main, parseReleaseTag, prepareBuilderConfig, stageReleaseAssets, updateManifestName, validateReleaseMetadata } from '../scripts/release.mjs';
import { verifySparkleFeed } from '../scripts/sparkle-feed.mjs';

const roots: string[] = [];
const tag = 'v1.2.3-rc.1';
const sha = 'a'.repeat(40);
const valid = { tag, repository: 'open-music/openmusic', packageVersion: '1.2.3-rc.1', lockfileVersion: '1.2.3-rc.1', lockPackageVersion: '1.2.3-rc.1', sha, tagSha: sha };
const electronVersion = '45.0.0';
const electronChecksums = Object.fromEntries(['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64'].map((target, index) => [`electron-v${electronVersion}-${target}.zip`, `${index}`.repeat(64)]));
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-release-')); roots.push(root);
  const releaseDirectory = join(root, 'downloads'), assetsDirectory = join(root, 'release-assets');
  await mkdir(releaseDirectory);
  return { root, tag, releaseDirectory, assetsDirectory };
}
async function asset(directory: string, name: string, content = `installer ${name}`) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, name), content);
}
async function releaseProject(root: string, versions: { declared?: string; installed?: string; locked?: string } = {}) {
  await asset(root, 'CHANGELOG.md', `## ${valid.packageVersion}\n\n- Changes for desktop users.`);
  await writeFile(join(root, 'package.json'), JSON.stringify({ version: valid.packageVersion, devDependencies: { electron: versions.declared ?? electronVersion }, build: { appId: 'app.openmusic.desktop' } }));
  await writeFile(join(root, 'package-lock.json'), JSON.stringify({ version: valid.lockfileVersion, packages: { '': { version: valid.lockPackageVersion }, 'node_modules/electron': { version: versions.locked ?? electronVersion } } }));
  const directory = join(root, 'node_modules', 'electron');
  await asset(directory, 'package.json', JSON.stringify({ name: 'electron', version: versions.installed ?? electronVersion }));
  await asset(directory, 'checksums.json', JSON.stringify(electronChecksums));
}
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

describe('release identity and builder metadata', () => {
  it('accepts stable and SemVer prerelease tags, including hyphenated identifiers', () => {
    expect(parseReleaseTag('v0.1.0')).toEqual({ tag: 'v0.1.0', version: '0.1.0', prerelease: false });
    expect(parseReleaseTag('v1.2.3-beta-test.0')).toEqual({ tag: 'v1.2.3-beta-test.0', version: '1.2.3-beta-test.0', prerelease: true });
  });
  it.each(['1.2.3', 'v01.2.3', 'v1.02.3', 'v1.2.03', 'v1.2', 'v1.2.3-', 'v1.2.3-alpha..1', 'v1.2.3-01', 'v1.2.3-alpha.01', 'v1.2.3+sha', 'v1.2.3-rc+sha', 'v1.2.3\n', 'v1.2.3/../../other'])('rejects malformed or unsupported tag %s', value => {
    expect(() => parseReleaseTag(value)).toThrow('RELEASE_TAG');
  });
  it('requires all three package versions, a repository pair and the existing tag commit to match HEAD', () => {
    expect(validateReleaseMetadata(valid)).toEqual({ tag, version: '1.2.3-rc.1', prerelease: true, repository: valid.repository, sha });
    for (const field of ['packageVersion', 'lockfileVersion', 'lockPackageVersion']) expect(() => validateReleaseMetadata({ ...valid, [field]: '1.2.2' })).toThrow('must equal');
    for (const repository of ['', 'https://github.com/owner/repo', 'owner/repo/extra', 'owner/..', 'owner/repo\n', '-owner/repo']) expect(() => validateReleaseMetadata({ ...valid, repository })).toThrow('GITHUB_REPOSITORY');
    expect(() => validateReleaseMetadata({ ...valid, tagSha: 'b'.repeat(40) })).toThrow('does not point to HEAD');
    expect(() => validateReleaseMetadata({ ...valid, tagSha: '' })).toThrow('valid Git commits');
  });
  it('prepares external config without losing targets or adding publish settings or fake email', async () => {
    const f = await fixture();
    const build = { appId: 'app.openmusic.desktop', files: ['out/**/*'], linux: { target: ['deb'], category: 'AudioVideo' }, extraMetadata: { custom: true } };
    const outputPath = join(f.root, 'builder', 'override.json');
    const config = await prepareBuilderConfig({ repository: valid.repository, build, outputPath });
    expect(config).toMatchObject({ ...build, extraMetadata: { custom: true, homepage: 'https://github.com/open-music/openmusic', repository: { type: 'git', url: 'https://github.com/open-music/openmusic.git' }, author: { name: 'OpenMusic contributors' } }, linux: { target: ['deb'], maintainer: 'OpenMusic contributors' } });
    expect(config).not.toHaveProperty('publish');
    expect(config).not.toHaveProperty('extraMetadata.author.email');
    expect(JSON.parse(await readFile(outputPath, 'utf8'))).toEqual(config);
    expect(build.linux).not.toHaveProperty('maintainer');
  });
  it('validates git references and emits safe GitHub outputs through the CLI entrypoint', async () => {
    const f = await fixture();
    await releaseProject(f.root);
    const githubOutput = join(f.root, 'github-output');
    const readGitCommit = vi.fn(() => sha);
    const env = { RELEASE_TAG: tag, GITHUB_REPOSITORY: valid.repository, GITHUB_OUTPUT: githubOutput, BUILDER_CONFIG: join(f.root, 'builder.json'), WIN_SIGNING_ENABLED: 'true' };
    await main(['prepare'], { cwd: f.root, env, readGitCommit });
    expect(readGitCommit.mock.calls).toEqual([[f.root, 'HEAD'], [f.root, `refs/tags/${tag}`]]);
    expect(await readFile(githubOutput, 'utf8')).toBe(`tag=${tag}\nversion=1.2.3-rc.1\nprerelease=true\nsha=${sha}\nupdate_repository=\n`);
    expect(JSON.parse(await readFile(env.BUILDER_CONFIG, 'utf8'))).toMatchObject({ mac: { forceCodeSigning: false }, win: { forceCodeSigning: true }, electronVersion, electronDownload: { force: false, checksums: electronChecksums } });
    await expect(main(['validate'], { cwd: f.root, env, readGitCommit: (_cwd, ref) => ref === 'HEAD' ? sha : 'b'.repeat(40) })).rejects.toThrow('does not point to HEAD');
  });
  it('writes only the tagged version’s changelog entry into the update configuration', async () => {
    const f = await fixture();
    await releaseProject(f.root);
    const notes = '### Score editing\n\n- **修复** 导入曲谱。\n\n```md\n## Example heading\n```';
    const changelog = ['# 更新日志', '## 1.2.3', '- Future changes.', `## ${valid.packageVersion}`, notes, '## 1.2.2', '- Older changes.'].join('\n\n');
    await asset(f.root, 'CHANGELOG.md', changelog.replaceAll('\n', '\r\n'));
    const outputPath = join(f.root, 'builder.json');
    const env = { RELEASE_TAG: tag, GITHUB_REPOSITORY: valid.repository, UPDATE_REPOSITORY: valid.repository, BUILDER_CONFIG: outputPath };
    await main(['prepare'], { cwd: f.root, env, readGitCommit: () => sha });
    expect(JSON.parse(await readFile(outputPath, 'utf8')).releaseInfo).toEqual({ releaseNotes: notes });
    for (const invalid of ['## 1.2.2\nOlder changes.', `## ${valid.packageVersion}\n\n`, changelog + '\n\n' + changelog]) {
      await asset(f.root, 'CHANGELOG.md', invalid);
      await expect(main(['prepare'], { cwd: f.root, env, readGitCommit: () => sha })).rejects.toThrow('CHANGELOG.md');
    }
  });
  it.each([
    { visibility: 'public', override: '', expected: valid.repository },
    { visibility: 'private', override: '', expected: '' },
    { visibility: 'internal', override: '', expected: '' },
    { visibility: undefined, override: '', expected: '' },
    { visibility: 'public', override: 'other/releases', expected: 'other/releases' },
    { visibility: 'private', override: 'other/releases', expected: 'other/releases' },
  ])('selects the packaged feed from visibility=$visibility and override="$override"', async ({ visibility, override, expected }) => {
    const f = await fixture();
    await releaseProject(f.root);
    const base = { RELEASE_TAG: tag, GITHUB_REPOSITORY: valid.repository };
    const git = { cwd: f.root, readGitCommit: () => sha };
    const outputs = join(f.root, 'outputs');
    await main(['validate'], { ...git, env: { ...base, REPOSITORY_VISIBILITY: visibility, UPDATE_REPOSITORY: override, GITHUB_OUTPUT: outputs } });
    const updateRepository = (await readFile(outputs, 'utf8')).match(/^update_repository=(.*)$/m)?.[1];
    expect(updateRepository).toBe(expected);

    const builder = join(f.root, 'builder.json');
    await main(['prepare'], { ...git, env: { ...base, UPDATE_REPOSITORY: updateRepository, BUILDER_CONFIG: builder } });
    const config = JSON.parse(await readFile(builder, 'utf8'));
    if (expected) {
      const [owner, repo] = expected.split('/');
      expect(config.publish).toEqual({ provider: 'github', owner, repo, channel: 'rc' });
      expect(config.extraMetadata.openMusicUpdates.repository).toBe(expected);
    } else {
      expect(config.publish).toBeUndefined();
      expect(config.extraMetadata.openMusicUpdates).toBeUndefined();
    }
  });
  it('uses the locked npm checksum table instead of inherited download settings without disabling SHA-256 validation', async () => {
    const f = await fixture();
    const build = { electronDownload: { mirror: 'https://stale.example/', isVerifyChecksum: false, unsafelyDisableChecksums: true } };
    const outputPath = join(f.root, 'builder.json');
    const config = await prepareBuilderConfig({ repository: valid.repository, build, outputPath, electron: { version: electronVersion, checksums: electronChecksums } });
    expect(config.electronVersion).toBe(electronVersion);
    expect(config.electronDownload).toEqual({ force: false, checksums: electronChecksums });
    expect(JSON.parse(await readFile(outputPath, 'utf8')).electronDownload).toEqual({ force: false, checksums: electronChecksums });
    expect(build.electronDownload.isVerifyChecksum).toBe(false);
    await expect(prepareBuilderConfig({ repository: valid.repository, build: { electronVersion: '44.0.0' }, outputPath, electron: { version: electronVersion, checksums: electronChecksums } })).rejects.toThrow('build.electronVersion');
  });
  it.each([
    { installed: '44.0.0' }, { locked: '44.0.0' }, { declared: '^45.0.0' },
  ])('rejects Electron package, installed or lockfile version drift before preparing %j', async versions => {
    const f = await fixture(); await releaseProject(f.root, versions);
    const outputPath = join(f.root, 'builder.json');
    await expect(main(['prepare'], { cwd: f.root, env: { RELEASE_TAG: tag, GITHUB_REPOSITORY: valid.repository, BUILDER_CONFIG: outputPath }, readGitCommit: () => sha })).rejects.toThrow('Electron');
    await expect(readFile(outputPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it.each([undefined, '', 'not-a-sha256', 'f'.repeat(63)])('rejects missing or malformed target Electron checksums before writing config: %s', async checksum => {
    const f = await fixture();
    const checksums = { ...electronChecksums, [`electron-v${electronVersion}-darwin-arm64.zip`]: checksum } as Record<string, string>;
    const outputPath = join(f.root, 'builder.json');
    await expect(prepareBuilderConfig({ repository: valid.repository, build: {}, outputPath, electron: { version: electronVersion, checksums } })).rejects.toThrow('valid SHA-256 checksum');
    await expect(readFile(outputPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('keeps version validation independent of installing Electron on the version-only job', async () => {
    const f = await fixture(); await releaseProject(f.root);
    await rm(join(f.root, 'node_modules'), { recursive: true });
    await expect(main(['validate'], { cwd: f.root, env: { RELEASE_TAG: tag, GITHUB_REPOSITORY: valid.repository }, readGitCommit: () => sha })).resolves.toMatchObject({ version: valid.packageVersion });
  });
  it('selects explicit ad-hoc signing or discovered certificate signing and rejects unsigned notarization', async () => {
    const f = await fixture(), build = { mac: { target: ['dmg', 'zip'], identity: 'stale identity', category: 'public.app-category.music' } };
    const input = { repository: valid.repository, build, outputPath: join(f.root, 'builder.json') };
    const adHoc = await prepareBuilderConfig(input);
    expect(adHoc.mac).toEqual({ ...build.mac, type: 'distribution', forceCodeSigning: false, identity: '-', hardenedRuntime: false, notarize: false });
    const signed = await prepareBuilderConfig({ ...input, signingEnabled: true, notarizationEnabled: true });
    expect(signed.mac).toEqual({ target: ['dmg', 'zip'], category: 'public.app-category.music', type: 'distribution', forceCodeSigning: true, hardenedRuntime: true, notarize: true });
    const certificateOnly = await prepareBuilderConfig({ ...input, signingEnabled: true });
    expect(certificateOnly.mac).toMatchObject({ hardenedRuntime: true, notarize: false });
    expect(certificateOnly.mac).not.toHaveProperty('identity');
    await expect(prepareBuilderConfig({ ...input, notarizationEnabled: true })).rejects.toThrow('requires signing');
    expect(build.mac.identity).toBe('stale identity');
  });
  it('requires signing independently on each platform without cross-platform certificate assumptions', async () => {
    const f = await fixture();
    const input = { repository: valid.repository, build: { forceCodeSigning: true, win: { target: ['nsis'] }, mac: { type: 'development' } }, outputPath: join(f.root, 'builder.json') };
    const macSigned = await prepareBuilderConfig({ ...input, signingEnabled: true });
    expect(macSigned).toMatchObject({ mac: { forceCodeSigning: true, type: 'distribution' }, win: { target: ['nsis'], forceCodeSigning: false } });
    const winSigned = await prepareBuilderConfig({ ...input, windowsSigningEnabled: true });
    expect(winSigned).toMatchObject({ mac: { identity: '-', forceCodeSigning: false }, win: { target: ['nsis'], forceCodeSigning: true } });
  });
});

describe('platform artifacts and final checksum collection', () => {
  it('names all four targets explicitly and stages only the chosen architecture', async () => {
    expect(expectedReleaseAssets(tag)).toHaveLength(7);
    expect(expectedReleaseAssets(tag, { platform: 'win', arch: 'x64' })).toEqual(['OpenMusic-1.2.3-rc.1-win-x64-setup.exe']);
    const linuxTarget = { platform: 'linux', arch: 'x64' };
    const linuxAssets = ['OpenMusic-1.2.3-rc.1-linux-x86_64.AppImage', 'OpenMusic-1.2.3-rc.1-linux-amd64.deb'];
    expect(expectedReleaseAssets(tag, linuxTarget)).toEqual(linuxAssets);
    expect(() => expectedReleaseAssets(tag, { platform: 'linux', arch: 'arm64' })).toThrow('Unsupported');
    const f = await fixture();
    for (const name of expectedReleaseAssets(tag)) await asset(f.releaseDirectory, name);
    await asset(f.releaseDirectory, 'builder-debug.yml');
    expect(await stageReleaseAssets({ ...f, ...linuxTarget })).toEqual(linuxAssets);
    expect((await readdir(f.assetsDirectory)).sort()).toEqual([...linuxAssets].sort());
    for (const name of linuxAssets) expect(await readFile(join(f.assetsDirectory, name), 'utf8')).toBe(`installer ${name}`);
  });
  it('rejects missing, empty and symlink installers before staging', async () => {
    const f = await fixture(), name = expectedReleaseAssets(tag, { platform: 'win', arch: 'x64' })[0];
    await expect(stageReleaseAssets({ ...f, platform: 'win', arch: 'x64' })).rejects.toThrow('Missing release asset');
    await asset(f.releaseDirectory, name, '');
    await expect(stageReleaseAssets({ ...f, platform: 'win', arch: 'x64' })).rejects.toThrow('non-empty regular file');
    await rm(join(f.releaseDirectory, name));
    await asset(f.root, 'actual.exe');
    await symlink(join(f.root, 'actual.exe'), join(f.releaseDirectory, name));
    await expect(stageReleaseAssets({ ...f, platform: 'win', arch: 'x64' })).rejects.toThrow('not a symlink');
    await symlink(f.releaseDirectory, join(f.root, 'linked-source'), 'dir');
    await expect(stageReleaseAssets({ ...f, releaseDirectory: join(f.root, 'linked-source'), platform: 'win', arch: 'x64' })).rejects.toThrow('real directory');
  });
  it('recursively collects unmerged job artifacts and hashes exactly seven installers', async () => {
    const f = await fixture(), names = expectedReleaseAssets(tag);
    for (const [index, name] of names.entries()) await asset(join(f.releaseDirectory, `job-${index}`), name);
    expect(await collectReleaseAssets(f)).toEqual([...names, 'SHA256SUMS']);
    const expectedSums = names.map(name => `${createHash('sha256').update(`installer ${name}`).digest('hex')}  ${name}\n`).join('');
    expect(await readFile(join(f.assetsDirectory, 'SHA256SUMS'), 'utf8')).toBe(expectedSums);
    expect((await readdir(f.assetsDirectory)).sort()).toEqual([...names, 'SHA256SUMS'].sort());
  });
  it.each(['missing', 'duplicate', 'unknown', 'empty', 'symlink'] as const)('rejects %s artifacts before final copying', async failure => {
    const f = await fixture(), names = expectedReleaseAssets(tag);
    for (const name of names) await asset(join(f.releaseDirectory, 'job'), name);
    if (failure === 'missing') await rm(join(f.releaseDirectory, 'job', names[0]));
    if (failure === 'empty') await asset(join(f.releaseDirectory, 'job'), names[0], '');
    if (failure === 'duplicate') await asset(join(f.releaseDirectory, 'another-job'), names[0]);
    if (failure === 'unknown') await asset(join(f.releaseDirectory, 'job'), 'OpenMusic-0.0.1-mac-x64.zip');
    if (failure === 'symlink') await symlink(join(f.releaseDirectory, 'job'), join(f.releaseDirectory, 'linked-job'), 'dir');
    await expect(collectReleaseAssets(f)).rejects.toThrow();
    await expect(readdir(f.assetsDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('does not overwrite an existing output directory', async () => {
    const f = await fixture();
    for (const name of expectedReleaseAssets(tag)) await asset(f.releaseDirectory, name);
    await asset(f.assetsDirectory, 'keep.txt', 'existing output');
    await expect(collectReleaseAssets(f)).rejects.toThrow('must be empty');
    expect(await readFile(join(f.assetsDirectory, 'keep.txt'), 'utf8')).toBe('existing output');
  });
});

const updateRepository = 'open-music/releases';
const targets = [{ platform: 'mac', arch: 'arm64' }, { platform: 'mac', arch: 'x64' }, { platform: 'win', arch: 'x64' }, { platform: 'linux', arch: 'x64' }];
async function updateJob(directory: string, releaseTag: string, target: { platform: string; arch: string }) {
  const names = expectedReleaseAssets(releaseTag, target, true);
  for (const name of names.filter(name => !name.endsWith('.yml'))) await asset(directory, name);
  const files = expectedReleaseAssets(releaseTag, target).map(url => {
    const bytes = Buffer.from(`installer ${url}`);
    return { url, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') };
  });
  const manifest = { version: parseReleaseTag(releaseTag).version, releaseNotes: 'User update log', files, path: files[0].url, sha512: files[0].sha512 };
  await asset(directory, updateManifestName(releaseTag, target.platform), JSON.stringify(manifest));
  return manifest;
}

describe('public GitHub update assets', () => {
  it.each(['arm64', 'x64'])('prepares the stable Mac %s appcast without changing the legacy feed or native signing', async arch => {
    const f = await fixture();
    const sparklePublicKey = Buffer.alloc(32, 23).toString('base64');
    const input = { repository: valid.repository, updateRepository, tag: 'v1.2.3', platform: 'mac', arch, sparklePublicKey,
      build: { mac: { target: ['dmg', 'zip'] } }, outputPath: join(f.root, 'builder.json') };
    const url = `https://github.com/${updateRepository}/releases/latest/download/appcast-${arch}.xml`;
    expect(await prepareBuilderConfig(input)).toMatchObject({
      buildVersion: '1.2.3',
      mac: { identity: '-', bundleVersion: '1.2.3', target: ['dmg', 'zip'],
        extendInfo: { SUFeedURL: url, SUPublicEDKey: sparklePublicKey, SUVerifyUpdateBeforeExtraction: true, SURequireSignedFeed: true } },
      extraMetadata: { openMusicUpdates: { repository: updateRepository, macSigned: false, sparkleFeed: url } },
      publish: { provider: 'github', channel: 'latest' },
    });
    for (const override of [{ tag }, { platform: 'win' }, { platform: 'linux' }, { updateRepository: undefined }, { sparklePublicKey: undefined }]) {
      const config = await prepareBuilderConfig({ ...input, ...override });
      expect(config).not.toHaveProperty('extraMetadata.openMusicUpdates.sparkleFeed');
      expect(config).not.toHaveProperty('mac.extendInfo.SUPublicEDKey');
    }
    await expect(prepareBuilderConfig({ ...input, arch: 'armv7' })).rejects.toThrow();
    await expect(prepareBuilderConfig({ ...input, sparklePublicKey: 'invalid' })).rejects.toThrow();
  });

  it('pins only a validated public key for a stable update release before building', async () => {
    const f = await fixture();
    const version = '1.2.3';
    const publicKey = Buffer.alloc(32, 23).toString('base64');
    await asset(f.root, 'package.json', JSON.stringify({ version }));
    await asset(f.root, 'package-lock.json', JSON.stringify({ version, packages: { '': { version } } }));
    const env = { RELEASE_TAG: 'v1.2.3', GITHUB_REPOSITORY: valid.repository, SPARKLE_PUBLIC_KEY: publicKey,
      UPDATE_REPOSITORY: updateRepository, GITHUB_OUTPUT: join(f.root, 'output') };
    const run = (options: Record<string, string>) => main(['validate'], { cwd: f.root, env: options, readGitCommit: () => sha });
    await run(env);
    expect(await readFile(env.GITHUB_OUTPUT, 'utf8')).toContain(`sparkle_public_key=${publicKey}\n`);
    await expect(run({ ...env, SPARKLE_PUBLIC_KEY: publicKey + '\n' })).rejects.toThrow();
    await rm(env.GITHUB_OUTPUT);
    await run({ ...env, UPDATE_REPOSITORY: '' });
    expect(await readFile(env.GITHUB_OUTPUT, 'utf8')).not.toContain('sparkle_public_key');
    await releaseProject(f.root);
    await run({ ...env, RELEASE_TAG: tag });
    expect(await readFile(env.GITHUB_OUTPUT, 'utf8')).not.toContain('sparkle_public_key');
  });

  it('collects unsigned job artifacts, then signs and hashes both appcasts only with the matching private key', async () => {
    const f = await fixture();
    const stable = 'v1.2.3';
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const publicValue = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64');
    const privateValue = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    const env = { RELEASE_TAG: stable, UPDATE_REPOSITORY: updateRepository, RELEASE_DIR: f.releaseDirectory, SPARKLE_PUBLIC_KEY: publicValue };
    await asset(f.root, 'CHANGELOG.md', '## 1.2.3\n\nUser update log\n\n## 1.2.2\n\nOlder version');
    for (const target of targets) await updateJob(join(f.releaseDirectory, `${target.platform}-${target.arch}`), stable, target);
    await main(['collect'], { cwd: f.root, env });
    const sign = (overrides: Record<string, string>) => main(['sign-sparkle'], { cwd: f.root, env: { ...env, ...overrides } });
    await expect(sign({})).rejects.toThrow('both Sparkle keys');
    await expect(sign({ SPARKLE_PRIVATE_KEY: privateValue, SPARKLE_PUBLIC_KEY: Buffer.alloc(32, 53).toString('base64') })).rejects.toThrow();
    await expect(sign({ SPARKLE_PRIVATE_KEY: privateValue, RELEASE_TAG: tag })).rejects.toThrow();
    expect(await readdir(f.assetsDirectory)).not.toContain('appcast-arm64.xml');
    await expect(sign({ SPARKLE_PRIVATE_KEY: privateValue })).resolves.toEqual(['appcast-arm64.xml', 'appcast-x64.xml']);
    expect((await readdir(f.assetsDirectory)).sort()).toEqual([...expectedReleaseAssets(stable, undefined, true, true), 'SHA256SUMS'].sort());
    const sums = await readFile(join(f.assetsDirectory, 'SHA256SUMS'), 'utf8');
    for (const arch of ['arm64', 'x64']) {
      const name = `appcast-${arch}.xml`, outputPath = join(f.assetsDirectory, name);
      const bytes = await readFile(outputPath);
      expect(sums).toContain(`${createHash('sha256').update(bytes).digest('hex')}  ${name}\n`);
      expect(bytes.toString()).not.toContain(privateValue);
      await verifySparkleFeed({ tag: stable, arch, repository: updateRepository, publicKey: publicValue, releaseNotes: 'User update log',
        archivePath: join(f.assetsDirectory, `OpenMusic-1.2.3-mac-${arch}.zip`), outputPath });
    }
  });

  it('adds an explicit token-free provider and packaged update capabilities only when configured', async () => {
    const f = await fixture();
    const input = { repository: valid.repository, tag, outputPath: join(f.root, 'builder.json'),
      build: { publish: { provider: 'generic', token: 'stale' }, mac: { publish: { token: 'stale' } }, extraMetadata: { openMusicUpdates: { repository: 'stale/repo' } } } };
    const enabled = await prepareBuilderConfig({ ...input, updateRepository, signingEnabled: true });
    expect(enabled).toMatchObject({ publish: { provider: 'github', owner: 'open-music', repo: 'releases', channel: 'rc' },
      extraMetadata: { openMusicUpdates: { repository: updateRepository, macSigned: true } }, generateUpdatesFilesForAllChannels: false });
    expect(JSON.stringify(enabled)).not.toContain('stale');
    const disabled = await prepareBuilderConfig(input);
    expect(disabled).not.toHaveProperty('publish');
    expect(disabled).not.toHaveProperty('extraMetadata.openMusicUpdates');
    expect(disabled).not.toHaveProperty('mac.publish');
    await expect(prepareBuilderConfig({ ...input, updateRepository: '../private' })).rejects.toThrow('repository');
  });

  it('stages the architecture manifest and differential files after checking the artifact bytes', async () => {
    const f = await fixture(), target = targets[0];
    await updateJob(f.releaseDirectory, tag, target);
    expect(await stageReleaseAssets({ ...f, ...target, updateRepository })).toEqual(expectedReleaseAssets(tag, target, true));
    expect(await readdir(f.assetsDirectory)).toContain('rc-mac.yml');
  });

  it.each(['v1.2.3', 'v1.2.3-beta.1', 'v1.2.3-rc.1'])('merges both macOS architectures and hashes the complete update release for %s', async releaseTag => {
    const f = { ...await fixture(), tag: releaseTag };
    for (const target of targets) await updateJob(join(f.releaseDirectory, `${target.platform}-${target.arch}`), releaseTag, target);
    const names = await collectReleaseAssets({ ...f, updateRepository });
    expect(names).toEqual([...expectedReleaseAssets(releaseTag, undefined, true), 'SHA256SUMS']);
    const { load } = await import('js-yaml');
    const merged = load(await readFile(join(f.assetsDirectory, updateManifestName(releaseTag, 'mac')), 'utf8')) as { files: { url: string }[]; path: string; releaseNotes: string };
    expect(merged.releaseNotes).toBe('User update log');
    expect(merged.files.map(file => file.url).sort()).toEqual(expectedReleaseAssets(releaseTag).filter(name => name.includes('-mac-')).sort());
    expect(merged.path).toMatch(/\.zip$/);
    if (releaseTag.includes('-')) expect(names).not.toContain('latest.yml');
    const sums = await readFile(join(f.assetsDirectory, 'SHA256SUMS'), 'utf8');
    for (const name of names.filter(name => name !== 'SHA256SUMS')) {
      expect(sums).toContain(`${createHash('sha256').update(await readFile(join(f.assetsDirectory, name))).digest('hex')}  ${name}\n`);
    }
  });

  it.each(['version', 'sha512', 'size', 'path', 'duplicate', 'missing blockmap', 'missing architecture', 'wrong channel', 'missing notes', 'different notes'])('rejects %s before exposing a collected update', async failure => {
    const f = await fixture();
    for (const target of targets) await updateJob(join(f.releaseDirectory, `${target.platform}-${target.arch}`), tag, target);
    const macDir = join(f.releaseDirectory, 'mac-arm64'), manifestPath = join(macDir, 'rc-mac.yml');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (failure === 'version') manifest.version = '1.2.2';
    if (failure === 'missing notes') delete manifest.releaseNotes;
    if (failure === 'different notes') manifest.releaseNotes = 'Other architecture';
    if (failure === 'sha512') manifest.files[0].sha512 = 'wrong';
    if (failure === 'size') manifest.files[0].size += 1;
    if (failure === 'path') manifest.files[0].url = '../untrusted.zip';
    if (failure === 'duplicate') manifest.files.push(manifest.files[0]);
    await writeFile(manifestPath, JSON.stringify(manifest));
    if (failure === 'missing blockmap') await rm(join(macDir, expectedReleaseAssets(tag, targets[0], true).find(name => name.endsWith('.zip.blockmap'))!));
    if (failure === 'missing architecture') await rm(manifestPath);
    if (failure === 'wrong channel') await asset(macDir, 'latest-mac.yml', JSON.stringify(manifest));
    await expect(collectReleaseAssets({ ...f, updateRepository })).rejects.toThrow();
    await expect(readdir(f.assetsDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
