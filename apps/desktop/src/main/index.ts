import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, safeStorage, session, shell } from 'electron';
import { basename, join, resolve } from 'node:path';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { resolveLocale } from '@local-score/player-ui/i18n';
import { BackendClient } from './backend-client';
import { ProviderVault, atomicWrite, type SecretCipher } from './vault';
import { MusicServiceVault } from './music-service-vault';
import { MUSIC_PREVIEW_PATH, MusicPreview } from './music-preview';
import { isTrustedRenderer, resolveAsset, safeError } from './security';
import { attachWindowChrome, readWindowState, windowChromeOptions } from './window-chrome';
import { isApiMethod, type AppEvent, type AppSettings, type ProviderInput } from '../shared/contracts';
import type { ProjectDetail } from '../shared/contracts';
import { SCORE_IMPORT_EXTENSIONS } from '../shared/file-formats';
import { exportDestination, exportDialogOptions, saveArtifactCopy, saveWavWithCredits } from './file-delivery';
import { defaultProjectsDirectory, readSettings, SettingsStore } from './settings';
import { ProjectFileOperations, trashProjectDirectory } from './project-files';
import { AppUpdates, detectLinuxUpdatePackage } from './app-updates';
import { startSparkle } from './sparkle';
import { configureDevelopmentDataRoot } from './dev-data-root';
import { installCliLauncher } from './cli-launcher';
import { applicationMenu } from './application-menu';
import { localizeDiagnostic, translatorFor } from '../shared/localization';

const productName = 'OpenMusic';
protocol.registerSchemesAsPrivileged([{ scheme: 'openmusic', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }]);
configureDevelopmentDataRoot(app);
const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.quit();
let window: BrowserWindow | undefined;
let windowChrome: ReturnType<typeof attachWindowChrome> | undefined;
let backend: BackendClient | undefined;
let vault: ProviderVault | undefined;
let musicService: MusicServiceVault;
let preferences: SettingsStore;
let quitting = false;
let closeRequested = false;
let updates: AppUpdates;
let restoreBackend: (() => Promise<void>) | undefined;
let recoveringBackend: Promise<void> | undefined;
const developmentURL = process.env.ELECTRON_RENDERER_URL;
const identifiers = z.object({ projectId: z.string().uuid(), artifactId: z.string().uuid() }).strict();
const musicIdentifiers = z.object({ projectId: z.string().uuid(), assetId: z.string().uuid() }).strict();
const musicPreview = new MusicPreview(developmentURL);
let projectOpenSequence = 0;
const emit = (event: AppEvent) => { if (window && !window.isDestroyed()) window.webContents.send('openmusic:event', event); };
const settingsPath = () => join(app.getPath('userData'), 'settings.json');
const projectFiles = new ProjectFileOperations();

const systemLanguage = () => resolveLocale(undefined, app.getPreferredSystemLanguages?.().join(','));
const translate = () => translatorFor(preferences?.value.language ?? systemLanguage());
const setApplicationMenu = (language: AppSettings['language']) => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenu(language, process.platform, payload => emit({ seq: 0, type: 'command', payload }))));
};

function showError(zh: string, en: string, error: unknown) {
  const t = translate();
  dialog.showErrorBox(t(zh, en), localizeDiagnostic(safeError(error), t));
}

async function currentSettings(): Promise<AppSettings> {
  await preferences.settled();
  const error = await backend!.invoke('__directoryStatus');
  return { ...preferences.value, ...(typeof error === 'string' && error ? { projectsDirectoryError: error } : {}) };
}
async function flushRenderer(purpose?: 'update'): Promise<boolean | 'deferred'> {
  if (!window || window.isDestroyed()) return true;
  const id = randomUUID();
  return new Promise(resolve => {
    const finish = (ok: boolean | 'deferred') => { clearTimeout(timer); ipcMain.removeListener('openmusic:flush-response', listener); resolve(ok); };
    const listener = (event: Electron.IpcMainEvent, responseId: unknown, ok: unknown, reason: unknown) => {
      if (event.sender === window?.webContents && responseId === id) finish(ok === true ? true : reason === 'deferred' ? 'deferred' : false);
    };
    const timer = setTimeout(() => finish(false), 10000);
    ipcMain.on('openmusic:flush-response', listener);
    window!.webContents.send('openmusic:flush-request', id, purpose);
  });
}
function recoverAfterFailedInstall() {
  quitting = false;
  if (!restoreBackend || recoveringBackend) return;
  recoveringBackend = restoreBackend().catch(error => {
    showError('本地服务恢复失败', 'Could not restore the local service', error);
  }).finally(() => { recoveringBackend = undefined; });
}
async function requestQuit(install?: () => void): Promise<boolean> {
  if (closeRequested || quitting) return false;
  closeRequested = true;
  try {
    if (recoveringBackend) await recoveringBackend;
    const flushed = await flushRenderer(install ? 'update' : undefined);
    if (flushed === 'deferred') return false;
    if (!flushed) {
      const t = translate();
      dialog.showErrorBox(t('当前操作尚未完成', 'OpenMusic is still working'), t('请等待操作和草稿保存完成，或修复保存错误后再关闭 OpenMusic。', 'Wait for operations and draft saves to finish, or resolve the save error before closing OpenMusic.'));
      return false;
    }
    await preferences.settled();
    if (musicPreview.project) musicPreview.clear(musicPreview.project);
    await musicPreview.waitForReads();
    await backend?.close();
    quitting = true;
    // Update installation can still fail. Keep session credentials until actual
    // exit so the workspace can recover without losing the user's model keys.
    if (install) install();
    else { vault?.clearSessionKeys(); musicService.clearSessionKey(); app.quit(); }
    return true;
  } catch (error) {
    if (install) { recoverAfterFailedInstall(); throw error; }
    showError('无法关闭 OpenMusic', 'Could not close OpenMusic', error);
    return false;
  } finally { closeRequested = false; }
}

async function importScore(input: unknown) {
  await preferences.settled();
  const settings = preferences.value;
  const parsed = z.object({ projectId: z.string().uuid().optional() }).strict().parse(input ?? {});
  if (!parsed.projectId) { const error = await backend!.invoke('__directoryStatus'); if (typeof error === 'string' && error) throw new Error(error); }
  const result = await dialog.showOpenDialog(window!, { title: settings.language === 'en' ? 'Import score' : '导入曲谱', properties: ['openFile'], filters: [{ name: settings.language === 'en' ? 'Scores' : '曲谱', extensions: [...SCORE_IMPORT_EXTENSIONS] }] });
  if (result.canceled || !result.filePaths[0]) return null;
  const file = result.filePaths[0];
  if ((await stat(file)).size > 32 * 1024 * 1024) throw new Error('曲谱文件不能超过 32 MiB');
  const bytes = new Uint8Array(await readFile(file));
  await preferences.settled();
  return backend!.invoke('__importFile', { ...parsed, name: basename(file), bytes, compact: true });
}

async function openProject(action: () => Promise<ProjectDetail | null>) {
  const sequence = ++projectOpenSequence;
  const detail = await action();
  if (detail?.project && sequence === projectOpenSequence && !closeRequested && !quitting) musicPreview.activate(detail.project.id);
  return detail;
}

async function handleCommand(method: string, input: unknown): Promise<unknown> {
  if (!isApiMethod(method)) throw new Error('未知的应用命令');
  await recoveringBackend;
  if (!method.startsWith('settings.') && method !== 'window.getState') await preferences.settled();
  switch (method) {
    case 'window.getState': return readWindowState(window!, process.platform);
    case 'settings.flushLocalStorage': return session.defaultSession.flushStorageData();
    case 'updates.getState': return updates.getState();
    case 'updates.check': return updates.check();
    case 'updates.download': return updates.download(z.string().optional().parse(input));
    case 'updates.install': return updates.install();
    case 'updates.openRelease': return updates.openRelease(z.string().optional().parse(input));
    case 'providers.list': return vault!.list();
    case 'providers.save': return vault!.save(input as ProviderInput);
    case 'providers.remove': return vault!.remove(z.object({ id: z.string() }).strict().parse(input).id);
    case 'providers.test': {
      try { return await backend!.invoke('__testProvider', await vault!.resolveTest(input)); }
      catch (error) { return { ok: false, message: safeError(error) }; }
    }
    case 'providers.listModels': {
      const target = await vault!.resolveModelList(input);
      return backend!.invoke('__listModels', target);
    }
    case 'musicService.get': return musicService.get();
    case 'musicService.save': return musicService.save(input);
    case 'musicService.test': {
      try { return await backend!.invoke('__testMusicService'); }
      catch (error) { return { ok: false, message: safeError(error) }; }
    }
    case 'projects.create':
    case 'projects.welcome': {
      await preferences.settled();
      return openProject(() => backend!.forward(method, input));
    }
    case 'projects.open': {
      await preferences.settled();
      const { activate, ...params } = z.object({ projectId: z.string().uuid(), compact: z.boolean().optional(), activate: z.literal(true).optional() }).strict().parse(input);
      const open = () => backend!.invoke(method, params);
      return activate ? openProject(open) : open();
    }
    case 'projects.import': return openProject(() => importScore(input));
    case 'projects.delete': return projectFiles.delete(async () => {
      const params = z.object({ projectId: z.string().uuid() }).strict().parse(input);
      if (params.projectId === musicPreview.project) {
        musicPreview.clear(params.projectId);
        await musicPreview.waitForReads();
      }
      await backend!.invoke('projects.delete', params);
      musicPreview.clear(params.projectId, true);
    });
    case 'exports.saveAs': return projectFiles.export(async () => {
      const settings = preferences.value;
      const params = identifiers.parse(input);
      const artifact = await backend!.invoke('__artifactInfo', params);
      const result = await dialog.showSaveDialog(window!, exportDialogOptions(artifact, settings.language));
      if (result.canceled || !result.filePath) return false;
      const destination = exportDestination(result.filePath, artifact.format);
      if (artifact.wav) await saveWavWithCredits(artifact.path, destination, artifact.wav);
      else await saveArtifactCopy(artifact.path, destination);
      return true;
    });
    case 'music.preview': return projectFiles.export(async () => {
      if (closeRequested || quitting) throw new Error('应用正在关闭');
      const params = musicIdentifiers.parse(input);
      return musicPreview.authorize(params.projectId, async () => await backend!.invoke('__musicAssetInfo', params));
    });
    case 'music.clearPreview': {
      const { projectId, leave } = z.object({ projectId: z.string().uuid(), leave: z.literal(true).optional() }).strict().parse(input);
      if (leave && projectId === musicPreview.project) projectOpenSequence++;
      return musicPreview.clear(projectId, leave);
    }
    case 'music.saveAs': return projectFiles.export(async () => {
      const params = musicIdentifiers.parse(input);
      const asset = await backend!.invoke('__musicAssetInfo', params);
      const result = await dialog.showSaveDialog(window!, exportDialogOptions(asset, preferences.value.language));
      if (result.canceled || !result.filePath) return false;
      await saveArtifactCopy(asset.path, exportDestination(result.filePath, asset.format), asset);
      return true;
    });
    case 'settings.get': return currentSettings();
    case 'settings.update': {
      const inputSettings = z.object({ theme: z.enum(['system', 'light', 'dark']).optional(), language: z.enum(['zh-CN', 'en']).optional() }).strict().parse(input);
      const previousLanguage = preferences.value.language;
      await preferences.update(inputSettings);
      if (preferences.value.language !== previousLanguage) setApplicationMenu(preferences.value.language);
      windowChrome?.updateTheme(preferences.value.theme);
      return currentSettings();
    }
    case 'settings.chooseDirectory': {
      await preferences.settled();
      const result = await dialog.showOpenDialog(window!, { title: translate()('选择新项目的存储目录', 'Choose where to save new projects'), defaultPath: preferences.value.projectsDirectory, properties: ['openDirectory', 'createDirectory'] });
      if (!result.canceled && result.filePaths[0]) {
        await preferences.chooseDirectory(result.filePaths[0]);
      }
      return currentSettings();
    }
    default: await preferences.settled(); return backend!.forward(method, input);
  }
}

async function bootstrap() {
  const temporaryMacApp = process.platform === 'darwin' && (process.execPath.includes('/AppTranslocation/') || process.execPath.startsWith('/Volumes/'));
  if (app.isPackaged && !temporaryMacApp) {
    void installCliLauncher({
      resourcesPath: process.resourcesPath, executable: process.execPath, home: app.getPath('home'), platform: process.platform,
      appImage: process.env.APPIMAGE, localAppData: process.env.LOCALAPPDATA,
    }).catch(error => console.warn('Could not install the OpenMusic CLI launcher:', error));
  }
  const dataRoot = app.getPath('userData');
  await mkdir(dataRoot, { recursive: true });
  const settings = await readSettings(settingsPath(), () => defaultProjectsDirectory(dataRoot, () => join(app.getPath('documents'), 'OpenMusic')), systemLanguage);
  preferences = new SettingsStore(settings, {
    save: next => atomicWrite(settingsPath(), next),
    changeDirectory: async directory => await backend!.invoke('__setProjectsDirectory', directory),
    restoreDirectory: async previous => { await backend!.invoke('__restoreProjectsDirectory', previous); },
    commitDirectory: directory => backend!.setProjectsDirectory(directory),
  });
  const cipher: SecretCipher = {
    available: async () => {
      const available = await safeStorage.isAsyncEncryptionAvailable();
      if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
      return available;
    },
    encrypt: value => safeStorage.encryptStringAsync(value),
    decrypt: async value => (await safeStorage.decryptStringAsync(Buffer.from(value))).result,
  };
  vault = new ProviderVault(join(dataRoot, 'providers.json'), cipher);
  musicService = new MusicServiceVault(join(dataRoot, 'music-service.json'), cipher);
  await Promise.all([vault.load(), musicService.load()]);
  const assetRoot = app.isPackaged ? join(process.resourcesPath, 'assets') : resolve('public');
  const appIcon = join(assetRoot, 'branding', 'openmusic.png');
  if (!app.isPackaged) app.dock?.setIcon(appIcon);
  const rendererRoot = join(import.meta.dirname, '../renderer');
  protocol.handle('openmusic', async request => {
    try {
      const url = new URL(request.url);
      if (url.pathname.startsWith(MUSIC_PREVIEW_PATH)) return musicPreview.serve(request);
      if (url.hostname !== 'app' || request.method !== 'GET') return new Response('Forbidden', { status: 403 });
      const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
      let file: string;
      try { file = await resolveAsset(rendererRoot, pathname); }
      catch { file = await resolveAsset(assetRoot, pathname); }
      return net.fetch(pathToFileURL(file).href);
    } catch { return new Response('Not found', { status: 404 }); }
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  if (!developmentURL) session.defaultSession.webRequest.onHeadersReceived((details, callback) => callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': ["default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src 'none'"] } }));
  const createBackend = () => new BackendClient({ dataRoot, assetRoot, projectsDirectory: preferences.value.projectsDirectory, resolveProvider: (id, roles) => vault!.resolve(id, roles), resolveMusicService: () => musicService.resolve(), trashProject: directory => trashProjectDirectory(directory, path => shell.trashItem(path)), emit });
  restoreBackend = async () => { backend = createBackend(); await backend.start(); };
  backend = createBackend();
  await backend.start();
  const manifest = app.isPackaged ? JSON.parse(await readFile(join(app.getAppPath(), 'package.json'), 'utf8')) : undefined;
  const linuxPackage = manifest?.openMusicUpdates && process.platform === 'linux'
    ? await detectLinuxUpdatePackage(process.resourcesPath, process.env.APPIMAGE)
    : undefined;
  updates = new AppUpdates({
    currentVersion: app.getVersion(), packaged: app.isPackaged, platform: process.platform,
    linuxPackage, portable: temporaryMacApp || !!process.env.PORTABLE_EXECUTABLE_DIR,
    sparkle: process.platform === 'darwin' && !temporaryMacApp && manifest?.openMusicUpdates?.sparkleFeed
      ? startSparkle(manifest.openMusicUpdates.sparkleFeed) : undefined,
    configuration: manifest?.openMusicUpdates,
    loadUpdater: async () => {
      const updater = (await import('electron-updater')).default;
      if (linuxPackage === 'appimage') return new updater.AppImageUpdater();
      if (linuxPackage === 'deb') return new updater.DebUpdater();
      return updater.autoUpdater;
    },
    emit: state => emit({ seq: 0, type: 'update', payload: state }),
    install: action => requestQuit(action), installationFailed: recoverAfterFailedInstall,
    openExternal: url => shell.openExternal(url),
  });
  nativeTheme.themeSource = settings.theme;
  window = new BrowserWindow({ width: 1440, height: 960, minWidth: 960, minHeight: 640, title: productName, show: false,
    ...(process.platform !== 'darwin' ? { icon: appIcon } : {}),
    ...windowChromeOptions(process.platform, nativeTheme.shouldUseDarkColors),
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false },
  });
  // Window events are transient and must not advance the persisted backend replay cursor.
  windowChrome = attachWindowChrome(window, nativeTheme, process.platform, state => emit({ seq: 0, type: 'window', payload: state }));
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.on('close', event => { if (!quitting) { event.preventDefault(); void requestQuit(); } });
  window.webContents.on('will-navigate', (event, url) => { if (!isTrustedRenderer(url, developmentURL)) event.preventDefault(); });
  const resetMusicPreview = () => { projectOpenSequence++; musicPreview.activate(); };
  window.webContents.on('did-start-navigation', event => { if (event.isMainFrame && !event.isSameDocument) resetMusicPreview(); });
  window.webContents.on('render-process-gone', resetMusicPreview);
  ipcMain.handle('openmusic:invoke', async (event, method: unknown, input: unknown) => {
    if (event.sender !== window?.webContents || !event.senderFrame || event.senderFrame.parent || !isTrustedRenderer(event.senderFrame.url, developmentURL)) throw new Error('不允许的应用调用来源');
    if (typeof method !== 'string') throw new Error('无效的应用命令');
    try { return await handleCommand(method, input); } catch (error) { throw new Error(safeError(error)); }
  });
  setApplicationMenu(settings.language);
  window.once('ready-to-show', () => window?.show());
  if (developmentURL) await window.loadURL(developmentURL); else await window.loadURL('openmusic://app/');
  updates.start();
}
app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', event => {
  if (quitting) return;
  event.preventDefault(); void requestQuit();
});
app.on('will-quit', () => { updates?.dispose(); vault?.clearSessionKeys(); musicService?.clearSessionKey(); musicPreview.activate(); });
if (hasLock) void app.whenReady().then(bootstrap).catch(async error => {
  showError('OpenMusic 无法启动', 'Could not start OpenMusic', error);
  await backend?.close(); quitting = true; app.quit();
});
