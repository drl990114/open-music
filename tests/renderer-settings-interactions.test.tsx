// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Settings } from '../apps/desktop/src/renderer/Settings';
import { validateProfile } from '../apps/desktop/src/renderer/settings-form';
import type { AppSettings, ProviderInput, ProviderProfile } from '../apps/desktop/src/shared/contracts';

const t = (_zh: string, en: string) => en;
const profile: ProviderProfile = { id: 'primary', name: 'Main profile', provider: 'openai', model: 'composer-model', outputMode: 'schema', hasKey: true, keyStorage: 'encrypted' };
const second: ProviderProfile = { ...profile, id: 'second', name: 'Review profile', model: 'review-model' };
const preferences: AppSettings = { projectsDirectory: '/projects', language: 'en', theme: 'light' };
let root: Root;
let container: HTMLDivElement;
let invoke: ReturnType<typeof vi.fn>;
let onClose: ReturnType<typeof vi.fn<() => void>>;
let profileChanges: ReturnType<typeof vi.fn<(profiles: ProviderProfile[]) => void>>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  invoke = vi.fn(async (method: string, payload?: ProviderInput) => {
    if (method === 'providers.save') return { ...profile, ...payload, hasKey: !!payload?.apiKey || profile.hasKey };
    if (method === 'providers.test') return { ok: true, message: 'Connected' };
    if (method === 'settings.chooseDirectory') return { ...preferences, projectsDirectory: '/new-projects' };
    return undefined;
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke } });
  onClose = vi.fn(); profileChanges = vi.fn();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function mount(initial = [profile, second]) {
  function Harness() {
    const [profiles, setProfiles] = useState(initial);
    const [settings, setSettings] = useState(preferences);
    return <Settings profiles={profiles} settings={settings} onProfiles={next => { profileChanges(next); setProfiles(next); }} onSettings={setSettings} onClose={onClose} t={t} />;
  }
  await act(async () => root.render(<Harness />));
}
function button(text: string) {
  const match = [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim() === text || node.getAttribute('aria-label') === text);
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}
async function reveal(node: Element) {
  const ancestors: HTMLDetailsElement[] = [];
  for (let parent = node.parentElement; parent; parent = parent.parentElement) if (parent instanceof HTMLDetailsElement) ancestors.unshift(parent);
  await act(async () => { for (const details of ancestors) if (!details.open) details.querySelector<HTMLElement>(':scope > summary')!.click(); });
}
async function click(text: string) { const node = button(text); await reveal(node); await act(async () => node.click()); }
async function openPreferences() {
  await act(async () => button('General').dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true })));
}
async function input(selector: string, value: string) {
  const node = document.querySelector<HTMLInputElement>(selector)!;
  if (!node) throw new Error(`Missing input: ${selector}`);
  await reveal(node);
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value); node.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function submit() { await act(async () => document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); }
function deferred<T>() { let resolve!: (result: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const nameInput = 'input[placeholder="My composing model"]';

describe('settings interactions', () => {
  it('clears profile search with Escape before closing settings and preserves focus after clearing by button', async () => {
    await mount();
    const selector = 'input[aria-label="Search model profiles"]';
    const search = document.querySelector<HTMLInputElement>(selector)!;
    const escape = () => search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await input(selector, 'missing profile');
    await click('Clear profile search');
    expect(search.value).toBe('');
    expect(document.activeElement).toBe(search);
    await input(selector, 'Review');
    await act(async () => { escape(); });
    expect(search.value).toBe('');
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelectorAll('.om-profile-item')).toHaveLength(2);
    await act(async () => { escape(); });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('serializes duplicate submissions and locks profile switches and dialog close during saving', async () => {
    const saving = deferred<ProviderProfile>();
    invoke.mockImplementation((method: string) => method === 'providers.save' ? saving.promise : Promise.resolve(undefined));
    await mount(); await input(nameInput, 'Renamed');
    await submit(); await submit();
    expect(invoke.mock.calls.filter(call => call[0] === 'providers.save')).toHaveLength(1);
    expect(document.querySelector('.om-settings-layout')?.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelector<HTMLButtonElement>('.om-profile-item')?.disabled).toBe(true);
    expect(button('Close settings').disabled).toBe(true);
    expect(document.body.textContent).toContain('Saving the profile…');
    await act(async () => saving.resolve({ ...profile, name: 'Renamed' }));
    expect(button('Close settings').disabled).toBe(false);
    expect(document.body.textContent).toContain('Profile saved.');
  });

  it('keeps unsaved edits when cancelling profile navigation and supports explicit discard', async () => {
    await mount(); await input(nameInput, 'Unsaved title');
    await act(async () => document.querySelectorAll<HTMLButtonElement>('.om-profile-item')[1]!.click());
    expect(document.body.textContent).toContain('Keep your profile changes?');
    await click('Keep editing');
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Unsaved title');
    await act(async () => document.querySelectorAll<HTMLButtonElement>('.om-profile-item')[1]!.click());
    await click('Discard changes');
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Review profile');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('does not warn after a field is restored to its original empty value', async () => {
    await mount(); await input('input[type="url"]', 'https://example.com/v1');
    expect(document.querySelector('.om-settings-dirty')).not.toBeNull();
    await input('input[type="url"]', '');
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
    await click('Close settings'); expect(onClose).toHaveBeenCalledOnce();
  });

  it('saves dirty edits before closing and keeps the form open when saving fails', async () => {
    await mount(); await input(nameInput, 'Unsaved title'); await openPreferences(); await click('Close settings');
    invoke.mockRejectedValueOnce(new Error('Disk unavailable'));
    await click('Save & continue');
    expect(onClose).not.toHaveBeenCalled();
    expect(button('Models & keys').getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('[data-state="active"][role="tabpanel"] .om-settings-feedback')?.textContent).toBe('Disk unavailable');
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Unsaved title');
    await click('Close settings'); await click('Save & continue');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('returns to the invalid field when saving a model draft from another tab', async () => {
    await mount(); await input('input[type="url"]', 'invalid');
    await openPreferences(); await click('Close settings'); await click('Save & continue');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(onClose).not.toHaveBeenCalled();
    expect(button('Models & keys').getAttribute('aria-selected')).toBe('true');
    const address = document.querySelector('input[type="url"]')!;
    expect(address.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(address);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('asks before removing a named profile and leaves it intact on cancel', async () => {
    await mount(); await click('Remove profile');
    expect(document.body.textContent).toContain('“Main profile” and its saved key will be removed.');
    expect(invoke).not.toHaveBeenCalled();
    await click('Cancel'); expect(document.querySelectorAll('.om-profile-item')).toHaveLength(2);
    await click('Remove profile');
    const dialogs = document.querySelectorAll('[role="dialog"]');
    await act(async () => [...dialogs[dialogs.length - 1]!.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === 'Remove profile')!.click());
    expect(invoke).toHaveBeenCalledWith('providers.remove', { id: 'primary' });
    expect(document.querySelectorAll('.om-profile-item')).toHaveLength(1);
  });

  it('explains dependent profiles and prevents removal until their references change', async () => {
    await mount([profile, { ...second, roleProfiles: { reviewer: profile.id } }]);
    await click('Remove profile');
    const dialogs = document.querySelectorAll('[role="dialog"]');
    const confirm = dialogs[dialogs.length - 1]!;
    expect(confirm.textContent).toContain('Update the role settings in these profiles first: Review profile');
    expect([...confirm.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === 'Remove profile')?.disabled).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('reveals advanced settings and focuses an invalid hidden URL before any IPC', async () => {
    await mount(); await input('input[type="url"]', 'https://api.example.com/v1?api_key=secret');
    const advanced = document.querySelector<HTMLDetailsElement>('.om-settings-advanced')!;
    await act(async () => advanced.querySelector<HTMLElement>(':scope > summary')!.click());
    expect(advanced.open).toBe(false);
    await submit();
    const address = document.querySelector<HTMLInputElement>('input[type="url"]')!;
    expect(advanced.open).toBe(true);
    expect(address.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(address.getAttribute('aria-describedby')!)?.textContent).toContain('without credentials');
    expect(document.activeElement).toBe(address);
    expect(invoke).not.toHaveBeenCalled();
    await input('input[type="url"]', 'https://api.example.com/v1');
    expect(address.getAttribute('aria-invalid')).toBe('false');
    await submit();
    expect(invoke).not.toHaveBeenCalled();
    expect(document.querySelector('#settings-api-key')?.getAttribute('aria-invalid')).toBe('true');
    await input('#settings-api-key', 'replacement-key');
    await submit(); expect(invoke).toHaveBeenCalledWith('providers.save', expect.objectContaining({ baseURL: 'https://api.example.com/v1' }));
  });

  it('reveals only the newly entered API key and masks it after save', async () => {
    await mount(); expect(button('Show API key').disabled).toBe(true);
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
    await input('#settings-api-key', 'new-secret'); await click('Show API key');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.type).toBe('text');
    expect(button('Hide API key').getAttribute('aria-pressed')).toBe('true');
    await submit();
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.type).toBe('password');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
  });

  it('allows saving incomplete credentials while blocking a billable test without a required key', async () => {
    await mount([{ ...profile, hasKey: false, keyStorage: 'none' }]);
    await click('Test connection');
    expect(document.body.textContent).toContain('Enter an API key before testing.');
    expect(invoke).not.toHaveBeenCalled();
    await submit();
    expect(invoke).toHaveBeenCalledWith('providers.save', expect.any(Object));
    expect(invoke.mock.calls.some(call => call[0] === 'providers.test')).toBe(false);
  });

  it('surfaces broken role references instead of silently replacing them', async () => {
    await mount([{ ...profile, roleProfiles: { reviewer: 'removed' } }]);
    expect(document.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(false);
    expect(document.querySelector<HTMLDetailsElement>('.om-role-details')?.open).toBe(false);
    await submit();
    expect(document.body.textContent).toContain('A role refers to a missing profile.');
    expect(document.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(true);
    expect(document.querySelector<HTMLDetailsElement>('.om-role-details')?.open).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('.om-role-details > summary'));
    expect(document.querySelector('[aria-label="Reviewer"]')?.textContent).toContain('Missing profile');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('shows an explicit self-reference as the current profile', async () => {
    await mount([{ ...profile, roleProfiles: { composer: profile.id } }]);
    await reveal(document.querySelector('[aria-label="Composer"]')!);
    expect(document.querySelector('[aria-label="Composer"]')?.textContent).toContain('Use this profile');
    await submit();
    expect(invoke).toHaveBeenCalledWith('providers.save', expect.objectContaining({ roleProfiles: { composer: profile.id } }));
  });

  it('keeps a failed connection test in the unsaved draft until explicitly saved', async () => {
    invoke.mockImplementation(async (method: string, payload?: ProviderInput) => {
      if (method === 'providers.save') return { ...profile, ...payload };
      if (method === 'providers.test') throw new Error('Connection refused');
    });
    await mount(); await input(nameInput, 'New name'); await click('Test connection');
    expect(document.body.textContent).toContain('Connection test failed. Connection refused');
    expect(document.querySelector('.om-settings-dirty')).not.toBeNull();
    expect(profileChanges).not.toHaveBeenCalled();
    expect(invoke.mock.calls.map(call => call[0])).toEqual(['providers.test']);
    await click('Test connection');
    expect(invoke.mock.calls.map(call => call[0])).toEqual(['providers.test', 'providers.test']);
    await submit();
    expect(profileChanges).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ name: 'New name' })]));
    await click('Close settings'); expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps directory feedback near preferences and preserves unsaved profile input', async () => {
    await mount(); await input(nameInput, 'Unsent profile change'); await openPreferences(); await click('Choose directory');
    expect(document.querySelector('.om-general-settings')?.textContent).toContain('New projects will use this directory.');
    expect(document.querySelector('.om-general-settings .om-directory')?.textContent).toBe('/new-projects');
    expect(document.querySelector('form .om-settings-feedback')).toBeNull();
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Unsent profile change');
    expect(document.querySelector('.om-settings-dirty')).not.toBeNull();
  });

  it('searches profile names and models and restores the list after no matches', async () => {
    await mount(); await input('[aria-label="Search model profiles"]', 'REVIEW-MODEL');
    expect(document.querySelectorAll('.om-profile-item')).toHaveLength(1);
    expect(document.querySelector('.om-profile-item')?.textContent).toContain('Review profile');
    await input('[aria-label="Search model profiles"]', 'nothing');
    expect(document.body.textContent).toContain('No matching profiles');
    await click('Clear search');
    expect(document.querySelectorAll('.om-profile-item')).toHaveLength(2);
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Main profile');
  });
});

it('matches provider validation limits and permits keyless compatible endpoints', () => {
  const input: ProviderInput = { id: 'draft', provider: 'openai-compatible', name: 'Local', model: 'local-model', outputMode: 'json' };
  expect(validateProfile(input, [], t).baseURL).toContain('API address');
  expect(validateProfile({ ...input, baseURL: 'http://localhost:1234/v1' }, [], t, 'connection')).toEqual({});
  expect(validateProfile({ ...input, name: ' ', model: 'm'.repeat(201), baseURL: 'file:///tmp/service' }, [], t)).toMatchObject({ name: expect.any(String), model: expect.any(String), baseURL: expect.any(String) });
});
