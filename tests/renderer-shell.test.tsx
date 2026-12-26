// @vitest-environment jsdom
import { act, forwardRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppEvent, Project, ProjectDetail } from '../apps/desktop/src/shared/contracts';
import { App } from '../apps/desktop/src/renderer/App';

vi.mock('../apps/desktop/src/renderer/Workspace', () => ({ Workspace: forwardRef(function FakeWorkspace({ onChatOpenChange }: { onChatOpenChange(open: boolean): void }, ref) {
  useImperativeHandle(ref, () => ({ flush: async () => {} }));
  return <div data-testid="workspace">Score editor
    <button id="show-chat" onClick={() => onChatOpenChange(true)}>Show</button>
    <button id="hide-chat" onClick={() => onChatOpenChange(false)}>Hide</button>
  </div>;
}) }));
let root: Root;
let container: HTMLDivElement;
let listeners: Set<(event: AppEvent) => void>;
const preferences = { projectsDirectory: '/isolated-projects', theme: 'light', language: 'en' };
const project = (id: string, title: string): Project => ({ id, title, template: 'piano', constraints: '', directory: `/isolated-projects/${id}`, createdAt: '2026-10-29', updatedAt: '2026-10-29' });
const detail = (value: Project): ProjectDetail => ({ project: value, revisions: [], messages: [], runs: [], artifacts: [] });
function bridge(override?: (method: string, input: unknown) => unknown) {
  const invoke = vi.fn(async (method: string, input: unknown) => {
    const result = override?.(method, input);
    if (result !== undefined) return result;
    if (method === 'projects.list' || method === 'providers.list') return [];
    if (method === 'settings.get') return preferences;
    if (method === 'window.getState') return { platform: 'darwin', focused: true, fullScreen: false, maximized: false };
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, onBeforeClose: () => () => {}, subscribe: (fn: (event: AppEvent) => void) => { listeners.add(fn); return () => listeners.delete(fn); } } });
  return invoke;
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
async function click(selector: string) { await act(async () => document.querySelector<HTMLButtonElement>(selector)!.click()); }
async function input(selector: string, value: string) {
  const node = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  await act(async () => { Object.getOwnPropertyDescriptor(node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(node, value); node.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function key(key: string, options: KeyboardEventInit = {}) { await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }))); }
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); listeners = new Set();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('shows startup progress, preserves the failure, and reconnects without a reload', async () => {
  const waiting = deferred<unknown>();
  const invoke = bridge(method => method === 'settings.get' ? waiting.promise : undefined);
  await act(async () => root.render(<App />));
  expect(document.querySelector('.om-startup-state[aria-busy="true"]')).not.toBeNull();
  expect(document.querySelector('.om-home')).toBeNull();
  // Resolve the preferences only after the initial library request rejects.
  await act(async () => waiting.resolve(preferences));
  expect(document.querySelector('.om-home')).not.toBeNull();
  expect(invoke).toHaveBeenCalledWith('settings.get', undefined);
  await act(async () => root.unmount()); root = createRoot(container);
  let fail = true;
  bridge(method => { if (method === 'settings.get' && fail) throw new Error('Temporary backend failure'); });
  await act(async () => root.render(<App />));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Temporary backend failure');
  fail = false;
  await click('.om-startup-state button');
  expect(document.querySelector('.om-home')).not.toBeNull();
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it('keeps the newest project event response when library refreshes resolve out of order', async () => {
  vi.useFakeTimers();
  const older = deferred<Project[]>(); const newer = deferred<Project[]>(); let reads = 0;
  bridge(method => method === 'projects.list' ? ++reads === 1 ? [] : reads === 2 ? older.promise : newer.promise : undefined);
  await act(async () => root.render(<App />));
  for (let seq = 1; seq <= 2; seq++) await act(async () => { listeners.forEach(fn => fn({ type: 'project', seq, payload: {} })); await vi.advanceTimersByTimeAsync(130); });
  await act(async () => newer.resolve([project('p', 'Newest title')]));
  await act(async () => older.resolve([project('p', 'Stale title')]));
  expect(document.querySelector('.om-project-nav')?.textContent).toContain('Newest title');
  expect(document.querySelector('.om-project-nav')?.textContent).not.toContain('Stale title');
});

it('persists collapsed navigation and tolerates unavailable preference storage', async () => {
  bridge(); await act(async () => root.render(<App />));
  await click('[aria-label="Collapse sidebar"]');
  expect(localStorage.getItem('openmusic.sidebar-collapsed')).toBe('true');
  await act(async () => root.unmount()); root = createRoot(container); await act(async () => root.render(<App />));
  expect(document.querySelector('.om-sidebar-collapsed')).not.toBeNull();
  const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Blocked'); });
  try { await click('[aria-label="Expand sidebar"]'); expect(document.querySelector('.om-sidebar-collapsed')).toBeNull(); } finally { blocked.mockRestore(); }
});

it('temporarily folds the library for narrow three-pane editing and respects manual expansion', async () => {
  const width = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', (query: string) => query === '(max-width: 996px)' ? width : { ...width, matches: false });
  const song = project('a', 'Nocturne');
  bridge(method => method === 'projects.list' ? [song] : method === 'projects.open' ? detail(song) : undefined);
  await act(async () => root.render(<App />));
  const expanded = () => document.querySelector('.om-sidebar-toggle')?.getAttribute('aria-expanded');
  await click('.om-nav-project');
  expect(expanded()).toBe('true');
  await click('#show-chat');
  expect(expanded()).toBe('false');
  expect(localStorage.getItem('openmusic.sidebar-collapsed')).toBe('false');
  await click('#hide-chat');
  expect(expanded()).toBe('true');
  await click('#show-chat');
  await click('[aria-label="Expand sidebar"]');
  expect(expanded()).toBe('true');
  await click('[aria-label="Collapse sidebar"]');
  expect(localStorage.getItem('openmusic.sidebar-collapsed')).toBe('false');
  width.matches = false;
  await act(async () => width.addEventListener.mock.calls[0]![1]());
  expect(expanded()).toBe('true');
});

it('allows a temporarily compact window to reveal search without changing the saved layout', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  bridge(method => method === 'projects.list' ? [project('a', 'Nocturne')] : undefined);
  await act(async () => root.render(<App />));
  expect(container.querySelector('.om-sidebar-toggle')?.getAttribute('aria-expanded')).toBe('false');
  await key('f', { metaKey: true, shiftKey: true });
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  expect(document.activeElement).toBe(container.querySelector('.om-nav-search input'));
  expect(container.querySelector('.om-sidebar-toggle')?.getAttribute('aria-expanded')).toBe('true');
  await click('.om-sidebar-toggle');
  expect(localStorage.getItem('openmusic.sidebar-collapsed')).toBe('false');
});

it('filters the sidebar independently, clears with Escape, and focuses an already active project without reopening', async () => {
  const a = project('a', 'Nocturne'); const b = project('b', 'Morning');
  const invoke = bridge((method, value) => method === 'projects.list' ? [a, b] : method === 'projects.open' ? detail((value as { projectId: string }).projectId === 'a' ? a : b) : undefined);
  await act(async () => root.render(<App />));
  await input('.om-nav-search input', 'nocturne');
  expect(document.querySelectorAll('.om-nav-project')).toHaveLength(1);
  await click('.om-nav-project');
  expect(document.activeElement?.id).toBe('main-content');
  await click('.om-nav-project');
  expect(invoke.mock.calls.filter(call => call[0] === 'projects.open')).toHaveLength(1);
  const search = document.querySelector<HTMLInputElement>('.om-nav-search input')!;
  await act(async () => search.focus()); await key('Escape');
  expect(search.value).toBe(''); expect(document.activeElement).toBe(search);
  expect(document.querySelectorAll('.om-nav-project')).toHaveLength(2);
});

it('navigates from search to the first match without intercepting IME selection or opening a project', async () => {
  const invoke = bridge(method => method === 'projects.list'
    ? [project('a', 'Nocturne'), project('b', 'Rain'), project('c', 'Rainfall')] : undefined);
  await act(async () => root.render(<App />));
  const search = container.querySelector<HTMLInputElement>('.om-nav-search input')!;
  search.focus();
  await input('.om-nav-search input', 'rain');
  await key('ArrowDown', { isComposing: true });
  expect(document.activeElement).toBe(search);
  await key('Escape', { isComposing: true });
  expect(search.value).toBe('rain');
  await key('ArrowDown');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Rain');
  await key('ArrowDown');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Rainfall');
  expect(invoke.mock.calls.some(([method]) => method === 'projects.open')).toBe(false);
});

it('matches the same terms and returns focus to the right query in either library', async () => {
  const projects = [{ ...project('coast', 'Ｒａｉｎ'), constraints: 'Solo violin' }, project('city', 'Rain')];
  const invoke = bridge(method => method === 'projects.list' ? projects : undefined);
  await act(async () => root.render(<App />));
  for (const selector of ['.om-project-search input', '.om-nav-search input']) {
    const search = container.querySelector<HTMLInputElement>(selector)!;
    await act(async () => search.focus());
    await input(selector, 'violin rain coast');
    const results = document.getElementById(search.getAttribute('aria-controls')!)!.querySelectorAll('[data-project-result]');
    expect(results).toHaveLength(1);
    expect(results[0].textContent).toContain('Ｒａｉｎ');
    await key('ArrowDown', { isComposing: true });
    await key('ArrowDown', { ctrlKey: true });
    expect(document.activeElement).toBe(search);
    await key('ArrowDown');
    expect(document.activeElement).toBe(results[0]);
    await key('Escape');
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe('violin rain coast');
    await key('Escape');
    expect(search.value).toBe('');
    await key('ArrowUp');
    const all = document.getElementById(search.getAttribute('aria-controls')!)!.querySelectorAll('[data-project-result]');
    expect(document.activeElement).toBe(all[1]);
    await key('Home');
    expect(document.activeElement).toBe(all[0]);
  }
  expect(invoke.mock.calls.some(([method]) => method === 'projects.open')).toBe(false);
});

it('keeps the filter on expansion and identifies same-name projects in the collapsed library', async () => {
  const projects = [project('a', 'Rain'), project('b', 'Rain'), project('c', 'Snow')];
  bridge(method => method === 'projects.list' ? projects : undefined);
  await act(async () => root.render(<App />));
  await input('.om-nav-search input', 'snow');
  const toggle = container.querySelector<HTMLButtonElement>('.om-titlebar .om-sidebar-toggle')!;
  expect(toggle.getAttribute('aria-controls')).toBe(container.querySelector('.om-project-nav')?.id);
  await click('.om-sidebar-toggle');
  const buttons = container.querySelectorAll<HTMLButtonElement>('.om-nav-project');
  expect(buttons).toHaveLength(3);
  await act(async () => buttons[1].focus());
  expect(container.querySelector('[role="tooltip"]')?.textContent).toContain(projects[1].directory);
  expect(container.querySelector('[role="tooltip"]')?.textContent).not.toContain(projects[0].directory);
  await key('ArrowDown');
  expect(document.activeElement).toBe(buttons[2]);
  await click('.om-sidebar-toggle');
  expect(container.querySelector('[role="tooltip"]')).toBeNull();
  expect(container.querySelectorAll('.om-nav-project')).toHaveLength(1);
  expect(container.querySelector('.om-nav-project')?.textContent).toBe('Snow');
});

it('retains a cancelled creation draft and blocks closing, edits and duplicate submission while creating', async () => {
  const created = deferred<ProjectDetail>(); const invoke = bridge(method => method === 'projects.create' ? created.promise : undefined);
  await act(async () => root.render(<App />));
  await key('n', { ctrlKey: true, isComposing: true });
  expect(document.querySelector('[role=dialog]')).toBeNull();
  await key('n', { ctrlKey: true });
  await input('[role=dialog] input', 'Unfinished melody');
  expect(document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')?.hasAttribute('maxlength')).toBe(false);
  await input('[role=dialog] textarea', 'x'.repeat(16001));
  expect(document.querySelector<HTMLButtonElement>('[role=dialog] button[type=submit]')!.disabled).toBe(true);
  expect(document.querySelector('[role=dialog] [role=alert]')?.textContent).toContain('16,000');
  await input('[role=dialog] textarea', 'Keep the handwritten brief.');
  await key('Escape');
  await key('n', { ctrlKey: true });
  expect(document.querySelector<HTMLInputElement>('[role=dialog] input')?.value).toBe('Unfinished melody');
  expect(document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')?.value).toBe('Keep the handwritten brief.');
  const form = document.querySelector('[role=dialog] form')!;
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(document.querySelector<HTMLFieldSetElement>('[role=dialog] fieldset')?.disabled).toBe(true);
  await key('Escape'); expect(document.querySelector('[role=dialog]')).not.toBeNull();
  expect(invoke.mock.calls.filter(call => call[0] === 'projects.create')).toHaveLength(1);
  await act(async () => created.resolve(detail(project('new', 'Unfinished melody'))));
  expect(document.querySelector('[role=dialog]')).toBeNull();
  expect(document.activeElement?.id).toBe('main-content');
});

it('enforces creation limits even for programmatic submits and keeps a failed form editable', async () => {
  const invoke = bridge(method => { if (method === 'projects.create') throw new Error('Disk unavailable'); });
  await act(async () => root.render(<App />)); await key('n', { ctrlKey: true });
  expect(document.querySelector<HTMLInputElement>('[role=dialog] input')?.maxLength).toBe(160);
  await input('[role=dialog] textarea', 'x'.repeat(16001));
  await act(async () => document.querySelector('[role=dialog] form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(invoke.mock.calls.some(call => call[0] === 'projects.create')).toBe(false);
  await input('[role=dialog] textarea', 'A short brief'); await click('[role=dialog] button[type=submit]');
  expect(document.querySelector('[role=dialog] [role=alert]')?.textContent).toBe('Disk unavailable');
  expect(document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')?.value).toBe('A short brief');
  expect(document.querySelector<HTMLFieldSetElement>('[role=dialog] fieldset')?.disabled).toBe(false);
});

it('updates the document name after project rename without repeating it in the window chrome', async () => {
  vi.useFakeTimers(); let current = project('p', 'Before');
  bridge(method => method === 'projects.list' ? [current] : method === 'projects.open' ? detail(current) : undefined);
  await act(async () => root.render(<App />)); await click('.om-nav-project');
  current = { ...current, title: 'After' };
  await act(async () => { listeners.forEach(fn => fn({ seq: 1, type: 'project', payload: current })); await vi.advanceTimersByTimeAsync(130); });
  expect(document.title).toBe('After — OpenMusic');
  expect(document.querySelector('.om-titlebar')?.textContent).toBe('OpenMusic');
  expect(document.querySelector('#main-content')?.getAttribute('aria-label')).toBe('After');
  await act(async () => { listeners.forEach(fn => fn({ seq: 2, type: 'backend', payload: { message: 'Recoverable warning' } })); });
  await click('main [aria-label="Dismiss error"]');
  expect(document.querySelector('main [role=alert]')).toBeNull();
  await click('.om-skip-link'); expect(document.activeElement?.id).toBe('main-content');
});

it('keeps the default band and retained details when reopening a creation draft', async () => {
  bridge(); await act(async () => root.render(<App />));
  await click('.om-idea-guitar');
  await click('.om-start-button');
  await input('[role=dialog] input', 'Retained name');
  await key('Escape');
  expect(document.querySelector('.om-instrument-picker')).toBeNull();
  const blank = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-composer-tray button'))
    .find(button => button.textContent === 'Start with a blank score');
  expect(blank).toBeDefined();
  await act(async () => blank!.click());
  expect(document.querySelector('[role=dialog] .om-template-preview')?.textContent).toContain('lead guitar, rhythm guitar, bass and drums');
  expect(document.querySelector<HTMLInputElement>('[role=dialog] input')?.value).toBe('Retained name');
});

it('keeps focus on the new project after a surviving sidebar trigger creates it', async () => {
  bridge(method => method === 'projects.create' ? detail(project('created', 'Created')) : undefined);
  await act(async () => root.render(<App />));
  const trigger = document.querySelector<HTMLButtonElement>('.om-new-project')!;
  await act(async () => { trigger.focus(); trigger.click(); });
  await click('[role=dialog] button[type=submit]');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(document.activeElement?.id).toBe('main-content');
});

it('supports discoverable settings and library keyboard commands without hijacking a dialog', async () => {
  bridge(method => method === 'projects.list' ? [project('p', 'Piano')] : undefined);
  await act(async () => root.render(<App />));
  await click('[aria-label="Collapse sidebar"]');
  await key('F', { ctrlKey: true, shiftKey: true });
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  expect(document.querySelector('.om-sidebar-collapsed')).toBeNull();
  expect(document.activeElement).toBe(document.querySelector('.om-nav-search input'));
  await key(',', { metaKey: true });
  expect(document.querySelector('.om-settings-dialog')).not.toBeNull();
  await key('n', { ctrlKey: true });
  expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
  expect(document.querySelector('.om-settings-dialog')).not.toBeNull();
});
