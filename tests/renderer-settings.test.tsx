// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Settings } from '../apps/desktop/src/renderer/Settings';
import type { ProviderProfile } from '../apps/desktop/src/shared/contracts';

it('edits an existing provider without submitting read-only key metadata', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal = vi.fn();
  const profile: ProviderProfile = { id: 'existing', name: 'My API', provider: 'openai', model: 'model', outputMode: 'schema', hasKey: true, keyStorage: 'encrypted', roleProfiles: { reviewer: 'review-profile' } };
  const invoke = vi.fn(async (method: string) => method === 'providers.save' ? profile : [profile]);
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke } });
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Settings profiles={[profile, { ...profile, id: 'review-profile', roleProfiles: undefined }]} settings={{ projectsDirectory: '/projects', language: 'en', theme: 'light' }} onProfiles={vi.fn()} onSettings={vi.fn()} onClose={vi.fn()} t={(_zh, en) => en} />));
    const dialog = document.querySelector('[role=dialog]')!;
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Settings');
    expect(dialog.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Settings sections');
    expect(dialog.querySelector('.om-profile-item')?.getAttribute('aria-pressed')).toBe('true');
    const advanced = dialog.querySelector<HTMLDetailsElement>('.om-settings-advanced')!;
    expect(advanced.open).toBe(false);
    await act(async () => advanced.querySelector<HTMLElement>(':scope > summary')!.click());
    const input = dialog.querySelector<HTMLInputElement>('input[placeholder="My composing model"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Updated API');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(invoke).toHaveBeenCalledWith('providers.save', {
      id: 'existing', name: 'Updated API', provider: 'openai', model: 'model', outputMode: 'schema',
      roleProfiles: { reviewer: 'review-profile' }, baseURL: undefined, apiKey: undefined, rememberKey: true,
    });
    const sent = invoke.mock.calls.find(call => call[0] === 'providers.save') as unknown as [string, Record<string, unknown>];
    expect(sent[1]).not.toHaveProperty('hasKey');
    expect(sent[1]).not.toHaveProperty('keyStorage');
  } finally { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); }
});
