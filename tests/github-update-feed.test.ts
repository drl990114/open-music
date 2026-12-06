import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppImageUpdater, DebUpdater, NsisUpdater } from 'electron-updater';
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor';
import { dump } from 'js-yaml';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AppUpdates } from '../apps/desktop/src/main/app-updates';
import { expectedReleaseAssets, prepareBuilderConfig, updateManifestName } from '../scripts/release.mjs';

const repository = 'drl990114/open-music';
const releases = `/${repository}/releases`;
const version = '1.2.0';
const tag = `v${version}`;

it.each([
  { platform: 'win32', target: 'win', extension: '.exe', Updater: NsisUpdater },
  { platform: 'linux', target: 'linux', extension: '.AppImage', Updater: AppImageUpdater },
  { platform: 'linux', target: 'linux', extension: '.deb', Updater: DebUpdater },
])('consumes a public GitHub release and verifies the $extension download before marking it ready', async ({ platform, target, extension, Updater }) => {
  const directory = await mkdtemp(join(tmpdir(), 'openmusic-update-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const config = await prepareBuilderConfig({ repository, updateRepository: repository, tag: 'v1.1.0',
    build: {}, outputPath: join(directory, 'builder.json') });
  const appUpdateConfigPath = join(directory, 'app-update.yml');
  await writeFile(appUpdateConfigPath, dump({ ...(config.publish as object), updaterCacheDirName: 'update-cache' }));
  const app = { name: 'OpenMusic', version: '1.1.0', isPackaged: true, appUpdateConfigPath,
    userDataPath: directory, baseCachePath: directory, whenReady: async () => {}, quit: vi.fn(), onQuit: vi.fn(), relaunch: vi.fn() };

  const files = expectedReleaseAssets(tag, { platform: target, arch: 'x64' }).map(url => ({
    url, size: Buffer.byteLength(url), sha512: createHash('sha512').update(url).digest('base64'),
  }));
  const installer = files.find(file => file.url.endsWith(extension))!.url;
  const manifestPath = `${releases}/download/${tag}/${updateManifestName(tag, target)}`;
  const downloadPath = `${releases}/download/${tag}/${installer}`;
  const stableNotes = '<p>Improved score editing.</p>';
  const manifestNotes = '- **Score editing:** improved selection.';
  const betaEntry = `<entry><link href="https://github.com${releases}/tag/v1.3.0-beta.1"/><title>Beta</title><content>Preview release notes</content></entry>`;
  const stableEntry = `<entry><link href="https://github.com${releases}/tag/${tag}"/><title>Release</title><content type="html">&lt;p&gt;Improved score editing.&lt;/p&gt;</content></entry>`;
  const responses = new Map([
    [`${releases}.atom`, `<feed>${betaEntry}${stableEntry}</feed>`],
    [`${releases}/latest`, JSON.stringify({ tag_name: tag })],
    [manifestPath, dump({ version, files })],
    [downloadPath, 'corrupt download'],
  ]);
  const paths: string[] = [];
  const server = createServer((req, res) => {
    const path = req.url!;
    paths.push(path);
    const body = responses.get(path);
    res.writeHead(body === undefined ? 404 : 200);
    res.end(body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const port = (server.address() as AddressInfo).port;
  const transport = new ElectronHttpExecutor();
  // Route the public provider's HTTPS requests to the fixture; retain its downloader and checksum verification.
  vi.spyOn(transport, 'createRequest').mockImplementation((options, callback) => {
    expect(options.hostname).toBe('github.com');
    expect(options.headers?.authorization).toBeUndefined();
    return request({ hostname: '127.0.0.1', port, path: options.path, headers: options.headers, agent: false }, callback) as unknown as Electron.ClientRequest;
  });
  if (platform === 'linux') {
    vi.stubEnv('APPIMAGE', extension === '.AppImage' ? join(directory, 'OpenMusic.AppImage') : undefined);
    vi.stubEnv('TEST_UPDATER_ARCH', 'x64');
    onTestFinished(() => { vi.unstubAllEnvs(); });
  }
  const updater = new Updater(undefined, app);
  // electron-updater's injected AppAdapter leaves HTTP to the caller and supports an explicit test platform.
  Object.assign(updater, { httpExecutor: transport, _testOnlyOptions: { platform } });
  updater.logger = null;
  updater.disableDifferentialDownload = true;
  const linuxPackage = platform === 'linux' ? (extension === '.deb' ? 'deb' : 'appimage') : undefined;
  const service = new AppUpdates({ currentVersion: app.version, packaged: true, platform, linuxPackage,
    configuration: (config.extraMetadata as { openMusicUpdates: unknown }).openMusicUpdates, loadUpdater: async () => updater,
    emit: vi.fn(), install: vi.fn(), installationFailed: vi.fn(), openExternal: vi.fn() });
  onTestFinished(() => service.dispose());

  expect(await service.check()).toMatchObject({ phase: 'available', mode: 'automatic', availableVersion: version, releaseNotes: stableNotes });
  expect(paths).toEqual([`${releases}.atom`, `${releases}/latest`, manifestPath]);
  responses.set(`${releases}.atom`, `<feed>${betaEntry}</feed>`);
  expect(await service.check()).toMatchObject({ phase: 'available', availableVersion: version, releaseNotes: undefined });
  paths.length = 0;
  responses.set(manifestPath, dump({ version, files, releaseNotes: manifestNotes }));
  expect(await service.check()).toMatchObject({ phase: 'available', availableVersion: version, releaseNotes: manifestNotes });
  expect(paths).toEqual([`${releases}.atom`, `${releases}/latest`, manifestPath]);
  expect(await service.download()).toMatchObject({ phase: 'error', error: expect.stringMatching(/checksum mismatch/i) });
  responses.set(downloadPath, installer);
  expect(await service.download()).toMatchObject({ phase: 'downloaded', availableVersion: version, releaseNotes: manifestNotes });
  expect(paths.slice(3)).toEqual([downloadPath, downloadPath]);
  expect(await readFile(join(directory, 'update-cache', 'pending', installer), 'utf8')).toBe(installer);
});
