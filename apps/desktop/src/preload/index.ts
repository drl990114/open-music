import { contextBridge, ipcRenderer } from 'electron';
import { API_METHODS, type ApiMethod, type AppEvent, type OpenMusicBridge } from '../shared/contracts';
const allowed = new Set<ApiMethod>(API_METHODS);
const bridge: OpenMusicBridge = {
  invoke: (method, input) => {
    if (!allowed.has(method)) return Promise.reject(new Error('Unknown application command'));
    return ipcRenderer.invoke('openmusic:invoke', method, input);
  },
  subscribe: (listener) => {
    const onEvent = (_event: Electron.IpcRendererEvent, payload: AppEvent) => listener(payload);
    ipcRenderer.on('openmusic:event', onEvent);
    return () => ipcRenderer.removeListener('openmusic:event', onEvent);
  },
  onBeforeClose: handler => {
    const flush = (_event: Electron.IpcRendererEvent, id: string, purpose?: unknown) => {
      void Promise.resolve().then(() => handler(purpose === 'update' ? 'update' : undefined)).then(
        () => ipcRenderer.send('openmusic:flush-response', id, true),
        error => ipcRenderer.send('openmusic:flush-response', id, false, error && typeof error === 'object' && error.name === 'OpenMusicCloseDeferred' ? 'deferred' : undefined),
      );
    };
    ipcRenderer.on('openmusic:flush-request', flush);
    return () => ipcRenderer.removeListener('openmusic:flush-request', flush);
  },
};
contextBridge.exposeInMainWorld('openMusic', bridge);
