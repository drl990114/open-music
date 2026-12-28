// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppEvent, AppUpdateState, ProviderProfile } from '../apps/desktop/src/shared/contracts';
import { UpdateNotice, UpdateSettings } from '../apps/desktop/src/renderer/UpdateSettings';
import { UpdateToast } from '../apps/desktop/src/renderer/UpdateToast';
import { Settings, type SettingsHandle } from '../apps/desktop/src/renderer/Settings';

let root: Root;
let container: HTMLDivElement;
let listeners: Set<(event: AppEvent) => void>;
const t = (_zh: string, en: string) => en;
const initial: AppUpdateState = { phase: 'idle', currentVersion: '0.1.0', mode: 'automatic', revision: 0, releasesUrl: 'https://github.com/example/releases/releases' };
const profile: ProviderProfile = { id: 'model', name: 'My model', provider: 'openai', model: 'test-model', outputMode: 'schema', hasKey: false, keyStorage: 'none' };
function bridge(override?: (method: string, input: unknown) => unknown) {
  const invoke = vi.fn(async (method: string, input: unknown) => {
    const result = override?.(method, input);
    if (result !== undefined) return result;
    if (method === 'updates.getState') return initial;
  });
  const subscribe = vi.fn((listener: (event: AppEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, subscribe } });
  return { invoke, subscribe };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function emit(state: Partial<AppUpdateState>) { await act(async () => listeners.forEach(listener => listener({ type: 'update', seq: 0, payload: { ...initial, ...state } }))); }
function button(label: string) { return [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === label); }
async function click(label: string) { await act(async () => button(label)!.click()); }
async function editProfile() {
  const input = document.querySelector<HTMLInputElement>('input[placeholder="My composing model"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Updated model'); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
beforeEach(() => {
  listeners = new Set();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('shares one subscription and keeps newer events when the initial snapshot arrives late', async () => {
  const response = deferred<AppUpdateState>();
  const { invoke, subscribe } = bridge(method => method === 'updates.getState' ? response.promise : undefined);
  const open = vi.fn();
  await act(async () => root.render(<><UpdateNotice t={t} onOpen={open} /><UpdateSettings t={t} /></>));
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledTimes(1);
  await emit({ phase: 'downloaded', availableVersion: '0.2.0', revision: 3 });
  await act(async () => response.resolve({ ...initial, revision: 1 }));
  expect(container.querySelector('[aria-label="App updates"]')).not.toBeNull();
  expect(button('Save and restart to update')).toBeDefined();
  expect(button('Check for updates')).toBeUndefined();
  await click('Update ready');
  expect(open).toHaveBeenCalledOnce();
  await act(async () => root.unmount()); root = createRoot(container);
  expect(listeners.size).toBe(0);
});

it('announces a discovered update, keeps its notes reopenable, and remembers a dismissal for the same version', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  const offer = { phase: 'available', availableVersion: '0.2.0', releaseNotes: '### Score editing' } as const;
  const { invoke } = bridge(method => method === 'updates.getState' ? { ...initial, ...offer, revision: 1 } : undefined);
  const onOpen = vi.fn();
  await act(async () => root.render(<UpdateToast t={t} onOpenUpdates={onOpen} />));
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  const card = () => document.querySelector('.om-update-toast');
  expect(card()?.textContent).toContain('OpenMusic 0.2.0');
  expect(card()?.closest('[data-sonner-toaster]')?.getAttribute('data-y-position')).toBe('bottom');

  await click('View release notes');
  await act(async () => vi.dynamicImportSettled());
  expect(document.querySelector('.om-release-notes h3')?.textContent).toBe('Score editing');
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  expect(card()).not.toBeNull();
  await click('View release notes');
  expect(document.querySelector('.om-release-notes')).not.toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  expect(invoke.mock.calls).toEqual([['updates.getState', undefined]]);
  expect(onOpen).not.toHaveBeenCalled();

  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Dismiss update notification"]')!.click());
  await act(async () => vi.advanceTimersByTimeAsync(32));
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(card()).toBeNull();
  await emit({ ...offer, phase: 'checking', revision: 2 });
  await emit({ ...offer, revision: 3 });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(card()).toBeNull();

  await emit({ phase: 'available', availableVersion: '0.3.0', revision: 4 });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(card()?.textContent).toContain('OpenMusic 0.3.0');
  expect(document.querySelectorAll('.om-update-toast')).toHaveLength(1);
});

it.each([
  { mode: 'automatic' as const, label: 'Download update', method: 'updates.download' },
  { mode: 'manual' as const, label: 'Open releases page', method: 'updates.openRelease' },
])('offers the $mode update action from the toast', async ({ mode, label, method }) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  const { invoke } = bridge();
  const onOpen = vi.fn();
  await act(async () => root.render(<UpdateToast t={t} onOpenUpdates={onOpen} />));
  await emit({ phase: 'not-available', revision: 1 });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(document.querySelector('.om-update-toast')).toBeNull();

  await emit({ phase: 'available', mode, availableVersion: '0.2.0', revision: 2 });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  await click(label);
  expect(onOpen).toHaveBeenCalledTimes(mode === 'automatic' ? 1 : 0);
  expect(invoke.mock.calls).toEqual([['updates.getState', undefined], [method, '0.2.0']]);
  await act(async () => vi.advanceTimersByTimeAsync(32));
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(document.querySelector('.om-update-toast')).toBeNull();
});

it('downloads in the background without interrupting editing and offers one explicit restart when ready', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  const { invoke } = bridge();
  const onOpen = vi.fn();
  await act(async () => root.render(<><UpdateNotice t={t} onOpen={onOpen} /><UpdateToast t={t} onOpenUpdates={onOpen} /></>));
  const update = { backgroundDownload: true, availableVersion: '0.3.1', releaseNotes: '### Improvements' };
  await emit({ backgroundDownload: true, phase: 'checking', revision: 1 });
  for (const revision of [2, 3]) {
    await emit({ ...update, phase: 'downloading', revision, progress: { percent: revision * 10, total: 100, transferred: revision * 10, bytesPerSecond: 10 } });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(document.querySelector('.om-update-toast')).toBeNull();
    expect(button('Downloading update')).toBeDefined();
  }
  for (const revision of [4, 5]) {
    await emit({ ...update, phase: 'downloaded', revision });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(document.querySelectorAll('.om-update-toast')).toHaveLength(1);
  }
  expect(document.querySelector('.om-update-toast')?.textContent).toContain('Update ready');
  expect(button('View release notes')).toBeDefined();
  expect(invoke.mock.calls).toEqual([['updates.getState', undefined]]);
  await click('Save and restart to update');
  expect(invoke.mock.calls).toEqual([['updates.getState', undefined], ['updates.install', undefined]]);
  expect(onOpen).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(32));
  await emit({ ...update, phase: 'downloaded', revision: 6 });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(document.querySelector('.om-update-toast')).toBeNull();
  await click('Update ready');
  expect(onOpen).toHaveBeenCalledOnce();
});

it('only offers a new check and manual fallback when background download fails', async () => {
  const { invoke } = bridge();
  await act(async () => root.render(<UpdateSettings t={t} />));
  const update = { backgroundDownload: true, availableVersion: '0.3.1', releaseNotes: '### Improvements' };
  await emit({ ...update, phase: 'available', revision: 1 });
  expect(button('Download update')).toBeUndefined();
  await emit({ ...update, phase: 'error', revision: 2, error: 'Invalid update signature' });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Invalid update signature');
  expect([...container.querySelectorAll('button')].map(node => node.textContent)).toEqual(['Check for updates', 'Open releases page']);
  await click('Check for updates');
  expect(invoke.mock.calls).toEqual([['updates.getState', undefined], ['updates.check', undefined]]);
  await emit({ ...update, phase: 'downloaded', revision: 3 });
  expect(button('Save and restart to update')).toBeDefined();
  expect(button('View release notes')).toBeDefined();
});

it('runs check, download and explicit install without blocking the settings close handshake', async () => {
  const installation = deferred<AppUpdateState>();
  const { invoke } = bridge(method => {
    if (method === 'updates.check') return { ...initial, phase: 'available', availableVersion: '0.2.0', revision: 1 };
    if (method === 'updates.download') return { ...initial, phase: 'downloading', availableVersion: '0.2.0', revision: 2 };
    if (method === 'updates.install') return installation.promise;
  });
  await act(async () => root.render(<UpdateSettings t={t} />));
  await click('Check for updates'); await click('Download update');
  await emit({ phase: 'downloading', availableVersion: '0.2.0', revision: 3, progress: { percent: 37.5, total: 1000, transferred: 375, bytesPerSecond: 100 } });
  expect(document.querySelector('progress')?.value).toBe(37.5);
  expect(button('Check for updates')?.disabled).toBe(true);
  await emit({ phase: 'downloaded', availableVersion: '0.2.0', revision: 4 });
  await click('Save and restart to update');
  expect(button('Save and restart to update')?.disabled).toBe(true);
  expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  expect(invoke).toHaveBeenCalledWith('updates.install', undefined);
  await act(async () => installation.resolve({ ...initial, phase: 'downloaded', availableVersion: '0.2.0', revision: 5 }));
  expect(button('Save and restart to update')?.disabled).toBe(false);
});

it('opens formatted notes for the offered version without starting the update', async () => {
  const releaseNotes = '### Score editing\n\n- **Better selection** across tracks.\n\n<p id="remote-note"><a href="https://example.com">Details</a><img src="https://example.com/image.png"></p>';
  const { invoke } = bridge(method => method === 'updates.check'
    ? { ...initial, phase: 'available', availableVersion: '0.2.0', releaseNotes, revision: 1 } : undefined);
  await act(async () => root.render(<Settings profiles={[]} settings={{ projectsDirectory: '/projects', language: 'en', theme: 'light' }} onProfiles={vi.fn()} onSettings={vi.fn()} onClose={vi.fn()} t={t} initialSection="updates" updates={<UpdateSettings t={t} />} />));
  expect(button('View release notes')).toBeUndefined();

  await click('Check for updates');
  await click('View release notes');
  await act(async () => vi.dynamicImportSettled());
  const notes = document.querySelector('.om-release-notes');
  const dialog = notes?.closest('[role="dialog"]');
  expect(dialog?.textContent).toContain('OpenMusic 0.2.0');
  expect(notes?.querySelector('h3')?.textContent).toBe('Score editing');
  expect(notes?.querySelector('li strong')?.textContent).toBe('Better selection');
  expect(notes?.textContent).toContain('Details');
  expect(notes?.querySelector('a, img, #remote-note')).toBeNull();
  expect(invoke.mock.calls.map(([method]) => method)).toEqual(['updates.getState', 'updates.check']);

  const close = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  await act(async () => close?.click());
  expect(document.querySelector('.om-release-notes')).toBeNull();
  await click('View release notes');
  expect(document.querySelector('.om-release-notes')).not.toBeNull();
  await emit({ phase: 'available', availableVersion: '0.3.0', revision: 2 });
  expect(document.querySelector('.om-release-notes')).toBeNull();
  expect(button('View release notes')).toBeUndefined();
  expect(button('Download update')).toBeDefined();
  expect(button('Open releases page')).toBeDefined();
});

it('offers only manual installation for an unsigned Mac and disables checks in development', async () => {
  const { invoke } = bridge(method => method === 'updates.getState' ? { ...initial, mode: 'manual', reason: 'unsigned-mac', phase: 'available', availableVersion: '0.2.0' } : undefined);
  await act(async () => root.render(<UpdateSettings t={t} />));
  expect(document.body.textContent).toContain('install updates manually');
  expect(button('Download update')).toBeUndefined();
  expect(button('Save and restart to update')).toBeUndefined();
  await click('Open releases page');
  expect(invoke).toHaveBeenCalledWith('updates.openRelease', undefined);
  await emit({ mode: 'disabled', phase: 'disabled', reason: 'development', revision: 1 });
  expect(button('Check for updates')).toBeUndefined();
  expect(document.body.textContent).toContain('Development builds');
});

it('keeps update failures local and lets the user retry', async () => {
  let failed = true;
  const { invoke } = bridge(method => {
    if (method === 'updates.check') {
      if (failed) throw new Error('Network unavailable');
      return { ...initial, phase: 'not-available', revision: 1 };
    }
  });
  await act(async () => root.render(<UpdateSettings t={t} />));
  await click('Check for updates');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Network unavailable');
  failed = false; await click('Check for updates');
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.body.textContent).toContain('You are up to date');
  expect(invoke.mock.calls.filter(([method]) => method === 'updates.check')).toHaveLength(2);
});

it('cancels a deferred settings update without installing during a later ordinary close', async () => {
  const { invoke } = bridge(); const close = vi.spyOn(window, 'close').mockImplementation(() => {});
  const settings = createRef<SettingsHandle>();
  await act(async () => root.render(<Settings ref={settings} profiles={[profile]} settings={{ projectsDirectory: '/projects', language: 'en', theme: 'light' }} onProfiles={vi.fn()} onSettings={vi.fn()} onClose={vi.fn()} t={t} />));
  await editProfile();
  await act(async () => { expect(() => settings.current!.beforeClose('update')).toThrow('Choose whether'); });
  await click('Keep editing');
  await act(async () => { expect(() => settings.current!.beforeClose()).toThrow('Choose whether'); });
  await click('Discard changes');
  expect(close).toHaveBeenCalledOnce();
  expect(invoke).not.toHaveBeenCalledWith('updates.install', undefined);
  close.mockRestore();
});

it('saves settings before retrying a deferred update installation', async () => {
  vi.useFakeTimers();
  const settings = createRef<SettingsHandle>();
  const { invoke } = bridge((method, input) => {
    if (method === 'providers.save') return { ...profile, ...(input as object) };
    if (method === 'updates.install') { expect(() => settings.current!.beforeClose('update')).not.toThrow(); return { ...initial, phase: 'installing', revision: 1 }; }
  });
  await act(async () => root.render(<Settings ref={settings} profiles={[profile]} settings={{ projectsDirectory: '/projects', language: 'en', theme: 'light' }} onProfiles={vi.fn()} onSettings={vi.fn()} onClose={vi.fn()} t={t} />));
  await editProfile();
  await act(async () => { expect(() => settings.current!.beforeClose('update')).toThrow('Choose whether'); });
  await click('Save & continue');
  expect(invoke).toHaveBeenCalledWith('providers.save', expect.objectContaining({ name: 'Updated model' }));
  expect(invoke).not.toHaveBeenCalledWith('updates.install', undefined);
  await act(async () => vi.runOnlyPendingTimersAsync());
  expect(invoke).toHaveBeenCalledWith('updates.install', undefined);
});
