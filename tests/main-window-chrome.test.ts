import { EventEmitter } from 'node:events';
import { join, resolve } from 'node:path';
import type { BrowserWindow, MenuItemConstructorOptions, NativeTheme } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { attachWindowChrome, readWindowState, windowAppearance, windowChromeOptions } from '../apps/desktop/src/main/window-chrome';
import { API_METHODS } from '../apps/desktop/src/shared/contracts';

function mockNativeWindow() {
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: vi.fn(() => false),
    isFocused: vi.fn(() => true),
    isFullScreen: vi.fn(() => false),
    isMaximized: vi.fn(() => false),
    setTitleBarOverlay: vi.fn(),
    setBackgroundColor: vi.fn(),
  });
  const theme = Object.assign(new EventEmitter(), { themeSource: 'system', shouldUseDarkColors: false });
  return { window, theme, nativeWindow: window as unknown as BrowserWindow, nativeTheme: theme as unknown as NativeTheme };
}

describe('native window chrome', () => {
  it('keeps system traffic lights on macOS and native overlays on Windows/Linux', () => {
    expect(windowChromeOptions('darwin', false)).toEqual({ titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 13 }, backgroundColor: '#f3f3f3', autoHideMenuBar: false });
    for (const platform of ['win32', 'linux'] as const) {
      const options = windowChromeOptions(platform, true);
      expect(options).toMatchObject({ titleBarStyle: 'hidden', titleBarOverlay: { color: '#121212', symbolColor: '#f5f5f5', height: 40 }, autoHideMenuBar: true });
      expect(options).not.toHaveProperty('frame');
      expect(options).not.toHaveProperty('trafficLightPosition');
    }
    expect(API_METHODS).toContain('window.getState');
    expect(API_METHODS).not.toContain('window.close');
  });

  it('updates overlay colors for system appearance, explicit appearance, and focus', () => {
    const { window, theme, nativeWindow, nativeTheme } = mockNativeWindow();
    const emitState = vi.fn();
    const chrome = attachWindowChrome(nativeWindow, nativeTheme, 'win32', emitState);
    expect(window.setTitleBarOverlay).toHaveBeenLastCalledWith(windowAppearance(false));
    theme.shouldUseDarkColors = true;
    theme.emit('updated');
    expect(window.setTitleBarOverlay).toHaveBeenLastCalledWith(windowAppearance(true));
    window.isFocused.mockReturnValue(false);
    window.emit('blur');
    expect(window.setTitleBarOverlay).toHaveBeenLastCalledWith(windowAppearance(true, false));
    expect(emitState).toHaveBeenLastCalledWith({ platform: 'win32', focused: false, fullScreen: false, maximized: false });
    for (const preference of ['light', 'dark', 'system'] as const) {
      chrome.updateTheme(preference);
      expect(theme.themeSource).toBe(preference);
    }
    chrome.dispose();
  });

  it('reports native full-screen/maximize state and removes every owned listener on close', () => {
    const { window, theme, nativeWindow, nativeTheme } = mockNativeWindow();
    const emitState = vi.fn();
    const chrome = attachWindowChrome(nativeWindow, nativeTheme, 'darwin', emitState);
    window.isFullScreen.mockReturnValue(true);
    window.isMaximized.mockReturnValue(true);
    window.emit('enter-full-screen');
    expect(emitState).toHaveBeenLastCalledWith({ platform: 'darwin', focused: true, fullScreen: true, maximized: true });
    expect(window.setTitleBarOverlay).not.toHaveBeenCalled();
    expect(readWindowState(nativeWindow, 'freebsd').platform).toBe('other');
    window.emit('closed');
    expect(theme.listenerCount('updated')).toBe(0);
    expect(window.eventNames()).toEqual([]);
    const calls = window.setBackgroundColor.mock.calls.length;
    theme.emit('updated');
    chrome.updateTheme('dark');
    chrome.dispose();
    expect(window.setBackgroundColor).toHaveBeenCalledTimes(calls);
  });

  it('does not replace or bypass the existing close/save handler', () => {
    const { window, nativeWindow, nativeTheme } = mockNativeWindow();
    const requestQuit = vi.fn();
    const preventDefault = vi.fn();
    const beforeClose = (event: { preventDefault(): void }) => { event.preventDefault(); requestQuit(); };
    window.on('close', beforeClose);
    const chrome = attachWindowChrome(nativeWindow, nativeTheme, 'darwin', vi.fn());
    expect(window.listeners('close')).toEqual([beforeClose]);
    window.emit('close', { preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(requestQuit).toHaveBeenCalledOnce();
    chrome.dispose();
    expect(window.listeners('close')).toEqual([beforeClose]);
  });
});

it('keeps window-state IPC trusted and native close behind the actual renderer flush chain', async () => {
  const mockRoot = resolve('/mock');
  const { window, theme } = mockNativeWindow();
  const webContents = Object.assign(new EventEmitter(), { send: vi.fn(), setWindowOpenHandler: vi.fn() });
  const nativeWindow = Object.assign(window, { webContents, loadURL: vi.fn(async () => {}), show: vi.fn(), isMinimized: vi.fn(() => false), restore: vi.fn(), focus: vi.fn() });
  const dock = process.platform === 'darwin' ? { setIcon: vi.fn() } : undefined;
  const createWindow = vi.fn(function () { return nativeWindow; });
  const app = Object.assign(new EventEmitter(), { dock, isPackaged: false, getVersion: () => '0.0.1', requestSingleInstanceLock: () => true, getPath: (name: string) => {
    if (name === 'documents') throw new Error('Documents is unavailable');
    return join(mockRoot, name);
  }, whenReady: async () => {}, quit: vi.fn() });
  type InvokeHandler = (event: unknown, method: unknown, input: unknown) => Promise<unknown>;
  const handlers = new Map<string, InvokeHandler>();
  const ipcMain = Object.assign(new EventEmitter(), { handle: (channel: string, handler: InvokeHandler) => { handlers.set(channel, handler); } });
  const showErrorBox = vi.fn();
  const backendClose = vi.fn(async () => {});
  const clearSessionKeys = vi.fn();
  const atomicWrite = vi.fn(async () => {});
  const flushStorageData = vi.fn();
  let menuTemplate: MenuItemConstructorOptions[] = [];
  const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }));
  const showSaveDialog = vi.fn(async () => ({ canceled: false, filePath: join(mockRoot, 'Chosen piece') }));
  const backendInvoke = vi.fn(async () => ({ path: join(mockRoot, 'artifacts/uuid.mid'), name: 'Readable study.mid', format: 'mid' }));
  const copyFile = vi.fn(async () => {});
  const rename = vi.fn(async () => {});
  vi.resetModules();
  vi.doMock('electron', () => ({
    app, nativeTheme: theme, ipcMain, dialog: { showErrorBox, showOpenDialog, showSaveDialog },
    BrowserWindow: createWindow,
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    session: { defaultSession: { flushStorageData, setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), webRequest: { onHeadersReceived: vi.fn() } } },
    Menu: { buildFromTemplate: vi.fn(value => { menuTemplate = value; return value; }), setApplicationMenu: vi.fn() }, net: {}, safeStorage: {},
  }));
  vi.doMock('node:fs/promises', () => ({
    mkdir: vi.fn(async () => {}),
    readFile: vi.fn(async (path: string) => {
      if (path.endsWith('music-service.json')) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return JSON.stringify({ theme: 'dark', language: 'en', projectsDirectory: join(mockRoot, 'projects') });
    }),
    copyFile, rename, rm: vi.fn(async () => {}), stat: vi.fn(),
  }));
  vi.doMock('../apps/desktop/src/main/backend-client', () => ({ BackendClient: class { start = vi.fn(async () => {}); close = backendClose; invoke = backendInvoke; } }));
  vi.doMock('../apps/desktop/src/main/vault', () => ({ atomicWrite, ProviderVault: class { load = vi.fn(async () => {}); clearSessionKeys = clearSessionKeys; } }));
  try {
    await import('../apps/desktop/src/main/index');
    await vi.waitFor(() => expect(nativeWindow.loadURL).toHaveBeenCalledOnce());
    const icon = resolve('public/branding/openmusic.png');
    expect(createWindow).toHaveBeenCalledWith(expect.objectContaining({ title: 'OpenMusic', ...(!dock ? { icon } : {}) }));
    if (dock) {
      expect(dock.setIcon).toHaveBeenCalledWith(icon);
      expect(menuTemplate[0]).toMatchObject({ role: 'appMenu', label: 'OpenMusic' });
    }
    expect(theme.themeSource).toBe('dark');
    const invoke = handlers.get('openmusic:invoke')!;
    const trusted = { sender: webContents, senderFrame: { url: 'openmusic://app/', parent: null } };
    expect(await invoke(trusted, 'window.getState', undefined)).toEqual(readWindowState(nativeWindow as unknown as BrowserWindow, process.platform));
    await expect(invoke({ ...trusted, sender: {} }, 'settings.flushLocalStorage', undefined)).rejects.toThrow('不允许');
    expect(flushStorageData).not.toHaveBeenCalled();
    await invoke(trusted, 'settings.flushLocalStorage', undefined);
    expect(flushStorageData).toHaveBeenCalledOnce();
    await expect(invoke({ ...trusted, sender: {} }, 'window.getState', undefined)).rejects.toThrow('不允许');
    await expect(invoke({ ...trusted, senderFrame: { url: 'https://example.com', parent: null } }, 'window.getState', undefined)).rejects.toThrow('不允许');
    await expect(invoke({ ...trusted, senderFrame: { url: 'openmusic://app/', parent: {} } }, 'window.getState', undefined)).rejects.toThrow('不允许');
    await invoke(trusted, 'settings.update', { theme: 'light' });
    expect(atomicWrite).toHaveBeenCalledWith(join(mockRoot, 'userData/settings.json'), expect.objectContaining({ theme: 'light' }));
    expect(theme.themeSource).toBe('light');

    const fileMenu = menuTemplate.find(item => item.label === 'File')!.submenu as MenuItemConstructorOptions[];
    for (const [label, payload] of [['New Project…', 'new-project'], ['Import Score…', 'import-score']]) {
      const command = fileMenu.find(item => item.label === label)!;
      (command.click as () => void)();
      expect(webContents.send).toHaveBeenCalledWith('openmusic:event', { seq: 0, type: 'command', payload });
    }
    expect(showOpenDialog).not.toHaveBeenCalled();
    expect(await invoke(trusted, 'projects.import', {})).toBeNull();
    expect(showOpenDialog).toHaveBeenCalledWith(nativeWindow, expect.objectContaining({ filters: [{ name: 'Scores', extensions: expect.arrayContaining(['json', 'gp7']) }] }));
    await invoke(trusted, 'settings.chooseDirectory', undefined);
    expect(showOpenDialog).toHaveBeenLastCalledWith(nativeWindow, expect.objectContaining({ title: 'Choose where to save new projects' }));
    await invoke(trusted, 'settings.update', { language: 'zh-CN' });
    expect(atomicWrite).toHaveBeenLastCalledWith(join(mockRoot, 'userData/settings.json'), expect.objectContaining({ language: 'zh-CN' }));
    expect(menuTemplate.find(item => item.label === '文件')?.submenu).toEqual(expect.arrayContaining([expect.objectContaining({ label: '新建作品…', accelerator: 'CmdOrCtrl+N' })]));
    if (dock) expect(menuTemplate[0].submenu).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'about', label: '关于 OpenMusic' })]));
    expect(await invoke(trusted, 'projects.import', {})).toBeNull();
    expect(showOpenDialog).toHaveBeenLastCalledWith(nativeWindow, expect.objectContaining({ title: '导入曲谱', filters: [{ name: '曲谱', extensions: expect.arrayContaining(['json', 'gp7']) }] }));
    await invoke(trusted, 'settings.chooseDirectory', undefined);
    expect(showOpenDialog).toHaveBeenLastCalledWith(nativeWindow, expect.objectContaining({ title: '选择新项目的存储目录' }));
    await invoke(trusted, 'settings.update', { language: 'en' });
    expect(menuTemplate.some(item => item.label === 'Edit')).toBe(true);
    const exportInput = { projectId: '016cb555-5cae-4224-b128-3c5d4f35cf38', artifactId: 'b08debe9-b61f-40f9-8e73-bb69d670902b' };
    expect(await invoke(trusted, 'exports.saveAs', exportInput)).toBe(true);
    expect(backendInvoke).toHaveBeenCalledWith('__artifactInfo', exportInput);
    expect(showSaveDialog).toHaveBeenCalledWith(nativeWindow, expect.objectContaining({ title: 'Export score', defaultPath: 'Readable study.mid', filters: [{ name: 'MID', extensions: ['mid'] }] }));
    expect(copyFile).toHaveBeenCalledWith(join(mockRoot, 'artifacts/uuid.mid'), expect.stringContaining(join(mockRoot, '.openmusic-export-')), expect.any(Number));
    expect(rename).toHaveBeenCalledWith(expect.stringContaining(join(mockRoot, '.openmusic-export-')), join(mockRoot, 'Chosen piece.mid'));

    const preventDefault = vi.fn();
    nativeWindow.emit('close', { preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    const firstRequest = webContents.send.mock.calls.find(([channel]) => channel === 'openmusic:flush-request')!;
    expect(backendClose).not.toHaveBeenCalled();
    ipcMain.emit('openmusic:flush-response', { sender: webContents }, firstRequest[1], false);
    await vi.waitFor(() => expect(showErrorBox).toHaveBeenCalledWith('OpenMusic is still working', expect.stringContaining('draft saves')));
    expect(app.quit).not.toHaveBeenCalled();
    expect(backendClose).not.toHaveBeenCalled();
    expect(ipcMain.listenerCount('openmusic:flush-response')).toBe(0);

    nativeWindow.emit('close', { preventDefault });
    const deferredRequest = webContents.send.mock.calls.filter(([channel]) => channel === 'openmusic:flush-request').at(-1)!;
    ipcMain.emit('openmusic:flush-response', { sender: webContents }, deferredRequest[1], false, 'deferred');
    await vi.waitFor(() => expect(ipcMain.listenerCount('openmusic:flush-response')).toBe(0));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(showErrorBox).toHaveBeenCalledOnce();
    expect(app.quit).not.toHaveBeenCalled();
    expect(backendClose).not.toHaveBeenCalled();

    nativeWindow.emit('close', { preventDefault });
    const secondRequest = webContents.send.mock.calls.filter(([channel]) => channel === 'openmusic:flush-request').at(-1)!;
    ipcMain.emit('openmusic:flush-response', { sender: {} }, secondRequest[1], true);
    expect(backendClose).not.toHaveBeenCalled();
    ipcMain.emit('openmusic:flush-response', { sender: webContents }, secondRequest[1], true);
    await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
    expect(backendClose).toHaveBeenCalledOnce();
    expect(clearSessionKeys).toHaveBeenCalledOnce();
    expect(backendClose.mock.invocationCallOrder[0]).toBeLessThan(app.quit.mock.invocationCallOrder[0]!);
    expect(ipcMain.listenerCount('openmusic:flush-response')).toBe(0);
  } finally {
    nativeWindow.emit('closed');
    vi.doUnmock('electron');
    vi.doUnmock('node:fs/promises');
    vi.doUnmock('../apps/desktop/src/main/backend-client');
    vi.doUnmock('../apps/desktop/src/main/vault');
    vi.resetModules();
  }
});
