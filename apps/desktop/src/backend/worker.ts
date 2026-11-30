import { randomUUID } from 'node:crypto';
import type { ModelRole } from '@local-score/music-generation/model';
import { createBackend } from './index';
import type { ProviderTestTarget, ResolvedMusicService, ResolvedProvider } from '../shared/contracts';
import { safeError } from '../main/security';

interface ParentPort { on(event: 'message', listener: (event: { data: unknown }) => void): void; postMessage(message: unknown): void }
const port = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort;
if (!port) throw new Error('The local service must run in an Electron utility process');
const parent = port;
let backend: Awaited<ReturnType<typeof createBackend>> | undefined;
const credentials = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
const trashRequests = new Map<string, { resolve(): void; reject(error: Error): void }>();
function trashProject(directory: string): Promise<void> {
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    trashRequests.set(id, { resolve, reject });
    parent.postMessage({ type: 'trash-project-request', id, directory });
  });
}
function requestCredential<T>(request: { type: 'credential-request'; profileId: string; roles: readonly ModelRole[] } | { type: 'music-credential-request' }): Promise<T> {
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { credentials.delete(id); reject(new Error('读取模型配置超时')); }, 15000);
    credentials.set(id, { resolve: value => { clearTimeout(timeout); resolve(value as T); }, reject: error => { clearTimeout(timeout); reject(error); } });
    try { parent.postMessage({ ...request, id }); }
    catch (error) { clearTimeout(timeout); credentials.delete(id); reject(error); }
  });
}
const resolveProvider = (profileId: string, roles: readonly ModelRole[]) => requestCredential<ResolvedProvider>({ type: 'credential-request', profileId, roles });
const resolveMusicService = () => requestCredential<ResolvedMusicService>({ type: 'music-credential-request' });
parent.on('message', async ({ data }) => {
  const message = data as { type: string; id: string; method: string; input: unknown; dataRoot: string; assetRoot: string; projectsDirectory: string; value: unknown; error?: string };
  if (message.type === 'trash-project-response') {
    const pending = trashRequests.get(message.id); trashRequests.delete(message.id);
    if (message.error) pending?.reject(new Error(message.error)); else pending?.resolve();
    return;
  }
  if (message.type === 'credential-response') {
    const pending = credentials.get(message.id); credentials.delete(message.id);
    if (message.error) pending?.reject(new Error(message.error)); else pending?.resolve(message.value);
    return;
  }
  if (message.type === 'init') {
    try {
      backend = await createBackend({ dataRoot: message.dataRoot, assetRoot: message.assetRoot, projectsDirectory: message.projectsDirectory, resolveProvider, resolveMusicService, trashProject, emit: event => parent.postMessage({ type: 'event', event }) });
      parent.postMessage({ type: 'ready' });
    } catch (error) { parent.postMessage({ type: 'init-error', error: safeError(error) }); }
    return;
  }
  if (message.type !== 'request') return;
  try {
    if (!backend) throw new Error('本地服务未就绪');
    let value: unknown;
    switch (message.method) {
      case '__importFile': value = await backend.importFile(message.input as Parameters<typeof backend.importFile>[0]); break;
      case '__artifactPath': {
        const input = message.input as { projectId: string; artifactId: string };
        value = await backend.artifactPath(input.projectId, input.artifactId); break;
      }
      case '__artifactInfo': {
        const input = message.input as { projectId: string; artifactId: string };
        value = await backend.artifactInfo(input.projectId, input.artifactId); break;
      }
      case '__musicAssetInfo': {
        const input = message.input as { projectId: string; assetId: string };
        value = await backend.musicAssetInfo(input.projectId, input.assetId); break;
      }
      case '__setProjectsDirectory': value = await backend.setProjectsDirectory(message.input as string); break;
      case '__restoreProjectsDirectory': value = backend.restoreProjectsDirectory(message.input as Parameters<typeof backend.restoreProjectsDirectory>[0]); break;
      case '__directoryStatus': value = backend.storageError(); break;
      case '__testProvider': value = await backend.testProvider(message.input as ProviderTestTarget); break;
      case '__testMusicService': value = await backend.testMusicService(await resolveMusicService()); break;
      case '__close': value = await backend.close(); break;
      default: value = await backend.invoke(message.method, message.input);
    }
    parent.postMessage({ type: 'response', id: message.id, value });
  } catch (error) { parent.postMessage({ type: 'response', id: message.id, error: safeError(error) }); }
});
