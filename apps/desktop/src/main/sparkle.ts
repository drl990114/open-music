import { loadSparkleBridge, type SparkleBridge } from 'electron-sparkle-updater';

export type Sparkle = Pick<SparkleBridge, 'setEventHandler' | 'installUpdateNow' | 'checkForUpdates' | 'discardDownloadedUpdate'>;

// Only stable packages carry the native bridge and a matching public key in Info.plist.
export function startSparkle(appcastUrl: string): Sparkle | undefined {
  try {
    const bridge = loadSparkleBridge({ isPackaged: true, resourcesPath: process.resourcesPath, log: console.warn });
    if (bridge?.init({ appcastUrl })) {
      bridge.setAutomaticChecks(false);
      return bridge;
    }
  } catch (error) {
    console.warn('Sparkle could not start, using the releases page.', error);
  }
}

export function newerStableVersion(version: string, current: string) {
  const stable = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
  if (!stable.test(version) || !stable.test(current)) return false;
  const parts = current.split('.');
  for (const [i, next] of version.split('.').entries()) {
    if (next !== parts[i]) return next.length === parts[i].length ? next > parts[i] : next.length > parts[i].length;
  }
  return false;
}
