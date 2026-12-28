import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppUpdates, detectLinuxUpdatePackage, updatePolicy, type UpdateBackend } from '../apps/desktop/src/main/app-updates';
import type { Sparkle } from '../apps/desktop/src/main/sparkle';
import type { AppUpdateState } from '../apps/desktop/src/shared/contracts';

const configuration = { repository: 'example/releases', macSigned: true };
const policy = { currentVersion: '1.0.0', packaged: true, platform: 'win32', configuration };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function harness(options: Partial<ConstructorParameters<typeof AppUpdates>[0]> = {}) {
  const backend = Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: true, channel: 'beta', allowPrerelease: true, allowDowngrade: true,
    checkForUpdates: vi.fn(async (): Promise<unknown> => { backend.emit('update-available', { version: '1.1.0' }); return {}; }),
    downloadUpdate: vi.fn(async () => { backend.emit('update-downloaded', { version: '1.1.0' }); return ['download.zip']; }),
    quitAndInstall: vi.fn(),
  });
  const emit = vi.fn<(state: AppUpdateState) => void>();
  const install = vi.fn(async (action: () => void) => { action(); return true; });
  const failed = vi.fn();
  const openExternal = vi.fn(async (_url: string) => {});
  const loadUpdater = vi.fn(async () => backend as unknown as UpdateBackend);
  const service = new AppUpdates({ ...policy, emit, install, loadUpdater, openExternal, installationFailed: failed, ...options });
  return { service, backend, emit, install, failed, openExternal, loadUpdater };
}
afterEach(() => { vi.useRealTimers(); });

describe('update policy', () => {
  it('does not load a feed in development or without explicit public repository configuration', async () => {
    for (const options of [{ packaged: false }, { configuration: undefined }, { configuration: { repository: 'https://evil.example' } }, { configuration: { repository: 'owner/..' } }]) {
      const h = harness(options);
      expect((await h.service.check()).mode).toBe('disabled');
      await h.service.download(); await h.service.install(); h.service.start();
      expect(h.loadUpdater).not.toHaveBeenCalled();
      expect(h.install).not.toHaveBeenCalled();
      h.service.dispose();
    }
  });
  it('without Sparkle, enables installation only for signed macOS, NSIS, AppImage, and Debian packages', () => {
    expect(updatePolicy({ ...policy, platform: 'darwin' }).mode).toBe('automatic');
    expect(updatePolicy({ ...policy, platform: 'darwin', configuration: { repository: 'example/releases', macSigned: false } })).toMatchObject({ mode: 'manual', reason: 'unsigned-mac' });
    expect(updatePolicy({ ...policy, platform: 'linux' })).toMatchObject({ mode: 'manual', reason: 'unsupported-package' });
    expect(updatePolicy({ ...policy, platform: 'linux', linuxPackage: 'appimage' }).mode).toBe('automatic');
    expect(updatePolicy({ ...policy, platform: 'linux', linuxPackage: 'deb' }).mode).toBe('automatic');
    expect(updatePolicy({ ...policy, portable: true }).mode).toBe('manual');
  });
  it('recognizes only marked Debian packages and gives the running AppImage precedence', async () => {
    const resources = await mkdtemp(join(tmpdir(), 'openmusic-update-resources-'));
    try {
      expect(await detectLinuxUpdatePackage(resources)).toBeUndefined();
      const marker = join(resources, 'package-type');
      await writeFile(marker, 'rpm');
      expect(await detectLinuxUpdatePackage(resources)).toBeUndefined();
      await writeFile(marker, 'deb\n');
      expect(await detectLinuxUpdatePackage(resources)).toBe('deb');
      expect(await detectLinuxUpdatePackage(resources, '/OpenMusic.AppImage')).toBe('appimage');
    } finally {
      await rm(resources, { recursive: true, force: true });
    }
  });
  it('allows manual builds to discover a version and open only the configured GitHub page', async () => {
    const h = harness({ platform: 'darwin', configuration: { repository: 'example/releases', macSigned: false } });
    await h.service.openRelease();
    expect(h.openExternal).toHaveBeenLastCalledWith('https://github.com/example/releases/releases/latest');
    expect(await h.service.check()).toMatchObject({ phase: 'available', mode: 'manual' });
    await h.service.openRelease('1.0.9');
    expect(h.openExternal).toHaveBeenCalledOnce();
    await h.service.download(); await h.service.install(); await h.service.openRelease('1.1.0');
    expect(h.backend.downloadUpdate).not.toHaveBeenCalled(); expect(h.install).not.toHaveBeenCalled();
    expect(h.openExternal).toHaveBeenLastCalledWith('https://github.com/example/releases/releases/tag/v1.1.0');
  });
});

const sparkleConfig = { repository: configuration.repository, macSigned: false, sparkleFeed: 'https://github.com/example/releases/releases/latest/download/appcast-arm64.xml' };
function sparkleBridge() {
  return {
    setEventHandler: vi.fn<Sparkle['setEventHandler']>(), checkForUpdates: vi.fn(),
    installUpdateNow: vi.fn(), discardDownloadedUpdate: vi.fn(),
  };
}
function sparkleHarness(currentVersion = policy.currentVersion) {
  const sparkle = sparkleBridge();
  const h = harness({ platform: 'darwin', currentVersion, configuration: sparkleConfig, sparkle });
  return { ...h, sparkle, send: sparkle.setEventHandler.mock.calls[0][0]! };
}

describe('macOS Sparkle updates', () => {
  it('runs one background download, limits progress updates, and waits for an explicit saved restart', async () => {
    const h = sparkleHarness('1.9.0');
    const check = h.service.check();
    expect(h.service.check()).toBe(check);
    expect(await check).toMatchObject({ phase: 'checking', mode: 'automatic', backgroundDownload: true });
    await h.service.check();
    h.send({ type: 'update-available', version: '1.10.0', releaseNotes: '  New sounds  ' });
    expect(h.service.getState()).toMatchObject({ phase: 'downloading', availableVersion: '1.10.0', releaseNotes: 'New sounds' });
    await h.service.check(); await h.service.download(); await h.service.install();
    expect(h.install).not.toHaveBeenCalled();
    h.send({ type: 'download-progress', percent: 32.1, transferred: 321, total: 1000 });
    const progress = h.service.getState();
    expect(progress.progress).toMatchObject({ percent: 32, transferred: 321, total: 1000 });
    h.send({ type: 'download-progress', percent: 32.8, transferred: 328, total: 1000 });
    expect(h.service.getState().revision).toBe(progress.revision);
    h.send({ type: 'download-progress', phase: 'apply', percent: 3 });
    expect(h.service.getState().progress?.percent).toBe(100);
    h.send({ type: 'update-downloaded' });
    h.send({ type: 'download-progress', percent: 45 });
    expect(await h.service.check()).toMatchObject({ phase: 'downloaded', availableVersion: '1.10.0', releaseNotes: 'New sounds', progress: undefined });
    expect(h.sparkle.checkForUpdates).toHaveBeenCalledOnce();
    expect(h.loadUpdater).not.toHaveBeenCalled();
    expect(h.install).not.toHaveBeenCalled();

    h.install.mockResolvedValueOnce(false);
    expect((await h.service.install()).phase).toBe('downloaded');
    const save = deferred<void>();
    h.install.mockImplementationOnce(async action => { await save.promise; action(); return true; });
    const installing = h.service.install();
    expect(h.service.install()).toBe(installing);
    await Promise.resolve();
    expect(h.sparkle.installUpdateNow).not.toHaveBeenCalled();
    save.resolve();
    expect((await installing).phase).toBe('installing');
    expect(h.sparkle.installUpdateNow).toHaveBeenCalledOnce();
    expect(h.backend.quitAndInstall).not.toHaveBeenCalled();
    h.send({ type: 'error', message: 'Installation denied' });
    expect(h.failed).toHaveBeenCalledOnce();
    expect(h.service.getState()).toMatchObject({ phase: 'error', error: 'Installation denied' });
  });
  it('rejects late readiness after an error, rechecks, and restores a staged update without downloading again', async () => {
    const h = sparkleHarness();
    await h.service.check();
    h.send({ type: 'update-available', version: '1.1.0', releaseNotes: 'Old notes' });
    h.send({ type: 'error', message: 'Invalid signature' });
    h.send({ type: 'update-downloaded', version: '1.1.0' });
    expect(await h.service.install()).toMatchObject({ phase: 'error', error: 'Invalid signature' });
    expect(h.install).not.toHaveBeenCalled();
    await h.service.check();
    h.send({ type: 'update-not-available' });
    expect(h.service.getState()).toMatchObject({ phase: 'not-available', error: undefined, availableVersion: undefined, releaseNotes: undefined });
    await h.service.check();
    h.send({ type: 'update-downloaded', version: '1.2.0' });
    expect(h.service.getState()).toMatchObject({ phase: 'downloaded', availableVersion: '1.2.0', releaseNotes: undefined });
    expect(h.sparkle.checkForUpdates).toHaveBeenCalledTimes(3);
    expect(h.sparkle.installUpdateNow).not.toHaveBeenCalled();
    await h.service.install();
    expect(h.sparkle.installUpdateNow).toHaveBeenCalledOnce();
  });
  it.each(['0.99.99', '1.0.0', '1.1.0-beta.1', '1.02.0', '1.2.0/other', undefined])('discards invalid or stale staged version %s', async version => {
    const h = sparkleHarness();
    await h.service.check();
    h.send({ type: 'update-downloaded', version });
    expect(h.sparkle.discardDownloadedUpdate).toHaveBeenCalledOnce();
    expect((await h.service.install()).phase).toBe('error');
    expect(h.install).not.toHaveBeenCalled();
  });
  it('discards a download whose version changed since the offer', async () => {
    const h = sparkleHarness();
    await h.service.check();
    h.send({ type: 'update-available', version: '1.1.0' });
    h.send({ type: 'update-downloaded', version: '1.2.0' });
    expect(h.sparkle.discardDownloadedUpdate).toHaveBeenCalledOnce();
    expect((await h.service.install()).phase).toBe('error');
    expect(h.sparkle.installUpdateNow).not.toHaveBeenCalled();
  });
  it('never hands off an invalidated update while the editor is saving', async () => {
    const h = sparkleHarness();
    await h.service.check();
    h.send({ type: 'update-downloaded', version: '1.1.0' });
    const save = deferred<void>();
    h.install.mockImplementationOnce(async action => { await save.promise; action(); return true; });
    const installing = h.service.install();
    await Promise.resolve();
    expect(h.install).toHaveBeenCalledOnce();
    h.send({ type: 'error', message: 'Staged update unavailable' });
    save.resolve();
    expect((await installing).phase).toBe('error');
    expect(h.sparkle.installUpdateNow).not.toHaveBeenCalled();
  });
  it('detaches the bridge, ignores queued events and cancels a pending check on disposal', async () => {
    const h = sparkleHarness();
    const checking = h.service.check();
    h.service.dispose();
    expect(h.sparkle.setEventHandler).toHaveBeenLastCalledWith(null);
    await checking;
    h.send({ type: 'update-downloaded', version: '1.1.0' });
    await h.service.check(); await h.service.install();
    expect(h.sparkle.checkForUpdates).not.toHaveBeenCalled();
    expect(h.install).not.toHaveBeenCalled();
    expect(h.emit).toHaveBeenCalledOnce();
  });
  it('retains the manual release link if the bridge is unavailable, even in a signed build', async () => {
    const h = harness({ platform: 'darwin', configuration: { ...sparkleConfig, macSigned: true } });
    expect(await h.service.check()).toMatchObject({ phase: 'available', mode: 'manual', reason: 'unsupported-package' });
    await h.service.download(); await h.service.install(); await h.service.openRelease();
    expect(h.openExternal).toHaveBeenCalledWith('https://github.com/example/releases/releases/tag/v1.1.0');
    expect(h.backend.downloadUpdate).not.toHaveBeenCalled();
    expect(h.install).not.toHaveBeenCalled();
  });
  it.each(['linux', 'win32'])('leaves %s on its existing updater', async platform => {
    const sparkle = sparkleBridge();
    const h = harness({ platform, linuxPackage: 'deb', configuration: sparkleConfig, sparkle });
    expect((await h.service.check()).phase).toBe('available');
    await h.service.download(); await h.service.install();
    expect(h.backend.quitAndInstall).toHaveBeenCalledOnce();
    expect(sparkle.setEventHandler).not.toHaveBeenCalled();
    expect(sparkle.checkForUpdates).not.toHaveBeenCalled();
  });
});

describe('update lifecycle', () => {
  it('shares concurrent checks and retries after a network failure', async () => {
    const h = harness(); const gate = deferred<unknown>();
    h.backend.checkForUpdates.mockImplementationOnce(() => gate.promise);
    const one = h.service.check(); const two = h.service.check();
    expect(one).toBe(two);
    await vi.waitFor(() => expect(h.backend.checkForUpdates).toHaveBeenCalledOnce());
    gate.reject(new Error('Network unavailable'));
    expect(await one).toMatchObject({ phase: 'error', error: 'Network unavailable' });
    expect(await h.service.check()).toMatchObject({ phase: 'available', availableVersion: '1.1.0' });
    expect(h.backend).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: false, channel: 'latest', allowPrerelease: false, allowDowngrade: false });
  });
  it('reports no-update and inactive feeds without remaining stuck checking', async () => {
    const h = harness();
    h.backend.checkForUpdates.mockImplementationOnce(async () => {
      h.backend.emit('update-available', { version: '1.1.0', releaseNotes: 'Improved score editing.' });
      return {};
    });
    expect(await h.service.check()).toMatchObject({ phase: 'available', releaseNotes: 'Improved score editing.' });
    h.backend.checkForUpdates.mockImplementationOnce(async () => { h.backend.emit('update-not-available', {}); return {}; });
    expect(await h.service.check()).toMatchObject({ phase: 'not-available', availableVersion: undefined, releaseNotes: undefined });
    h.backend.checkForUpdates.mockResolvedValueOnce(null);
    expect((await h.service.check()).phase).toBe('error');
  });
  it('shares downloads, preserves ready state across checks, and ignores late progress', async () => {
    const h = harness(); const gate = deferred<string[]>();
    await h.service.check(); h.backend.downloadUpdate.mockImplementationOnce(() => gate.promise);
    const one = h.service.download(); const two = h.service.download(); expect(one).toBe(two);
    await vi.waitFor(() => expect(h.backend.downloadUpdate).toHaveBeenCalledOnce());
    h.backend.emit('download-progress', { percent: 45, total: 100, transferred: 45, bytesPerSecond: 10 });
    const progress = h.service.getState(); expect(progress.progress?.percent).toBe(45);
    progress.progress!.percent = 0; expect(h.service.getState().progress?.percent).toBe(45);
    await h.service.check(); expect(h.backend.checkForUpdates).toHaveBeenCalledOnce();
    h.backend.emit('update-downloaded', { version: '1.1.0' }); gate.resolve(['file']); await one;
    h.backend.emit('download-progress', { percent: 99 });
    h.backend.emit('update-not-available', {});
    expect((await h.service.check()).phase).toBe('downloaded');
    expect(h.backend.checkForUpdates).toHaveBeenCalledOnce();
    expect(h.emit.mock.calls.map(([s]) => s.revision)).toEqual([1, 2, 3, 4, 5]);
  });
  it('retries failed downloads without ever installing incomplete data', async () => {
    const h = harness(); await h.service.check();
    h.backend.downloadUpdate.mockRejectedValueOnce(new Error('checksum mismatch'));
    expect(await h.service.download()).toMatchObject({ phase: 'error', availableVersion: '1.1.0' });
    await h.service.install(); expect(h.install).not.toHaveBeenCalled();
    expect((await h.service.download()).phase).toBe('downloaded');
  });
  it('keeps the update ready when saving is deferred or refused and runs one explicit install', async () => {
    const h = harness(); await h.service.check(); await h.service.download();
    h.install.mockResolvedValueOnce(false);
    expect((await h.service.install()).phase).toBe('downloaded');
    expect(h.backend.quitAndInstall).not.toHaveBeenCalled();
    const gate = deferred<boolean>(); let action: (() => void) | undefined;
    h.install.mockImplementationOnce(callback => { action = callback; return gate.promise; });
    const one = h.service.install(); const two = h.service.install(); expect(one).toBe(two);
    await vi.waitFor(() => expect(action).toBeDefined());
    expect(h.backend.quitAndInstall).not.toHaveBeenCalled(); action!(); gate.resolve(true);
    expect((await one).phase).toBe('installing');
    expect(h.backend.quitAndInstall).toHaveBeenCalledExactlyOnceWith(false, true);
  });
  it('returns to the ready state and restores the application when native installation fails', async () => {
    const h = harness(); await h.service.check(); await h.service.download();
    h.backend.quitAndInstall.mockImplementationOnce(() => { h.backend.emit('error', new Error('Installer denied')); });
    expect(await h.service.install()).toMatchObject({ phase: 'downloaded', error: 'Installer denied' });
    expect(h.failed).toHaveBeenCalledOnce();
    expect((await h.service.install()).phase).toBe('installing');
    h.backend.emit('error', new Error('Native update failed later'));
    expect(h.service.getState().phase).toBe('downloaded'); expect(h.failed).toHaveBeenCalledTimes(2);
  });
  it('checks immediately on start, schedules one retry loop, and stops when disposed', async () => {
    vi.useFakeTimers();
    const h = harness(); const gate = deferred<unknown>();
    h.backend.checkForUpdates.mockImplementationOnce(() => gate.promise);
    h.service.start(); h.service.start();
    expect(h.service.getState().phase).toBe('checking');
    await vi.advanceTimersByTimeAsync(0);
    expect(h.backend.checkForUpdates).toHaveBeenCalledOnce();
    h.service.start();
    h.backend.emit('update-available', { version: '1.1.0' }); gate.resolve({});
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000); expect(h.backend.checkForUpdates).toHaveBeenCalledTimes(2);
    h.service.dispose(); await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000);
    expect(h.backend.checkForUpdates).toHaveBeenCalledTimes(2); expect(h.backend.eventNames()).toEqual([]);
  });
});
