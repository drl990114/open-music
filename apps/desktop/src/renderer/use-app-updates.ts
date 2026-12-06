import { useSyncExternalStore } from 'react';
import type { AppUpdateState, OpenMusicBridge } from '../shared/contracts';
import { errorMessage } from './state';

type UpdateAction = 'updates.getState' | 'updates.check' | 'updates.download' | 'updates.install' | 'updates.openRelease';
type UpdateActionArgs = [action: UpdateAction] | [action: 'updates.download' | 'updates.openRelease', expectedVersion: string];
interface UpdateSnapshot { state?: AppUpdateState; pending?: UpdateAction; error?: string }
const stores = new WeakMap<OpenMusicBridge, ReturnType<typeof createUpdateStore>>();
const emptySnapshot: UpdateSnapshot = {};

function createUpdateStore(bridge: OpenMusicBridge) {
  let snapshot: UpdateSnapshot = emptySnapshot;
  let unsubscribe: (() => void) | undefined;
  let loading = false;
  const listeners = new Set<() => void>();
  const publish = (next: UpdateSnapshot) => { snapshot = next; listeners.forEach(listener => listener()); };
  const accept = (state: AppUpdateState | void) => {
    if (!state || typeof state.revision !== 'number' || snapshot.state && state.revision <= snapshot.state.revision) return;
    publish({ ...snapshot, state, error: undefined });
  };
  const refresh = async () => {
    if (loading) return;
    loading = true;
    try { accept(await bridge.invoke('updates.getState', undefined)); }
    catch (cause) { publish({ ...snapshot, error: errorMessage(cause) }); }
    finally { loading = false; }
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) {
        // Subscribe first: a progress event can arrive before the initial IPC snapshot.
        unsubscribe = bridge.subscribe(event => {
          if (event.type === 'update') accept(event.payload as AppUpdateState);
        });
        void refresh();
      }
      return () => { listeners.delete(listener); if (!listeners.size) { unsubscribe?.(); unsubscribe = undefined; } };
    },
    async run(...[action, expectedVersion]: UpdateActionArgs) {
      if (snapshot.pending || (expectedVersion !== undefined && snapshot.state?.availableVersion !== expectedVersion)) return;
      publish({ ...snapshot, pending: action, error: undefined });
      try { accept(await bridge.invoke(action, expectedVersion)); }
      catch (cause) { publish({ ...snapshot, error: errorMessage(cause) }); }
      finally { publish({ ...snapshot, pending: undefined }); }
    },
  };
}

const unavailableStore = {
  getSnapshot: () => emptySnapshot,
  subscribe: () => () => {},
  run: async (..._args: UpdateActionArgs) => {},
};

export function useAppUpdates() {
  const bridge = window.openMusic;
  let store = bridge && stores.get(bridge);
  if (!store && bridge) { store = createUpdateStore(bridge); stores.set(bridge, store); }
  const updates = store ?? unavailableStore;
  return { ...useSyncExternalStore(updates.subscribe, updates.getSnapshot), run: updates.run };
}
