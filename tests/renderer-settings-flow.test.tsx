// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Settings } from '../apps/desktop/src/renderer/Settings';
import { duplicateProfile, fromProfile, validateProfile } from '../apps/desktop/src/renderer/settings-form';
import { MODEL_SUGGESTIONS } from '../apps/desktop/src/renderer/model-presets';
import type { AppSettings, ProviderInput, ProviderProfile } from '../apps/desktop/src/shared/contracts';

const t = (_zh: string, en: string) => en;
const profile: ProviderProfile = { id: 'primary', name: 'Main profile', provider: 'openai', model: 'main-model', outputMode: 'schema', hasKey: true, keyStorage: 'encrypted' };
const preferences: AppSettings = { projectsDirectory: '/projects/Music pieces', language: 'en', theme: 'light' };
let root: Root;
let host: HTMLDivElement;
let invoke: ReturnType<typeof vi.fn>;
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  invoke = vi.fn(async (method: string, payload?: ProviderInput) => {
    if (method === 'providers.save') return { ...profile, ...payload, hasKey: !!payload?.apiKey || profile.hasKey };
    if (method === 'providers.test') return { ok: true, message: '模型已返回文本。' };
    return undefined;
  });
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke } });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function mount(initial: ProviderProfile[] = [profile], initialSection?: 'updates') {
  function Harness() {
    const [profiles, setProfiles] = useState(initial);
    return <Settings profiles={profiles} settings={preferences} onProfiles={setProfiles} onSettings={vi.fn()} onClose={vi.fn()} t={t}
      initialSection={initialSection} updates={initialSection ? <p>Current version 0.1.0</p> : undefined} />;
  }
  await act(async () => root.render(<Harness />));
}
function button(text: string) {
  const node = [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === text || item.getAttribute('aria-label') === text);
  if (!node) throw new Error(`Missing button: ${text}`);
  return node;
}
async function reveal(node: Element) {
  const ancestors: HTMLDetailsElement[] = [];
  for (let parent = node.parentElement; parent; parent = parent.parentElement) if (parent instanceof HTMLDetailsElement) ancestors.unshift(parent);
  await act(async () => { for (const details of ancestors) if (!details.open) details.querySelector<HTMLElement>(':scope > summary')!.click(); });
}
async function click(text: string) { const node = button(text); await reveal(node); await act(async () => node.click()); }
async function openSection(text: string) {
  await act(async () => button(text).dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true })));
}
async function input(selector: string, value: string) {
  const node = document.querySelector<HTMLInputElement>(selector)!;
  await reveal(node);
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value); node.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function openSelect(label: string) {
  const trigger = document.querySelector<HTMLElement>(`[role="combobox"][aria-label="${label}"]`)!;
  await reveal(trigger);
  await act(async () => { trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function select(label: string, choice: string) {
  await openSelect(label);
  await pickOption(choice);
}
async function pickOption(choice: string) {
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(node => node.textContent?.trim() === choice)!;
  expect(option).toBeDefined();
  await act(async () => { option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function submit() { await act(async () => document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); }
async function openModelList() {
  await act(async () => {
    button('Fetch models').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  });
}
async function pickMenuItem(label: string) {
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(node => node.textContent === label);
  expect(item).toBeDefined();
  await act(async () => item!.click());
}
async function pressFocused(key: string, options?: KeyboardEventInit) {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
  });
}
const nameInput = 'input[placeholder="My composing model"]';

describe('settings creation and recovery flow', () => {
  it('connects a first model without naming it or opening advanced settings', async () => {
    await mount([]);
    expect(document.querySelector('.om-settings-nav')).toBeNull();
    expect(document.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(false);
    expect(document.querySelector<HTMLDetailsElement>('.om-role-details')?.open).toBe(false);
    expect(document.querySelector('.om-settings-setup')).toBeNull();
    expect(document.querySelector<HTMLInputElement>(nameInput)?.required).toBe(false);
    expect(document.querySelector('input[type="url"]')?.closest('.om-settings-advanced')).not.toBeNull();
    expect(document.querySelector('input[placeholder="model-id"]')).toBeNull();
    await select('Model', MODEL_SUGGESTIONS.openai[0]);
    await input('#settings-api-key', 'secret-key');
    expect(invoke).not.toHaveBeenCalled();
    await submit();
    expect(document.querySelector('.om-settings-nav .om-profile-item[aria-pressed="true"]')?.textContent).toContain(MODEL_SUGGESTIONS.openai[0]);
    expect(invoke.mock.calls).toEqual([['providers.save', expect.objectContaining({ name: `OpenAI · ${MODEL_SUGGESTIONS.openai[0]}`, model: MODEL_SUGGESTIONS.openai[0], apiKey: 'secret-key' })]]);
    expect(document.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(false);
  });

  it('offers common models while retaining a manual custom-model path', async () => {
    await mount();
    expect(document.querySelector<HTMLInputElement>('input[placeholder="model-id"]')?.value).toBe('main-model');
    await select('Model', MODEL_SUGGESTIONS.openai[0]);
    expect(document.querySelector('input[placeholder="model-id"]')).toBeNull();
    await select('Model', 'Custom model…');
    await input('input[placeholder="model-id"]', 'my-private-model');
    await submit();
    expect(invoke.mock.calls).toEqual([['providers.save', expect.objectContaining({ model: 'my-private-model' })]]);
  });

  it('focuses the invalid model picker and then an empty custom model input without IPC', async () => {
    await mount([]);
    await submit();
    const picker = document.querySelector('[role="combobox"][aria-label="Model"]')!;
    expect(picker.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(picker);
    expect(invoke).not.toHaveBeenCalled();
    await select('Model', 'Custom model…');
    await submit();
    const customInput = document.querySelector('input[placeholder="model-id"]')!;
    expect(customInput.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(customInput);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('shows compatible API addresses upfront and tests a keyless local service', async () => {
    await mount([]);
    await select('Provider', 'Custom / OpenAI compatible');
    const address = document.querySelector<HTMLInputElement>('input[type="url"]')!;
    expect(address.closest('.om-settings-advanced')).toBeNull();
    expect(address.required).toBe(true);
    expect(document.querySelector('[role="combobox"][aria-label="Model"]')).toBeNull();
    await input('input[type="url"]', 'http://localhost:1234/v1');
    await input('input[placeholder="model-id"]', 'local-model');
    await click('Test connection');
    expect(invoke.mock.calls).toEqual([
      ['providers.test', { kind: 'connection', draft: expect.objectContaining({ name: 'LM Studio (local) · local-model', provider: 'openai-compatible', model: 'local-model', baseURL: 'http://localhost:1234/v1', apiKey: undefined }) }],
    ]);
  });

  it('connects DeepSeek with its preset address, JSON output and automatic brand name', async () => {
    await mount([]);
    await select('Provider', 'DeepSeek');
    const address = document.querySelector<HTMLInputElement>('input[type="url"]')!;
    expect(address.value).toBe('https://api.deepseek.com');
    expect(address.closest('.om-settings-advanced')).not.toBeNull();
    expect(document.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(false);
    expect(document.querySelector('[role="combobox"][aria-label="Structured output"]')?.textContent).toBe('JSON (compatibility)');
    expect(document.querySelector('[role="combobox"][aria-label="Model"]')?.textContent).toContain('Choose a model…');
    expect(button('Fetch models').disabled).toBe(true);
    await select('Model', 'deepseek-flash');
    await input('#settings-api-key', 'deepseek-key');
    await submit();
    expect(invoke.mock.calls).toEqual([['providers.save', expect.objectContaining({
      name: 'DeepSeek · deepseek-flash', provider: 'openai-compatible', baseURL: 'https://api.deepseek.com',
      model: 'deepseek-flash', outputMode: 'json', apiKey: 'deepseek-key',
    })]]);
    expect(document.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(false);
  });

  it('fetches DeepSeek IDs when the model select opens and uses a new ID for testing and saving', async () => {
    await mount([]);
    await select('Provider', 'DeepSeek');
    await input('#settings-api-key', ' draft-key ');
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce({ models: ['deepseek-new', 'deepseek-v4-pro'] });
    await openSelect('Model');
    const target = { provider: 'openai-compatible', id: expect.any(String), baseURL: 'https://api.deepseek.com', apiKey: 'draft-key' };
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.listModels', target);
    expect([...document.querySelectorAll('[role="option"]')].map(node => node.textContent))
      .toEqual(['deepseek-new', 'deepseek-v4-pro', 'Custom model…']);
    await pickOption('deepseek-new');
    expect(document.querySelector('#settings-model')?.textContent).toBe('deepseek-new');
    expect(document.querySelector('#settings-model-id')).toBeNull();
    await click('Test connection');
    const draft = expect.objectContaining({ ...target, model: 'deepseek-new', outputMode: 'json' });
    expect(invoke).toHaveBeenNthCalledWith(2, 'providers.test', { kind: 'connection', draft });
    await submit();
    expect(invoke).toHaveBeenNthCalledWith(3, 'providers.save', draft);
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(document.querySelector('#settings-model')?.textContent).toBe('deepseek-new');
  });

  it('keeps a saved DeepSeek model on failure, ignores late results and retries on reopen', async () => {
    const baseURL = 'https://api.deepseek.com/v1';
    await mount([{ ...profile, provider: 'openai-compatible', baseURL: baseURL + '/', model: 'deepseek-v4-pro' }]);
    expect(invoke).not.toHaveBeenCalled();
    let finish!: (result: { models: string[] }) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ error: 'auth' }).mockResolvedValueOnce({ models: ['deepseek-new'] });
    await openSelect('Model');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.listModels', {
      provider: 'openai-compatible', id: profile.id, baseURL, apiKey: undefined,
    });
    expect(document.body.textContent).toContain('Fetching models…');
    await pressFocused('Escape');
    await openSelect('Model');
    await act(async () => finish({ models: ['stale-id'] }));
    expect(document.body.textContent).toContain('Check the API key');
    expect(document.body.textContent).not.toContain('stale-id');
    expect(document.querySelector('[role="listbox"]')?.textContent).toContain('deepseek-flash');
    await pressFocused('Escape');
    expect(document.querySelector('#settings-model')?.textContent).toBe('deepseek-v4-pro');
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
    await select('Model', 'deepseek-new');
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('keeps keyboard focus in the DeepSeek select when the response replaces all preset IDs', async () => {
    await mount([{ ...profile, provider: 'openai-compatible', baseURL: 'https://api.deepseek.com', model: 'deepseek-v4-pro' }]);
    let finish!: (result: { models: string[] }) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await openSelect('Model');
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('deepseek-v4-pro'));
    await act(async () => finish({ models: ['deepseek-new'] }));
    await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    expect(document.activeElement?.textContent).toBe('deepseek-new');
    await pressFocused('Enter');
    expect(document.querySelector('#settings-model')?.textContent).toBe('deepseek-new');
  });

  it('allows manual DeepSeek IDs without sending malformed keys or contacting a custom host on open', async () => {
    await mount([]);
    await select('Provider', 'DeepSeek');
    await input('#settings-api-key', 'Bearer wrong');
    await openSelect('Model');
    expect(document.body.textContent).toContain('Check the API key');
    await pickOption('Custom model…');
    await input('#settings-model-id', 'private-model');
    await input('input[type="url"]', 'https://api.deepseek.com.example/v1');
    expect(document.querySelector('#settings-model')).toBeNull();
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
    await input('#settings-api-key', 'custom-only');
    expect(invoke).not.toHaveBeenCalled();
    await submit();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.save', expect.objectContaining({
      model: 'private-model', baseURL: 'https://api.deepseek.com.example/v1', apiKey: 'custom-only',
    }));
  });

  it('recognizes a known provider after saving a custom connection without changing its model or sending a test', async () => {
    await mount([]);
    await select('Provider', 'Custom / OpenAI compatible');
    await input('input[type="url"]', 'https://api.deepseek.com');
    await input('#settings-api-key', 'deepseek-key');
    await input('input[placeholder="model-id"]', 'private-deepseek-model');
    expect(document.querySelector('input[type="url"]')?.closest('.om-settings-advanced')).toBeNull();
    await submit();
    expect(invoke.mock.calls).toEqual([['providers.save', expect.objectContaining({
      provider: 'openai-compatible', baseURL: 'https://api.deepseek.com', model: 'private-deepseek-model', apiKey: 'deepseek-key',
    })]]);
    expect(document.querySelector('[role="combobox"][aria-label="Provider"]')?.textContent).toBe('DeepSeek');
    expect(document.querySelector('input[type="url"]')?.closest('.om-settings-advanced')).not.toBeNull();
    expect(document.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(false);
    expect(document.querySelector<HTMLInputElement>('input[placeholder="model-id"]')?.value).toBe('private-deepseek-model');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
  });

  it('uses the Qwen preset schema default while letting the user choose a model before testing', async () => {
    await mount([]);
    await select('Provider', 'Qwen / Alibaba Cloud');
    expect(document.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1');
    expect(document.querySelector('[role="combobox"][aria-label="Structured output"]')?.textContent).toContain('JSON Schema');
    expect(document.querySelector('[role="combobox"][aria-label="Model"]')?.textContent).toContain('Choose a model…');
    await input('#settings-api-key', 'dashscope-key');
    await select('Model', 'qwen3.8-flash');
    await click('Test connection');
    expect(invoke.mock.calls).toEqual([
      ['providers.test', { kind: 'connection', draft: expect.objectContaining({
        provider: 'openai-compatible', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: 'qwen3.8-flash', outputMode: 'schema', apiKey: 'dashscope-key',
      }) }],
    ]);
  });

  it('infers a saved compatible brand from its URL and requires a new key for another compatible brand', async () => {
    const deepseek: ProviderProfile = { ...profile, provider: 'openai-compatible', baseURL: 'https://api.deepseek.com/', model: 'deepseek-flash', outputMode: 'json' };
    await mount([deepseek]);
    expect(document.querySelector('[role="combobox"][aria-label="Provider"]')?.textContent).toBe('DeepSeek');
    expect(document.querySelector('[role="combobox"][aria-label="Model"]')?.textContent).toBe('deepseek-flash');
    expect(document.querySelector('input[type="url"]')?.closest('.om-settings-advanced')).not.toBeNull();
    await click('Test connection');
    expect(invoke.mock.calls).toEqual([['providers.test', { kind: 'connection', draft: expect.objectContaining({ id: profile.id, apiKey: undefined }) }]]);
    invoke.mockClear();

    await select('Provider', 'Kimi / Moonshot');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.placeholder).toBe('API Key');
    expect(document.querySelector('.om-key-preference')?.textContent).not.toContain('Current storage: Encrypted');
    expect(document.querySelector('[role="combobox"][aria-label="Structured output"]')?.textContent).toContain('JSON Schema');
    await select('Model', 'kimi-k3.1-pro');
    await submit();
    expect(invoke).not.toHaveBeenCalled();
    expect(document.querySelector('#settings-api-key')?.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(document.querySelector('#settings-api-key'));

    await input('#settings-api-key', 'moonshot-key');
    await submit();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.save', expect.objectContaining({
      id: profile.id, name: profile.name, provider: 'openai-compatible', baseURL: 'https://api.moonshot.cn/v1',
      model: 'kimi-k3.1-pro', outputMode: 'schema', apiKey: 'moonshot-key',
    }));
  });

  it('restores saved brand values and output overrides when returning from another compatible brand', async () => {
    const deepseek: ProviderProfile = { ...profile, provider: 'openai-compatible', baseURL: 'https://api.deepseek.com/', model: 'deepseek-v4-pro', outputMode: 'schema', roleProfiles: { reviewer: profile.id } };
    await mount([deepseek]);
    await select('Provider', 'Kimi / Moonshot');
    await input('#settings-api-key', 'typed-moonshot-key');
    await select('Model', 'kimi-k3.1-pro');
    await select('Provider', 'DeepSeek');
    expect(document.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe(deepseek.baseURL);
    expect(document.querySelector('[role="combobox"][aria-label="Model"]')?.textContent).toBe(deepseek.model);
    expect(document.querySelector('[role="combobox"][aria-label="Structured output"]')?.textContent).toContain('JSON Schema');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.placeholder).toBe('Configured; leave blank to keep');
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
    await submit();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.save', expect.objectContaining({
      name: deepseek.name, baseURL: deepseek.baseURL, model: deepseek.model, outputMode: 'schema', roleProfiles: deepseek.roleProfiles, apiKey: undefined,
    }));
  });

  it.each([
    ['Ollama (local)', 'http://localhost:11434/v1'],
    ['LM Studio (local)', 'http://localhost:1234/v1'],
  ])('connects %s without an API key and retries the unsaved draft', async (label, baseURL) => {
    invoke.mockImplementation(async (method: string, payload?: ProviderInput) => {
      if (method === 'providers.save') return { ...payload, hasKey: false, keyStorage: 'none' };
      if (method === 'providers.test') return { ok: true, message: 'Local model connected' };
    });
    await mount([]);
    await select('Provider', label);
    const address = document.querySelector<HTMLInputElement>('input[type="url"]')!;
    expect(address.value).toBe(baseURL);
    expect(address.closest('.om-settings-advanced')).not.toBeNull();
    expect(document.querySelector('[role="combobox"][aria-label="Model"]')).toBeNull();
    await input('input[placeholder="model-id"]', 'local-score-model');
    await click('Test connection');
    expect(invoke.mock.calls).toEqual([
      ['providers.test', { kind: 'connection', draft: expect.objectContaining({
        name: `${label} · local-score-model`, provider: 'openai-compatible', baseURL, model: 'local-score-model', outputMode: 'json', apiKey: undefined,
      }) }],
    ]);
    await click('Test connection');
    expect(invoke.mock.calls.map(call => call[0])).toEqual(['providers.test', 'providers.test']);
  });

  it.each([
    ['Ollama (local)', 'http://localhost:11434/v1'],
    ['LM Studio (local)', 'http://localhost:1234/v1'],
    ['Custom / OpenAI compatible', 'http://127.0.0.1:8080/custom/v1'],
  ])('uses the model chosen from %s for testing and saving without an automatic request', async (label, baseURL) => {
    await mount([]);
    await select('Provider', label);
    if (label.startsWith('Custom')) await input('input[type="url"]', baseURL);
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce({ models: ['first', 'music/model:7b'] });
    await openModelList();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.listModels', { provider: 'openai-compatible', id: expect.any(String), baseURL, apiKey: undefined });
    const field = document.querySelector<HTMLInputElement>('#settings-model-id')!;
    expect(field.value).toBe('');
    await pickMenuItem('music/model:7b');
    expect(field.value).toBe('music/model:7b');
    expect(invoke).toHaveBeenCalledOnce();
    await click('Test connection');
    await submit();
    const draft = expect.objectContaining({ model: 'music/model:7b', provider: 'openai-compatible', baseURL, apiKey: undefined });
    expect(invoke).toHaveBeenNthCalledWith(2, 'providers.test', { kind: 'connection', draft });
    expect(invoke).toHaveBeenNthCalledWith(3, 'providers.save', draft);
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
  });

  it('keeps model input editable after empty results, timeouts and failures, and supports retry', async () => {
    await mount([]);
    await select('Provider', 'Ollama (local)');
    await input('#settings-model-id', 'typed:latest');
    invoke.mockResolvedValueOnce({ models: [] }).mockResolvedValueOnce({ error: 'timeout' })
      .mockRejectedValueOnce(new Error('private diagnostic')).mockResolvedValueOnce({ models: ['found'] });
    await openModelList();
    expect(document.body.textContent).toContain('No models found');
    await pickMenuItem('Retry');
    expect(document.body.textContent).toContain('Request timed out');
    await pickMenuItem('Retry');
    expect(document.body.textContent).toContain('Cannot reach the local service');
    expect(document.body.textContent).not.toContain('private diagnostic');
    await pickMenuItem('Retry');
    expect(document.querySelector('[role="menuitem"]')?.textContent).toBe('found');
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe('typed:latest');
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    await input('#settings-model-id', 'manual');
    await submit();
    expect(invoke).toHaveBeenLastCalledWith('providers.save', expect.objectContaining({ model: 'manual' }));
  });

  it('reopens the local menu while a request is pending and selects the fresh result with the keyboard', async () => {
    await mount([]);
    await select('Provider', 'LM Studio (local)');
    let finish!: (value: { models: string[] }) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ models: ['new:latest'] });
    const trigger = button('Fetch models');
    await act(async () => trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true, cancelable: true })));
    expect(document.body.textContent).toContain('Fetching models…');
    await pressFocused('Escape');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    // Radix restores focus asynchronously. Only the focused trigger receives the next key.
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    await pressFocused('ArrowDown');
    await act(async () => finish({ models: ['old:latest'] }));
    if (document.activeElement?.getAttribute('role') === 'menu') await pressFocused('ArrowDown');
    expect(document.activeElement?.textContent).toBe('new:latest');
    await pressFocused('Enter');
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe('new:latest');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('keeps the keyboard in the model menu while retrying a failed request', async () => {
    await mount([{ ...profile, provider: 'openai-compatible', baseURL: 'http://localhost:11434/v1' }]);
    let finish!: (value: { models: string[] }) => void;
    invoke.mockResolvedValueOnce({ error: 'timeout' }).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await openModelList();
    if (document.activeElement?.getAttribute('role') === 'menu') await pressFocused('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Retry');
    await pressFocused('Enter');
    expect(document.body.textContent).toContain('Fetching models…');
    await act(async () => finish({ models: ['after-retry'] }));
    await pressFocused('ArrowDown');
    expect(document.activeElement?.getAttribute('role')).toBe('menuitem');
    await pressFocused('Enter');
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe('after-retry');
  });

  it.each([
    ['OpenAI', 'openai', 'https://api.openai.com/v1', 'ft:custom'],
    ['Anthropic', 'anthropic', 'https://api.anthropic.com/v1', 'claude-other'],
    ['Google Gemini', 'google', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-other'],
  ])('lists %s models on demand, uses a fetched ID for testing and keeps a manual override', async (label, provider, baseURL, model) => {
    await mount([]);
    if (provider !== 'openai') await select('Provider', label);
    expect(button('Fetch models').disabled).toBe(true);
    expect(document.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe('');
    await input('#settings-api-key', ' test-secret ');
    expect(button('Fetch models').disabled).toBe(false);
    expect(button('Fetch models').title).toContain(new URL(baseURL).hostname);
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce({ models: [model] });
    await openModelList();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.listModels', {
      provider, id: expect.any(String), baseURL, apiKey: 'test-secret',
    });
    expect(document.querySelector('#settings-model-id')).toBeNull();
    await pickMenuItem(model);
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe(model);
    await click('Test connection');
    expect(invoke).toHaveBeenLastCalledWith('providers.test', { kind: 'connection', draft: expect.objectContaining({ provider, model, baseURL: undefined }) });
    await input('#settings-model-id', 'manual-override');
    await submit();
    expect(invoke).toHaveBeenLastCalledWith('providers.save', expect.objectContaining({ provider, model: 'manual-override', baseURL: undefined }));
  });

  it('keeps the native manual path and current selection when listing with a saved key fails', async () => {
    await mount([{ ...profile, provider: 'anthropic', model: MODEL_SUGGESTIONS.anthropic[0] }]);
    expect(button('Fetch models').disabled).toBe(false);
    invoke.mockResolvedValueOnce({ error: 'auth' });
    await openModelList();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.listModels', {
      id: profile.id, provider: 'anthropic', baseURL: 'https://api.anthropic.com/v1', apiKey: undefined,
    });
    expect(document.body.textContent).toContain('Check the API key');
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
    await pressFocused('Escape');
    await vi.waitFor(() => expect(document.activeElement).toBe(button('Fetch models')));
    await select('Model', 'Custom model…');
    await input('#settings-model-id', 'manual-claude');
    await submit();
    expect(invoke).toHaveBeenLastCalledWith('providers.save', expect.objectContaining({ model: 'manual-claude', apiKey: undefined }));
  });

  it('uses the native proxy prefix and clears the old key when the address changes', async () => {
    await mount([{ ...profile, provider: 'google' }]);
    expect(button('Fetch models').disabled).toBe(false);
    await input('input[type="url"]', 'https://gateway.example/team/v1beta/');
    expect(button('Fetch models').disabled).toBe(true);
    await input('#settings-api-key', 'proxy-only');
    invoke.mockResolvedValueOnce({ models: ['proxy-model'] });
    await openModelList();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.listModels', {
      id: profile.id, provider: 'google', baseURL: 'https://gateway.example/team/v1beta', apiKey: 'proxy-only',
    });
    await pickMenuItem('proxy-model');
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe('proxy-model');
    await input('input[type="url"]', 'http://gateway.example/team/v1beta/');
    expect(document.querySelector('.om-provider-model-trigger')).toBeNull();
    expect(document.body.textContent).toContain('Fetching models requires HTTPS.');
  });

  it('uses a native profile’s loopback override and does not send a malformed draft key', async () => {
    await mount([{ ...profile, baseURL: 'http://localhost:1234/v1' }]);
    expect(button('Fetch models').title).toContain('localhost:1234');
    await select('Provider', 'Ollama (local)');
    await input('#settings-api-key', 'Bearer example-key');
    await openModelList();
    expect(document.body.textContent).toContain('Omit the Bearer prefix');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('ignores stale lists when changing a custom address or profile, even if the old request finishes last', async () => {
    const local: ProviderProfile = { ...profile, provider: 'openai-compatible', baseURL: 'http://127.0.0.1:9000/v1' };
    await mount([local, { ...local, id: 'second', name: 'Other', model: 'second-model' }]);
    let finish!: (value: { models: string[] }) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await openModelList();
    expect(document.body.textContent).toContain('Fetching models…');
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
    await act(async () => document.querySelectorAll<HTMLButtonElement>('.om-profile-item')[1].click());
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await input('#settings-api-key', ' draft-key ');
    invoke.mockResolvedValueOnce({ models: ['new-model'] });
    await openModelList();
    expect(invoke).toHaveBeenLastCalledWith('providers.listModels', { provider: 'openai-compatible', id: 'second', baseURL: local.baseURL, apiKey: 'draft-key' });
    await act(async () => finish({ models: ['stale-model'] }));
    expect(document.querySelector('[role="menuitem"]')?.textContent).toBe('new-model');
    await input('input[type="url"]', 'http://[::1]:8000/v1');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    invoke.mockResolvedValueOnce({ models: ['changed'] });
    await openModelList();
    expect(invoke).toHaveBeenLastCalledWith('providers.listModels', { provider: 'openai-compatible', id: 'second', baseURL: 'http://[::1]:8000/v1', apiKey: undefined });
    expect(document.querySelector('[role="menuitem"]')?.textContent).toBe('changed');
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe('second-model');
    await input('input[type="url"]', 'https://localhost.example.org/v1');
    expect(button('Fetch models').title).toContain('localhost.example.org');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await input('input[type="url"]', 'http://localhost.example.org/v1');
    expect(document.querySelector('.om-provider-model-trigger')).toBeNull();
    expect(document.body.textContent).toContain('Fetching models requires HTTPS.');
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('fetches a custom HTTPS catalog on demand and lets the user edit the selected ID before saving', async () => {
    await mount([]);
    await select('Provider', 'Custom / OpenAI compatible');
    const baseURL = 'https://gateway.example/Team/v1';
    await input('input[type="url"]', baseURL + '/');
    await input('#settings-api-key', ' temporary-secret ');
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce({ models: ['default', 'Org/Model:free'] });
    await openModelList();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.listModels', { provider: 'openai-compatible', id: expect.any(String), baseURL, apiKey: 'temporary-secret' });
    const field = document.querySelector<HTMLInputElement>('#settings-model-id')!;
    expect(field.value).toBe('');
    await pickMenuItem('Org/Model:free');
    expect(field.value).toBe('Org/Model:free');
    await click('Test connection');
    expect(invoke).toHaveBeenLastCalledWith('providers.test', { kind: 'connection', draft: expect.objectContaining({ model: 'Org/Model:free' }) });
    await input('#settings-model-id', 'private:custom');
    await submit();
    expect(invoke).toHaveBeenLastCalledWith('providers.save', expect.objectContaining({ model: 'private:custom', baseURL: baseURL + '/' }));
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('retains fetched and manual options when a custom URL is recognized as a cloud preset', async () => {
    await mount([]);
    await select('Provider', 'Custom / OpenAI compatible');
    await input('input[type="url"]', 'https://api.deepseek.com');
    await input('#settings-api-key', 'saved-key');
    await input('#settings-model-id', 'original');
    await submit();
    expect(document.querySelector('[aria-label="Provider"]')?.textContent).toBe('DeepSeek');
    invoke.mockResolvedValueOnce({ models: ['unlisted'] });
    await openModelList();
    expect(invoke).toHaveBeenLastCalledWith('providers.listModels', expect.objectContaining({ apiKey: undefined }));
    await pickMenuItem('unlisted');
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe('unlisted');
    invoke.mockResolvedValueOnce({ models: ['deepseek-flash'] });
    await vi.waitFor(() => expect(document.activeElement).toBe(button('Fetch models')));
    await pressFocused('ArrowDown');
    await pickMenuItem('deepseek-flash');
    expect(document.querySelector('[aria-label="Model"]')?.textContent).toBe('deepseek-flash');
    await vi.waitFor(() => expect(document.activeElement).toBe(button('Fetch models')));
    await select('Model', 'Custom model…');
    await input('#settings-model-id', 'another-private-id');
    await submit();
    expect(invoke).toHaveBeenLastCalledWith('providers.save', expect.objectContaining({ model: 'another-private-id' }));
  });

  it('searches all cloud IDs locally, including beyond the first page, without changing the draft on a miss', async () => {
    await mount([{ ...profile, provider: 'openai-compatible', baseURL: 'https://gateway.example/v1' }]);
    const models = Array.from({ length: 710 }, (_, index) => 'Music/' + index);
    invoke.mockResolvedValueOnce({ models });
    await openModelList();
    const search = 'input[aria-label="Search model IDs"]';
    expect(document.activeElement).toBe(document.querySelector(search));
    expect(document.querySelectorAll('[role="menuitem"]').length).toBeLessThan(models.length);
    await pickMenuItem('Show more models');
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('Music/99');
    expect(document.activeElement?.textContent).toBe('Music/50');
    await act(async () => document.querySelector<HTMLInputElement>(search)!.focus());
    await input(search, 'missing');
    await pressFocused('Enter');
    expect(document.body.textContent).toContain('No matching models.');
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe(profile.model);
    await input(search, 'music/709');
    await pressFocused('Enter', { isComposing: true });
    expect(document.activeElement).toBe(document.querySelector(search));
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe(profile.model);
    await pressFocused('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Music/709');
    await pressFocused('ArrowUp');
    expect(document.activeElement).toBe(document.querySelector(search));
    await pressFocused('Enter');
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe('Music/709');
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('invalidates pending cloud results on a key change and allows manual IDs without a listing API', async () => {
    await mount([{ ...profile, provider: 'openai-compatible', baseURL: 'https://gateway.example/v1' }]);
    let finish!: (value: { models: string[] }) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ error: 'auth' }).mockResolvedValueOnce({ error: 'unsupported' });
    await openModelList();
    await input('#settings-api-key', 'new-key');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(button('Fetch models')));
    await pressFocused('ArrowDown');
    expect(invoke).toHaveBeenLastCalledWith('providers.listModels', expect.objectContaining({ apiKey: 'new-key' }));
    await act(async () => finish({ models: ['private-old'] }));
    expect(document.body.textContent).not.toContain('private-old');
    expect(document.body.textContent).toContain('Check the API key');
    await pickMenuItem('Retry');
    expect(document.body.textContent).toContain('Could not read the model list.');
    expect(document.querySelector<HTMLInputElement>('#settings-model-id')?.value).toBe(profile.model);
    await pressFocused('Escape');
    await input('#settings-model-id', 'manual-id');
    await submit();
    expect(invoke).toHaveBeenLastCalledWith('providers.save', expect.objectContaining({ apiKey: 'new-key', model: 'manual-id' }));
  });

  it('keeps an unknown compatible gateway as a custom connection with its existing values', async () => {
    const custom: ProviderProfile = { ...profile, provider: 'openai-compatible', baseURL: 'https://private-gateway.example/v1', outputMode: 'json', roleProfiles: { planner: profile.id } };
    await mount([custom]);
    expect(document.querySelector('[role="combobox"][aria-label="Provider"]')?.textContent).toBe('Custom / OpenAI compatible');
    expect(document.querySelector('input[type="url"]')?.closest('.om-settings-advanced')).toBeNull();
    expect(document.querySelector<HTMLInputElement>('input[placeholder="model-id"]')?.value).toBe(custom.model);
    await submit();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.save', expect.objectContaining({
      id: custom.id, name: custom.name, provider: custom.provider, baseURL: custom.baseURL, model: custom.model, outputMode: custom.outputMode, roleProfiles: custom.roleProfiles, apiKey: undefined,
    }));
  });

  it('clears the previous model, address and entered key when changing provider', async () => {
    await mount([{ ...profile, baseURL: 'https://old.example/v1' }]);
    await input('#settings-api-key', 'old-provider-key');
    await select('Provider', 'Anthropic');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.placeholder).toBe('API Key');
    expect(document.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe('');
    expect(document.querySelector('input[placeholder="model-id"]')).toBeNull();
    expect(document.querySelector('[role="combobox"][aria-label="Model"]')?.textContent).toContain('Choose a model…');
    await select('Model', MODEL_SUGGESTIONS.anthropic[0]);
    await submit();
    expect(invoke).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('The provider changed. Enter its key again');
    await input('#settings-api-key', 'anthropic-key');
    await submit();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.save', expect.objectContaining({ provider: 'anthropic', model: MODEL_SUGGESTIONS.anthropic[0], baseURL: undefined, apiKey: 'anthropic-key' }));
  });

  it('restores a saved gateway and model when switching back without retaining a typed key', async () => {
    await mount([{ ...profile, baseURL: 'https://gateway.example/v1' }]);
    await input('#settings-api-key', 'typed-openai-key');
    await select('Provider', 'Anthropic');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.placeholder).toBe('API Key');
    await input('#settings-api-key', 'typed-anthropic-key');
    await select('Provider', 'OpenAI');
    expect(document.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe('https://gateway.example/v1');
    expect(document.querySelector<HTMLInputElement>('input[placeholder="model-id"]')?.value).toBe(profile.model);
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.placeholder).toBe('Configured; leave blank to keep');
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('requires a new key when changing provider or stored-key persistence', () => {
    const original = fromProfile(profile);
    expect(validateProfile({ ...original, provider: 'anthropic' }, [profile], t).apiKey).toContain('provider changed');
    expect(validateProfile({ ...original, rememberKey: false }, [profile], t).apiKey).toContain('change its storage');
    expect(validateProfile({ ...original, rememberKey: false, apiKey: 'replacement-key' }, [profile], t)).toEqual({});
    expect(validateProfile(original, [profile], t)).toEqual({});
  });

  it('blocks a no-op storage change before IPC and lets the user supply the key', async () => {
    await mount();
    await click('Remember key on this device');
    await submit();
    expect(document.body.textContent).toContain('Enter the key again to change its storage.');
    expect(invoke).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.querySelector('#settings-api-key'));
    await input('#settings-api-key', 'replacement-key');
    await submit();
    expect(invoke).toHaveBeenCalledWith('providers.save', expect.objectContaining({ rememberKey: false, apiKey: 'replacement-key' }));
  });

  it('normalizes pasted outer whitespace and rejects an authorization header', async () => {
    await mount();
    await input('#settings-api-key', 'Bearer pasted-key');
    await submit();
    expect(document.body.textContent).toContain('without a Bearer prefix');
    expect(invoke).not.toHaveBeenCalled();
    await input('#settings-api-key', '  pasted-key  ');
    await submit();
    expect(invoke).toHaveBeenCalledWith('providers.save', expect.objectContaining({ apiKey: 'pasted-key' }));
  });

  it('restores saved form state only after reset confirmation', async () => {
    await mount(); await input(nameInput, 'Unsaved edit'); await input('#settings-api-key', 'new-key');
    await click('Reset changes'); await click('Keep editing');
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Unsaved edit');
    await click('Reset changes'); await click('Reset form');
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Main profile');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('duplicates configuration without reusing the source identity or stored credentials', async () => {
    await mount(); await click('Duplicate profile');
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Main profile copy 1');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
    expect(document.querySelector('[aria-label="Remember key on this device"]')?.getAttribute('data-state')).toBe('unchecked');
    expect(document.body.textContent).toContain('source profile is unchanged');
    expect(document.querySelector('.om-settings-dirty')).not.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    await submit();
    const saved = invoke.mock.calls.find(call => call[0] === 'providers.save')?.[1] as ProviderInput;
    expect(saved.id).not.toBe(profile.id);
    expect(saved.apiKey).toBeUndefined();
  });

  it('avoids duplicate names and converts inherited self roles to the new profile', () => {
    const copy = duplicateProfile({ ...profile, roleProfiles: { planner: profile.id, reviewer: 'other' } }, [profile, { ...profile, id: 'taken', name: 'Main profile copy 1' }], t);
    expect(copy.name).toBe('Main profile copy 2');
    expect(copy.roleProfiles).toEqual({ reviewer: 'other' });
    expect(copy.apiKey).toBe('');
  });

  it('duplicates the newly saved values after saving pending edits', async () => {
    await mount();
    await input('input[placeholder="model-id"]', 'new-model');
    await click('Duplicate profile');
    await click('Save & continue');
    expect(invoke).toHaveBeenCalledWith('providers.save', expect.objectContaining({ id: profile.id, model: 'new-model' }));
    expect(document.querySelector<HTMLInputElement>('input[placeholder="model-id"]')?.value).toBe('new-model');
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Main profile copy 1');
    expect(invoke.mock.calls.filter(call => call[0] === 'providers.save')).toHaveLength(1);
  });

  it('tests the saved configuration or unsaved edits independently of saving', async () => {
    await mount(); await click('Test connection');
    expect(invoke.mock.calls).toEqual([['providers.test', { kind: 'connection', draft: expect.objectContaining({ id: profile.id, apiKey: undefined }) }]]);
    expect(document.body.textContent).toContain('Connection test succeeded. The model returned text.');
    await input(nameInput, 'Unsaved');
    expect(button('Test connection').disabled).toBe(false);
    expect(document.querySelector('.om-test-note')?.textContent).toContain('Tests use your current draft.');
    await click('Test connection');
    expect(invoke.mock.calls.map(call => call[0])).toEqual(['providers.test', 'providers.test']);
    expect(invoke).toHaveBeenCalledWith('providers.test', { kind: 'connection', draft: expect.objectContaining({ name: 'Unsaved' }) });
    expect(document.querySelector('.om-settings-dirty')).not.toBeNull();
    await submit();
    expect(invoke).toHaveBeenCalledWith('providers.save', expect.objectContaining({ name: 'Unsaved' }));
    expect(document.querySelector('.om-settings-dirty')).toBeNull();
  });

  it('clears a draft key when the API address changes to a different target', async () => {
    await mount();
    await input('#settings-api-key', 'old-address-draft-key');
    await input('input[type="url"]', 'https://different.example.com/v1');
    expect(document.querySelector<HTMLInputElement>('#settings-api-key')?.value).toBe('');
    await click('Test connection');
    expect(invoke).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Enter an API key before testing.');
    await input('#settings-api-key', 'current-address-draft-key');
    await input('input[type="url"]', 'https://different.example.com/v1/');
    await click('Test connection');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.test', { kind: 'connection', draft: expect.objectContaining({ apiKey: 'current-address-draft-key' }) });
  });

  it('shows effective role models and preflights only the composer for score output', async () => {
    const reviewer = { ...profile, id: 'review', name: 'Reviewer', model: 'review-model', hasKey: false, keyStorage: 'none' as const };
    await mount([{ ...profile, roleProfiles: { reviewer: reviewer.id, composer: reviewer.id } }, reviewer]);
    await reveal(document.querySelector('.om-role-summary')!);
    expect(document.querySelector('.om-role-summary')?.textContent).toContain('Reviewer · review-model');
    expect(document.querySelector('.om-role-summary')?.textContent).toContain('Key needed');
    await click('Test connection');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.test', { kind: 'connection', draft: expect.any(Object) });
    invoke.mockClear();
    await click('Check score output');
    expect(document.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(true);
    expect(document.querySelector<HTMLDetailsElement>('.om-role-details')?.open).toBe(true);
    expect(document.body.textContent).toContain('The composer profile needs an API key.');
    expect(invoke).not.toHaveBeenCalled();
    await select('Composer', 'Use this profile');
    invoke.mockResolvedValueOnce({ ok: true, message: '作曲模型返回了有效的单小节修改。' });
    await click('Check score output');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('providers.test', { kind: 'score', draft: expect.objectContaining({ roleProfiles: { reviewer: reviewer.id, composer: undefined } }) });
    expect(document.body.textContent).toContain('Score output passed. The composer returned a valid edit to the sample measure.');
  });

  it('supports save shortcut without triggering during IME composition', async () => {
    await mount(); const form = document.querySelector('form')!;
    await act(async () => form.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true, isComposing: true })));
    expect(invoke).not.toHaveBeenCalled();
    await act(async () => form.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })));
    expect(invoke).toHaveBeenCalledWith('providers.save', expect.objectContaining({ id: profile.id }));
  });

  it('copies the complete directory without changing preferences or dirty profile input', async () => {
    await mount(); await input(nameInput, 'Unsaved title'); await openSection('General'); await click('Copy directory path');
    expect(writeText).toHaveBeenCalledWith('/projects/Music pieces');
    expect(document.querySelector('.om-general-settings')?.textContent).toContain('Projects directory copied.');
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Unsaved title');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('reports clipboard failure in workspace preferences and allows retry', async () => {
    writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    await mount(); await openSection('General'); await click('Copy directory path');
    expect(document.querySelector('.om-general-settings [role="alert"]')?.textContent).toBe('Clipboard unavailable');
    expect(document.querySelector('form .om-settings-feedback')).toBeNull();
    await click('Copy directory path');
    expect(document.querySelector('.om-general-settings')?.textContent).toContain('Projects directory copied.');
  });

  it('makes request destination clear and distinguishes local and remote HTTP', async () => {
    await mount(); await input('input[type="url"]', 'http://localhost:1234/v1');
    expect(document.querySelector('.om-settings-destination')?.textContent).toContain('localhost:1234');
    expect(document.querySelector('.om-settings-destination .om-field-error')).toBeNull();
    await input('input[type="url"]', 'http://remote.example/v1');
    expect(document.querySelector('.om-settings-destination .om-field-error')?.textContent).toContain('unencrypted HTTP');
    await input('input[type="url"]', 'https://user:secret@api.example/v1?key=private');
    expect(document.querySelector('.om-settings-destination')?.textContent).toContain('api.example');
    expect(document.querySelector('.om-settings-destination')?.textContent).not.toContain('secret');
    expect(document.querySelector('.om-settings-destination')?.textContent).not.toContain('private');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('switches Radix tab panels with the arrow keys and preserves advanced fields and drafts', async () => {
    await mount(); await input(nameInput, 'Unsaved title');
    const models = button('Models & keys');
    const preferences = button('General');
    const modelPanel = document.getElementById(models.getAttribute('aria-controls')!)!;
    await act(async () => {
      models.focus();
      models.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(document.activeElement).toBe(preferences);
    expect(preferences.getAttribute('aria-selected')).toBe('true');
    expect(modelPanel.hidden).toBe(true);
    await act(async () => {
      preferences.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(document.activeElement).toBe(models);
    expect(models.getAttribute('aria-selected')).toBe('true');
    expect(modelPanel.hidden).toBe(false);
    expect(modelPanel.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(true);
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('Unsaved title');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('opens the requested updates tab with the model form hidden', async () => {
    await mount([profile], 'updates');
    const updates = button('App updates');
    const models = button('Models & keys');
    expect(updates.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById(updates.getAttribute('aria-controls')!)?.textContent).toContain('Current version 0.1.0');
    expect(document.getElementById(models.getAttribute('aria-controls')!)?.hidden).toBe(true);
  });
});
