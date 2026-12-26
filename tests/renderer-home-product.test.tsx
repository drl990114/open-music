// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Home } from '../apps/desktop/src/renderer/Home';
import { selectHomeProjects } from '../apps/desktop/src/renderer/home-library';
import type { Project, ProviderProfile } from '../apps/desktop/src/shared/contracts';
import { PROVIDER_PRESETS } from '../apps/desktop/src/shared/provider-presets';

let container: HTMLDivElement;
let root: Root;
let scrollDescriptor: PropertyDescriptor | undefined;
const onStart = vi.fn();
const project = (id: string, overrides: Partial<Project> = {}): Project => ({ id, title: `Piece ${id}`, constraints: 'Warm piano', directory: `/projects/${id}`, template: 'piano', createdAt: '2026-10-23T00:00:00Z', updatedAt: '2026-10-23T00:00:00Z', ...overrides });
const projects = [project('1', { title: 'Rain', updatedAt: '2026-10-21T00:00:00Z' }), project('2', { title: 'Evening', template: 'band', constraints: 'Bass and drums' })];
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  scrollDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  onStart.mockReset();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  container.remove();
  if (scrollDescriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
});
async function mount(props: Partial<ComponentProps<typeof Home>> = {}) {
  await act(async () => root.render(<Home projects={projects} profiles={[]} settings={{ projectsDirectory: '/projects', theme: 'light', language: 'en' }} busy={false} t={(_zh, en) => en} onStart={onStart} onOpen={vi.fn()} onImport={vi.fn()} onSettings={vi.fn()} {...props} />));
}
async function click(element: Element | null | undefined) { expect(element).toBeTruthy(); await act(async () => (element as HTMLElement).click()); }
async function input(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(element: Element, key: string, ctrlKey = false) {
  await act(async () => { element.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
const button = (text: string, scope: ParentNode = container) => Array.from(scope.querySelectorAll('button')).find(element => element.textContent === text);
const cards = () => Array.from(container.querySelectorAll('.om-project-card')).map(element => element.getAttribute('data-project-id'));

it('clears search by button or Escape and restores input focus', async () => {
  await mount();
  const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
  await input(search, 'Bass');
  expect(cards()).toEqual(['2']);
  await click(container.querySelector('[aria-label="Clear search"]'));
  expect(search.value).toBe(''); expect(document.activeElement).toBe(search);
  expect(cards()).toEqual(['2', '1']);
  await input(search, 'warm');
  await press(search, 'Escape');
  expect(search.value).toBe(''); expect(document.activeElement).toBe(search);
});

it('combines instrument filters with search and recovers from an empty result', async () => {
  await mount();
  const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
  await click(button('Band', container.querySelector('.om-library-filters')!));
  expect(cards()).toEqual(['2']);
  expect(container.querySelector('.om-library-results')?.textContent).toBe('1 of 2 projects');
  await input(search, 'Rain');
  expect(cards()).toEqual([]);
  await click(button('Clear filters'));
  expect(cards()).toEqual(['2', '1']); expect(search.value).toBe('');
  expect(container.querySelector('.om-library-filters [aria-pressed="true"]')?.textContent).toBe('All');
});

it('returns focus to the instrument group when its active filter is removed', async () => {
  await mount();
  const filters = container.querySelector('.om-library-filters')!;
  const all = button('All', filters);
  await click(button('Band', filters));
  await click(container.querySelector('[aria-label="Remove ensemble filter"]'));
  expect(cards()).toEqual(['2', '1']);
  expect(document.activeElement).toBe(all);
  expect(all?.getAttribute('aria-pressed')).toBe('true');
});

it('sorts the actual library through the Radix keyboard select', async () => {
  await mount({ projects: [project('10'), project('2', { updatedAt: '2026-10-20T00:00:00Z' })] });
  expect(cards()).toEqual(['10', '2']);
  const select = container.querySelector('[role="combobox"][aria-label="Sort projects"]')!;
  await press(select, 'ArrowDown');
  await press(document.activeElement!, 'End');
  await press(document.activeElement!, 'Enter');
  expect(cards()).toEqual(['2', '10']);
  expect(select.textContent).toBe('Name');
});

it('pages large libraries, focuses newly revealed projects and resets paging on search', async () => {
  await mount({ projects: Array.from({ length: 26 }, (_, i) => project(String(i + 1))) });
  expect(cards()).toHaveLength(12);
  await click(button('Show 12 more projects'));
  expect(cards()).toHaveLength(24);
  expect((document.activeElement as HTMLElement).dataset.projectId).toBe('13');
  await click(button('Show 2 more projects'));
  expect(cards()).toHaveLength(26);
  expect((document.activeElement as HTMLElement).dataset.projectId).toBe('25');
  expect(container.querySelector('.om-library-more')).toBeNull();
  await input(container.querySelector<HTMLInputElement>('input[type="search"]')!, 'Piece');
  expect(cards()).toHaveLength(12);
});

it('promotes pins before paging, preserving sort and filter membership within each group', async () => {
  const all = Array.from({ length: 15 }, (_, i) => project(String(i + 1), { template: i === 14 ? 'band' : 'piano' }));
  await mount({ projects: all, pins: new Set(['15', '14', '2']) });
  expect(cards()).toHaveLength(12);
  expect(cards().slice(0, 4)).toEqual(['2', '14', '15', '1']);
  await click(button('Piano', container.querySelector('.om-library-filters')!));
  expect(cards().slice(0, 4)).toEqual(['2', '14', '1', '3']);
  await input(container.querySelector<HTMLInputElement>('input[type="search"]')!, 'Piece 1');
  expect(cards()).toEqual(['14', '1', '10', '11', '12', '13']);
  expect(all[0].id).toBe('1');
});

it('keeps overlong briefs intact and blocks both submit paths until corrected', async () => {
  await mount();
  const textarea = container.querySelector('textarea')!;
  const longText = 'x'.repeat(16001);
  await input(textarea, longText);
  expect(textarea.value).toBe(longText);
  expect(textarea.getAttribute('aria-invalid')).toBe('true');
  expect(button('Start creating')?.disabled).toBe(true);
  await press(textarea, 'Enter', true);
  await act(async () => container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onStart).not.toHaveBeenCalled();
  await input(textarea, 'x'.repeat(16000));
  await press(textarea, 'Enter', true);
  expect(onStart).toHaveBeenCalledExactlyOnceWith('band', 'x'.repeat(16000));
});

it('does not submit the IME compatibility key event when isComposing is false', async () => {
  await mount();
  const textarea = container.querySelector('textarea')!;
  await input(textarea, 'A quiet melody');
  await act(async () => textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, ctrlKey: true, isComposing: false, bubbles: true })));
  for (const options of [{ repeat: true }, { altKey: true }, { shiftKey: true }, { metaKey: true }]) {
    await act(async () => textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, ...options, bubbles: true })));
  }
  expect(onStart).not.toHaveBeenCalled();
  expect(textarea.value).toBe('A quiet melody');
});

it('appends band inspiration without overwriting a brief and undoes its text', async () => {
  await mount();
  const textarea = container.querySelector('textarea')!;
  await input(textarea, 'My own melody  ');
  const inspiration = container.querySelector<HTMLElement>('#home-ideas')!;
  expect(inspiration.hidden).toBe(true);
  await click(button('Ideas and outline'));
  expect(inspiration.hidden).toBe(false);
  await click(container.querySelector('.om-idea-guitar'));
  expect(inspiration.hidden).toBe(true);
  expect(textarea.value).toMatch(/^My own melody {2}\n\nWrite a gentle folk band/);
  expect(container.querySelector('.om-home-ensemble')?.textContent).toContain('Choose instruments and style in the music assistant');
  await click(button('Undo'));
  expect(textarea.value).toBe('My own melody  ');
  expect(container.querySelector('.om-instrument-picker')).toBeNull();
  expect(document.activeElement).toBe(textarea);
});

it('never lets inspiration truncate text or lets stale undo replace subsequent edits', async () => {
  await mount();
  const textarea = container.querySelector('textarea')!;
  await input(textarea, 'x'.repeat(16000));
  await click(container.querySelector('.om-idea-guitar'));
  expect(textarea.value).toBe('x'.repeat(16000));
  expect(container.querySelector('.om-home-idea-notice')?.textContent).toContain('your text has been kept');
  await input(textarea, 'A melody');
  await click(container.querySelector('.om-idea-guitar'));
  await input(textarea, 'Revised after inspiration');
  expect(button('Undo')).toBeUndefined();
  expect(textarea.value).toBe('Revised after inspiration');
});

it('creates a blank band score without consuming a typed brief', async () => {
  await mount();
  expect(container.querySelector('.om-home-ensemble')?.textContent).toContain('Starts with a band');
  const textarea = container.querySelector('textarea')!;
  await input(textarea, 'Keep this for later');
  await click(button('Start with a blank score'));
  expect(onStart).toHaveBeenCalledExactlyOnceWith('band');
  expect(textarea.value).toBe('Keep this for later');
});

it('distinguishes missing credentials while permitting compatible keyless endpoints', async () => {
  const profile: ProviderProfile = { id: 'a', name: 'Studio', provider: 'openai', model: 'model', outputMode: 'schema', hasKey: false, keyStorage: 'none' };
  await mount({ profiles: [profile] });
  expect(container.querySelector('.om-api-status')?.textContent).toContain('1 model profile needs a key');
  expect(container.querySelector('.om-home-offline-note')?.textContent).toContain('without a model');
  await mount({ profiles: [{ ...profile, provider: 'openai-compatible', baseURL: 'http://localhost:11434/v1' }] });
  expect(container.querySelector('.om-api-status')?.textContent).toContain('1 model profile saved');
  expect(container.querySelector('.om-api-status')?.textContent).not.toContain('needs a key');
});

it('counts compatible cloud presets and their aliases as needing keys while accepting keyless local services', async () => {
  const preset = PROVIDER_PRESETS.find(item => item.id === 'deepseek')!;
  const cloud: ProviderProfile = { id: 'cloud', name: 'Cloud model', provider: preset.provider, baseURL: preset.baseURL, model: 'cloud-model', outputMode: preset.outputMode, hasKey: false, keyStorage: 'none' };
  for (const baseURL of [preset.baseURL, 'https://api.deepseek.com/v1/']) {
    await mount({ profiles: [{ ...cloud, baseURL }] });
    expect(container.querySelector('.om-api-status')?.textContent).toContain('1 model profile needs a key');
    expect(container.querySelector('.om-home-offline-note')).not.toBeNull();
  }
  const local = { ...cloud, id: 'local', baseURL: 'http://localhost:11434/v1' };
  await mount({ profiles: [local] });
  expect(container.querySelector('.om-api-status')?.textContent).toContain('1 model profile saved');
  expect(container.querySelector('.om-api-status')?.textContent).not.toContain('needs a key');
  expect(container.querySelector('.om-home-offline-note')).toBeNull();
  await mount({ profiles: [cloud, local] });
  expect(container.querySelector('.om-api-status')?.textContent).toContain('1 model profile needs a key');
});

it('shows an honest initial loading state and disables creation while work is pending', async () => {
  await mount({ settings: undefined, projects: [] });
  expect(container.querySelector('.om-library-empty')).toBeNull();
  expect(container.querySelector('.om-library-loading')?.textContent).toBe('Loading your library…');
  expect(container.querySelector('textarea')?.disabled).toBe(true);
  await mount({ busy: true });
  for (const element of container.querySelectorAll<HTMLButtonElement>('.om-idea-card, .om-composer-tray button, .om-project-card')) expect(element.disabled).toBe(true);
  await click(button('Start with a blank score'));
  expect(onStart).not.toHaveBeenCalled();
});

it('matches normalized search terms and never mutates the supplied project order', () => {
  const source = [project('10', { title: 'ＰＩＡＮＯ 10' }), project('2', { title: 'Piano 2' })];
  expect(selectHomeProjects(source, 'piano warm', 'piano', 'name', 'en').map(item => item.id)).toEqual(['2', '10']);
  expect(source.map(item => item.id)).toEqual(['10', '2']);
});
