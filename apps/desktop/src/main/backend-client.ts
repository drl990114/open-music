import { utilityProcess, type UtilityProcess } from 'electron';
import { randomUUID } from 'node:crypto';
import type { ModelRole } from '@local-score/music-generation/model';
import workerPath from '../backend/worker?modulePath';
import type { BackendCommands } from '../shared/backend-contracts';
import type { AppEvent, ApiMap, BackendMethod, ResolvedMusicService, ResolvedProvider } from '../shared/contracts';
import { modelRoles } from '../shared/model-readiness';
import { safeError } from './security';
interface ClientOptions {
  dataRoot: string; assetRoot: string; projectsDirectory: string;
  resolveProvider(id: string, roles: readonly ModelRole[]): Promise<ResolvedProvider>;
  resolveMusicService(): Promise<ResolvedMusicService>;
  trashProject?(directory: string): Promise<void>;
  emit(event: AppEvent): void;
}
export class BackendClient {
  private child?: UtilityProcess;
  private starting?: Promise<void>;
  private pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
  private trashOperations = new Set<Promise<void>>();
  private closing = false;
  constructor(private readonly options: ClientOptions) {}
  async start(): Promise<void> {
    if (this.closing) throw new Error('应用正在关闭');
    // A worker exit does not cancel a native filesystem move. Never reopen its
    // SQLite files in a replacement worker until that move has settled.
    if (this.trashOperations.size) await this.waitForTrash();
    if (this.closing) throw new Error('应用正在关闭');
    if (this.starting) return this.starting;
    this.starting = new Promise<void>((resolve, reject) => {
      const child = utilityProcess.fork(workerPath, [], { serviceName: 'OpenMusic local service', stdio: 'pipe' });
      this.child = child;
      const timeout = setTimeout(() => { reject(new Error('本地服务启动超时')); child.kill(); }, 20000);
      child.on('message', async (message: { type: string; id?: string; value?: unknown; error?: string; profileId?: string; roles?: ModelRole[]; directory?: string; event?: AppEvent }) => {
        if (message.type === 'ready') { clearTimeout(timeout); resolve(); }
        else if (message.type === 'init-error') { clearTimeout(timeout); reject(new Error(message.error ?? '本地服务启动失败')); child.kill(); }
        else if (message.type === 'event' && message.event) this.options.emit(message.event);
        else if (message.id && (message.type === 'music-credential-request' || message.type === 'credential-request' && message.profileId)) {
          if (this.child !== child || this.closing) return;
          let response: { value?: ResolvedProvider | ResolvedMusicService; error?: string };
          try { response = { value: await (message.type === 'music-credential-request' ? this.options.resolveMusicService() : this.options.resolveProvider(message.profileId!, message.roles ?? modelRoles)) }; }
          catch (error) { response = { error: safeError(error) }; }
          if (this.child === child && !this.closing) {
            try { child.postMessage({ type: 'credential-response', id: message.id, ...response }); }
            catch { /* The process exited while its OS key lookup was pending. */ }
          }
        } else if (message.type === 'trash-project-request' && message.id && typeof message.directory === 'string') {
          const directory = message.directory;
          const task = (async () => {
            let error: string | undefined;
            try {
              if (!this.options.trashProject || this.child !== child || this.closing) throw new Error('回收站服务不可用');
              await this.options.trashProject(directory);
            } catch (cause) { error = safeError(cause); }
            if (this.child === child) {
              try { child.postMessage({ type: 'trash-project-response', id: message.id, ...(error ? { error } : {}) }); }
              catch { /* The caller exited; the filesystem remains authoritative. */ }
            }
          })();
          this.trashOperations.add(task);
          try { await task; } finally { this.trashOperations.delete(task); }
        } else if (message.type === 'response' && message.id) {
          const pending = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (message.error) pending?.reject(new Error(message.error)); else pending?.resolve(message.value);
        }
      });
      child.on('exit', () => {
        if (this.child !== child) return;
        clearTimeout(timeout); this.child = undefined; this.starting = undefined;
        reject(new Error('本地服务已退出'));
        for (const pending of this.pending.values()) pending.reject(new Error('本地服务已中断；重新打开项目后可显式续跑任务'));
        this.pending.clear();
        if (!this.closing) this.options.emit({ seq: 0, type: 'backend', payload: { status: 'interrupted' } });
      });
      child.on('spawn', () => child.postMessage({ type: 'init', dataRoot: this.options.dataRoot, assetRoot: this.options.assetRoot, projectsDirectory: this.options.projectsDirectory }));
      // Runtime output can contain provider payloads. Only structured, redacted errors reach the UI.
      child.stdout?.resume(); child.stderr?.resume();
    });
    return this.starting;
  }
  async invoke<K extends keyof BackendCommands>(method: K, ...args: void extends BackendCommands[K]['input']
    ? [input?: BackendCommands[K]['input']] : [input: BackendCommands[K]['input']]): Promise<BackendCommands[K]['output']> {
    await this.start();
    return this.request(method, args[0]);
  }
  // Renderer input stays unknown until parsed by the destination's schema.
  async forward<K extends BackendMethod>(method: K, input: unknown): Promise<ApiMap[K]['output']> {
    await this.start();
    return this.request(method, input);
  }
  private request<K extends keyof BackendCommands>(method: K, input?: unknown): Promise<BackendCommands[K]['output']> {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: value => resolve(value as BackendCommands[K]['output']), reject });
      try { this.child!.postMessage({ type: 'request', id, method, input }); }
      catch (error) { this.pending.delete(id); reject(error); }
    });
  }
  setProjectsDirectory(directory: string) { this.options.projectsDirectory = directory; }
  private async waitForTrash() {
    while (this.trashOperations.size) await Promise.allSettled([...this.trashOperations]);
  }
  async close() {
    if (this.closing) return;
    this.closing = true;
    if (this.trashOperations.size) await this.waitForTrash();
    const child = this.child;
    if (child) {
      const deadline = setTimeout(() => child.kill(), 5000);
      try { await this.request('__close'); } catch { /* A crashed service already persisted recovery state. */ }
      finally { clearTimeout(deadline); child.kill(); }
    }
  }
}
