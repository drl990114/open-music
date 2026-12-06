import { EventEmitter } from 'node:events';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';

const installs = process.platform === 'linux'
  ? [
      { appImage: '', expectedUpdater: 'DebUpdater' },
      { appImage: '/mock/OpenMusic.AppImage', expectedUpdater: 'AppImageUpdater' },
    ]
  : [{ appImage: '', expectedUpdater: 'autoUpdater' }];

it.each(installs)('routes $expectedUpdater through renderer saving and recovers after installer failure', async ({ appImage, expectedUpdater }) => {
  const root = resolve('/mock-update');
  const webContents = Object.assign(new EventEmitter(), { send: vi.fn(), setWindowOpenHandler: vi.fn() });
  const window = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false, loadURL: vi.fn(async () => {}), show: vi.fn() });
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true, getVersion: () => '1.0.0', getAppPath: () => root, getPath: (name: string) => join(root, name),
    requestSingleInstanceLock: () => true, whenReady: async () => {}, quit: vi.fn(),
  });
  type Invoke = (event: unknown, method: string, input?: unknown) => Promise<unknown>;
  let invoke!: Invoke;
  const ipcMain = Object.assign(new EventEmitter(), { handle: (_channel: string, handler: Invoke) => { invoke = handler; } });
  const updater = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(async () => { updater.emit('update-available', { version: '1.1.0' }); return {}; }),
    downloadUpdate: vi.fn(async () => { updater.emit('update-downloaded', { version: '1.1.0' }); return ['installer']; }),
    quitAndInstall: vi.fn(),
  });
  const backendStart = vi.fn(async () => {}), backendClose = vi.fn(async () => {}), clearKeys = vi.fn();
  const showErrorBox = vi.fn(); const openExternal = vi.fn(async () => {});
  vi.resetModules();
  vi.doMock('../apps/desktop/src/main/cli-launcher', () => ({ installCliLauncher: vi.fn(async () => {}) }));
  vi.doMock('electron', () => ({
    app, ipcMain, BrowserWindow: class { constructor() { return window; } }, nativeTheme: {},
    dialog: { showErrorBox }, shell: { openExternal }, safeStorage: {}, net: {},
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    session: { defaultSession: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), webRequest: { onHeadersReceived: vi.fn() } } },
    Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
  }));
  const selectUpdater = vi.fn((_name: string) => updater);
  vi.doMock('electron-updater', () => ({ default: {
    get autoUpdater() { return selectUpdater('autoUpdater'); },
    AppImageUpdater: class { constructor() { return selectUpdater('AppImageUpdater'); } },
    DebUpdater: class { constructor() { return selectUpdater('DebUpdater'); } },
  } }));
  vi.doMock('node:fs/promises', () => ({
    mkdir: vi.fn(async () => {}), stat: vi.fn(),
    readFile: vi.fn(async (path: string) => {
      if (path === join(root, 'package-type')) return 'deb';
      if (path.endsWith('music-service.json')) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return JSON.stringify(path.endsWith('package.json')
        ? { openMusicUpdates: { repository: 'example/public-releases', macSigned: true } }
        : { theme: 'dark', language: 'en', projectsDirectory: join(root, 'projects') });
    }),
  }));
  vi.doMock('../apps/desktop/src/main/backend-client', () => ({ BackendClient: class { start = backendStart; close = backendClose; invoke = vi.fn(async () => []); } }));
  vi.doMock('../apps/desktop/src/main/vault', () => ({ atomicWrite: vi.fn(), ProviderVault: class { load = vi.fn(async () => {}); clearSessionKeys = clearKeys; } }));
  vi.doMock('../apps/desktop/src/main/window-chrome', () => ({ attachWindowChrome: () => ({ updateTheme: vi.fn() }), windowChromeOptions: () => ({}), readWindowState: vi.fn() }));
  vi.stubEnv('APPIMAGE', appImage);
  vi.stubEnv('PORTABLE_EXECUTABLE_DIR', '');
  const resourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
  Object.defineProperty(process, 'resourcesPath', { configurable: true, value: root });
  try {
    await import('../apps/desktop/src/main/index');
    await vi.waitFor(() => expect(window.loadURL).toHaveBeenCalledOnce());
    const trusted = { sender: webContents, senderFrame: { url: 'openmusic://app/', parent: null } };
    const command = (method: string) => invoke(trusted, method);
    await expect(invoke({ ...trusted, sender: {} }, 'updates.install')).rejects.toThrow('不允许');
    await vi.waitFor(async () => expect(await command('updates.getState')).toMatchObject({ phase: 'available', availableVersion: '1.1.0' }));
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    expect(selectUpdater).toHaveBeenCalledExactlyOnceWith(expectedUpdater);
    expect(await invoke(trusted, 'updates.download', '1.0.9')).toMatchObject({ phase: 'available' });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    expect(await invoke(trusted, 'updates.download', '1.1.0')).toMatchObject({ phase: 'downloaded' });
    const requests = () => webContents.send.mock.calls.filter(([channel]) => channel === 'openmusic:flush-request');
    const reply = (ok: boolean, reason?: string) => ipcMain.emit('openmusic:flush-response', { sender: webContents }, requests().at(-1)![1], ok, reason);

    const deferred = command('updates.install');
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    expect(requests()[0]![2]).toBe('update');
    ipcMain.emit('openmusic:flush-response', { sender: {} }, requests()[0]![1], true);
    expect(backendClose).not.toHaveBeenCalled();
    reply(false, 'deferred');
    expect(await deferred).toMatchObject({ phase: 'downloaded' });
    expect(updater.quitAndInstall).not.toHaveBeenCalled();

    // Cancelling a settings confirmation leaves no latent install intent.
    window.emit('close', { preventDefault: vi.fn() });
    await vi.waitFor(() => expect(requests()).toHaveLength(2));
    expect(requests()[1]![2]).toBeUndefined(); reply(false);
    await vi.waitFor(() => expect(showErrorBox).toHaveBeenCalledOnce());
    expect(backendClose).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();

    updater.quitAndInstall.mockImplementationOnce(() => { updater.emit('error', new Error('Native installer refused')); });
    const failed = command('updates.install'); const duplicate = command('updates.install');
    await vi.waitFor(() => expect(requests()).toHaveLength(3));
    expect(backendClose).not.toHaveBeenCalled(); reply(true);
    expect(await failed).toMatchObject({ phase: 'downloaded', error: 'Native installer refused' }); await duplicate;
    await vi.waitFor(() => expect(backendStart).toHaveBeenCalledTimes(2));
    expect(backendClose).toHaveBeenCalledOnce();
    expect(updater.quitAndInstall).toHaveBeenCalledOnce(); expect(clearKeys).not.toHaveBeenCalled();
    expect(backendClose.mock.invocationCallOrder[0]).toBeLessThan(updater.quitAndInstall.mock.invocationCallOrder[0]!);

    const success = command('updates.install');
    await vi.waitFor(() => expect(requests()).toHaveLength(4)); reply(true);
    expect(await success).toMatchObject({ phase: 'installing' });
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(2);
    const preventQuit = vi.fn(); app.emit('before-quit', { preventDefault: preventQuit });
    expect(preventQuit).not.toHaveBeenCalled();
    app.emit('will-quit'); expect(clearKeys).toHaveBeenCalledOnce();
  } finally {
    app.emit('will-quit'); window.emit('closed'); vi.unstubAllEnvs();
    if (resourcesPath) Object.defineProperty(process, 'resourcesPath', resourcesPath);
    else Reflect.deleteProperty(process, 'resourcesPath');
    for (const name of ['electron', 'electron-updater', 'node:fs/promises', '../apps/desktop/src/main/backend-client', '../apps/desktop/src/main/cli-launcher', '../apps/desktop/src/main/vault', '../apps/desktop/src/main/window-chrome']) vi.doUnmock(name);
    vi.resetModules();
  }
});
