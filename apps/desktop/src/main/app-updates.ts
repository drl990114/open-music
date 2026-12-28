import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppUpdater, UpdateInfo } from 'electron-updater';
import type { AppUpdaterEvents } from 'electron-updater/out/AppUpdater';
import type { AppUpdateState } from '../shared/contracts';
import { type Sparkle, newerStableVersion } from './sparkle';
import { safeError } from './security';

export type UpdateBackend = Pick<AppUpdater, 'on' | 'removeListener' | 'autoDownload' | 'autoInstallOnAppQuit' | 'channel' | 'allowPrerelease' | 'allowDowngrade' | 'fullChangelog' | 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall'>;
type LinuxUpdatePackage = 'appimage' | 'deb';

export async function detectLinuxUpdatePackage(resourcesPath: string, appImage?: string): Promise<LinuxUpdatePackage | undefined> {
  // Linux targets share a staging directory, so an AppImage can contain the deb marker.
  if (appImage) return 'appimage';
  const marker = await readFile(join(resourcesPath, 'package-type'), 'utf8').catch(() => '');
  return marker.trim() === 'deb' ? 'deb' : undefined;
}

interface UpdateOptions {
  currentVersion: string;
  packaged: boolean;
  platform: string;
  linuxPackage?: LinuxUpdatePackage;
  portable?: boolean;
  sparkle?: Sparkle;
  configuration?: unknown;
  loadUpdater(): Promise<UpdateBackend>;
  emit(state: AppUpdateState): void;
  install(action: () => void): Promise<boolean>;
  installationFailed(): void;
  openExternal(url: string): Promise<void>;
}

export function updatePolicy(options: Pick<UpdateOptions, 'currentVersion' | 'packaged' | 'platform' | 'linuxPackage' | 'portable' | 'configuration' | 'sparkle'>): AppUpdateState {
  const base = { currentVersion: options.currentVersion, revision: 0 };
  if (!options.packaged) return { ...base, phase: 'disabled', mode: 'disabled', reason: 'development' };
  const config = options.configuration;
  if (!config || typeof config !== 'object' || !('repository' in config) || typeof config.repository !== 'string'
    || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9_.-]{1,100}$/.test(config.repository)
    || ['.', '..'].includes(config.repository.split('/')[1]))
    return { ...base, phase: 'disabled', mode: 'disabled', reason: 'unconfigured' };
  const releasesUrl = `https://github.com/${config.repository}/releases/latest`;
  const common = { ...base, releasesUrl, phase: 'idle' as const };
  if ((options.platform === 'linux' && !options.linuxPackage) || options.portable || !['darwin', 'win32', 'linux'].includes(options.platform))
    return { ...common, mode: 'manual', reason: 'unsupported-package' };
  if (options.platform === 'darwin') {
    if (options.sparkle) return { ...common, mode: 'automatic', backgroundDownload: true };
    if ('sparkleFeed' in config) return { ...common, mode: 'manual', reason: 'unsupported-package' };
    if (!('macSigned' in config) || config.macSigned !== true)
      return { ...common, mode: 'manual', reason: 'unsigned-mac' };
  }
  return { ...common, mode: 'automatic' };
}

function notesForRelease({ version, releaseNotes }: UpdateInfo): string | undefined {
  const notes = Array.isArray(releaseNotes) ? releaseNotes.find(entry => entry?.version === version)?.note : releaseNotes;
  return typeof notes === 'string' ? notes.trim() || undefined : undefined;
}

/** Owns library state in the main process. Renderers receive snapshots, never download URLs or installer paths. */
export class AppUpdates {
  private state: AppUpdateState;
  private updater?: UpdateBackend;
  private loading?: Promise<UpdateBackend>;
  private checking?: Promise<AppUpdateState>;
  private downloading?: Promise<AppUpdateState>;
  private installing?: Promise<AppUpdateState>;
  private downloaded = false;
  private disposed = false;
  private started = false;
  private timer?: ReturnType<typeof setTimeout>;
  private listeners: Array<() => void> = [];
  private readonly sparkle?: Sparkle;
  constructor(private readonly options: UpdateOptions) {
    this.state = updatePolicy(options);
    if (this.state.backgroundDownload && options.sparkle) {
      this.sparkle = options.sparkle;
      this.sparkle.setEventHandler(event => this.onSparkleEvent(event));
    }
  }
  getState(): AppUpdateState { return { ...this.state, ...(this.state.progress ? { progress: { ...this.state.progress } } : {}) }; }
  private change(change: Partial<AppUpdateState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...change, revision: this.state.revision + 1 };
    this.options.emit(this.getState());
  }
  private fail(error: unknown) {
    const installing = this.state.phase === 'installing';
    if (this.sparkle) this.downloaded = false;
    this.change({ phase: this.downloaded ? 'downloaded' : 'error', error: safeError(error) });
    if (installing) this.options.installationFailed();
  }
  private onSparkleEvent(event: import('electron-sparkle-updater').SparkleBridgeEvent) {
    if (this.disposed) return;
    const { phase, availableVersion, currentVersion } = this.state;
    if (event.type === 'error') return this.fail(new Error(event.message || 'Sparkle update failed'));
    if (phase !== 'checking' && phase !== 'downloading') return;
    if (event.type === 'update-not-available') {
      this.change({ phase: 'not-available', availableVersion: undefined, releaseNotes: undefined, progress: undefined });
    } else if (event.type === 'download-progress' && phase === 'downloading') {
      // Extraction follows download. Do not reset the progress bar to zero.
      const percent = event.phase === 'apply' ? 100 : Math.floor(Math.min(100, Math.max(0, event.percent ?? 0)));
      if (percent !== this.state.progress?.percent || event.fallback)
        this.change({ progress: { percent, transferred: event.transferred ?? 0, total: event.total ?? 0, bytesPerSecond: 0 } });
    } else if (event.type === 'update-available' || event.type === 'update-downloaded') {
      // A resumed Sparkle install can report readiness without a fresh download.
      const version = event.version || (phase === 'downloading' ? availableVersion : undefined);
      if (!version || !newerStableVersion(version, currentVersion) || (phase === 'downloading' && version !== availableVersion)) {
        this.sparkle?.discardDownloadedUpdate();
        return this.fail(new Error('Unexpected Sparkle update version'));
      }
      this.downloaded = event.type === 'update-downloaded';
      this.change({ phase: this.downloaded ? 'downloaded' : 'downloading', availableVersion: version,
        releaseNotes: event.releaseNotes?.trim() || (availableVersion === version ? this.state.releaseNotes : undefined),
        progress: undefined, error: undefined });
    }
  }
  private backend(): Promise<UpdateBackend> {
    if (this.updater) return Promise.resolve(this.updater);
    if (this.loading) return this.loading;
    this.loading = this.options.loadUpdater().then(updater => {
      if (this.disposed) throw new Error('Update service has stopped');
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      // This first integration follows stable releases only, including from a preview build.
      updater.channel = 'latest';
      updater.allowPrerelease = false;
      // The channel setter enables downgrades; override that after selecting the feed.
      updater.allowDowngrade = false;
      // Ask GitHub for versioned Atom entries so we can select the offered release's notes.
      updater.fullChangelog = true;
      const listen = <K extends keyof AppUpdaterEvents>(event: K, handler: AppUpdaterEvents[K]) => {
        updater.on(event, handler);
        this.listeners.push(() => updater.removeListener(event, handler));
      };
      listen('error', (error: Error) => this.fail(error));
      listen('update-available', info => {
        if (this.downloaded || this.state.phase !== 'checking') return;
        this.change({ phase: 'available', availableVersion: info.version, releaseNotes: notesForRelease(info), progress: undefined, error: undefined });
      });
      listen('update-not-available', () => {
        if (this.downloaded || this.state.phase !== 'checking') return;
        this.change({ phase: 'not-available', availableVersion: undefined, releaseNotes: undefined, progress: undefined, error: undefined });
      });
      listen('download-progress', (progress: NonNullable<AppUpdateState['progress']>) => {
        if (this.state.phase === 'downloading') this.change({ progress: { percent: Math.min(100, Math.max(0, progress.percent)), transferred: progress.transferred, total: progress.total, bytesPerSecond: progress.bytesPerSecond } });
      });
      listen('update-downloaded', info => {
        if (this.state.mode !== 'automatic' || this.state.phase !== 'downloading') return;
        this.downloaded = true;
        const releaseNotes = notesForRelease(info) ?? (info.version === this.state.availableVersion ? this.state.releaseNotes : undefined);
        this.change({ phase: 'downloaded', availableVersion: info.version, releaseNotes, progress: undefined, error: undefined });
      });
      this.updater = updater;
      return updater;
    }).finally(() => { this.loading = undefined; });
    return this.loading;
  }
  check(): Promise<AppUpdateState> {
    if (this.checking) return this.checking;
    if (this.disposed || this.state.mode === 'disabled' || this.downloading || this.installing || this.downloaded ||
        this.state.phase === 'checking' || this.state.phase === 'downloading') return Promise.resolve(this.getState());
    this.change({ phase: 'checking', error: undefined });
    this.checking = Promise.resolve().then(async () => {
      if (this.disposed) return this.getState();
      try {
        if (this.sparkle) {
          this.sparkle.checkForUpdates();
          return this.getState();
        }
        const updater = await this.backend();
        const result = await updater.checkForUpdates();
        if (!result && this.state.phase === 'checking') throw new Error('This installation cannot check for updates.');
      } catch (error) { this.fail(error); }
      return this.getState();
    }).finally(() => { this.checking = undefined; });
    return this.checking;
  }
  download(expectedVersion?: string): Promise<AppUpdateState> {
    if (this.sparkle) return Promise.resolve(this.getState());
    if (expectedVersion !== undefined && expectedVersion !== this.state.availableVersion) return Promise.resolve(this.getState());
    if (this.downloading) return this.downloading;
    if (this.disposed || this.state.mode !== 'automatic' || this.checking || this.installing || this.downloaded || !this.state.availableVersion || !['available', 'error'].includes(this.state.phase)) return Promise.resolve(this.getState());
    this.change({ phase: 'downloading', progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 }, error: undefined });
    this.downloading = Promise.resolve().then(async () => {
      try { await (await this.backend()).downloadUpdate(); }
      catch (error) { this.fail(error); }
      return this.getState();
    }).finally(() => { this.downloading = undefined; });
    return this.downloading;
  }
  install(): Promise<AppUpdateState> {
    if (this.installing) return this.installing;
    if (this.disposed || this.state.mode !== 'automatic' || !this.downloaded || this.state.phase !== 'downloaded') return Promise.resolve(this.getState());
    const version = this.state.availableVersion;
    this.installing = Promise.resolve().then(async () => {
      if (this.disposed || !this.downloaded) return this.getState();
      try {
        await this.options.install(() => {
          // An installer error may have invalidated the staged update while saving.
          // Throw so requestQuit restores the backend instead of checking a new version.
          if (this.disposed || !this.downloaded || this.state.phase !== 'downloaded' || this.state.availableVersion !== version)
            throw new Error(this.state.error ?? 'The update is no longer ready.');
          this.change({ phase: 'installing', error: undefined });
          if (this.sparkle) this.sparkle.installUpdateNow();
          else this.updater!.quitAndInstall(false, true);
        });
      } catch (error) { this.fail(error); }
      return this.getState();
    }).finally(() => { this.installing = undefined; });
    return this.installing;
  }
  async openRelease(expectedVersion?: string): Promise<void> {
    // A canonical URL derived from trusted build metadata, never an IPC argument or release note.
    const { releasesUrl, availableVersion } = this.state;
    if (!releasesUrl || (expectedVersion !== undefined && expectedVersion !== availableVersion)) return;
    const url = availableVersion ? new URL(`tag/v${encodeURIComponent(availableVersion)}`, releasesUrl).href : releasesUrl;
    await this.options.openExternal(url);
  }
  start() {
    if (this.disposed || this.state.mode === 'disabled' || this.started) return;
    this.started = true;
    const check = () => {
      void this.check().finally(() => {
        if (this.disposed) return;
        this.timer = setTimeout(check, 4 * 60 * 60 * 1000);
        this.timer.unref?.();
      });
    };
    check();
  }
  dispose() {
    this.disposed = true;
    this.sparkle?.setEventHandler(null);
    if (this.timer) clearTimeout(this.timer);
    for (const remove of this.listeners) remove();
    this.listeners = [];
  }
}
