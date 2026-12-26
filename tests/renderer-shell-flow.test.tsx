// @vitest-environment jsdom
import { act, forwardRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppEvent, Project, ProjectDetail } from '../apps/desktop/src/shared/contracts';
import { App } from '../apps/desktop/src/renderer/App';
import { switcherResults } from '../apps/desktop/src/renderer/home-library';
import { historyTargets, initialHistory, recordVisit } from '../apps/desktop/src/renderer/project-history';
import { MODEL_SUGGESTIONS } from '../apps/desktop/src/renderer/model-presets';

const state = vi.hoisted(() => ({ flush: vi.fn(async () => {}) }));
vi.mock('../apps/desktop/src/renderer/Workspace', () => ({ Workspace: forwardRef(function TestWorkspace({ initial }: { initial: ProjectDetail }, ref) {
  useImperativeHandle(ref, () => ({ flush: state.flush }));
  return <div data-testid="workspace">{initial.project.title}</div>;
}) }));
let root: Root; let container: HTMLDivElement;
let listeners: Set<(event: AppEvent) => void>; let beforeClose: (() => Promise<void>) | undefined;
const project = (id: string): Project => ({ id, title: `Piece ${id}`, template: 'piano', constraints: '', directory: `/isolated/${id}`, createdAt: '2026-10-29', updatedAt: '2026-10-29' });
const detail = (id: string): ProjectDetail => ({ project: project(id), revisions: [], messages: [], runs: [], artifacts: [] });
function setup(override?: (method: string, input: unknown) => unknown) {
  const invoke = vi.fn(async (method: string, input: unknown) => {
    const value = override?.(method, input); if (value !== undefined) return value;
    if (method === 'projects.list') return [project('a'), project('b'), project('c')];
    if (method === 'providers.list') return [];
    if (method === 'settings.get') return { projectsDirectory: '/isolated', theme: 'light', language: 'en' };
    if (method === 'window.getState') return { platform: 'darwin', focused: true, fullScreen: false, maximized: false };
    if (method === 'projects.open') return detail((input as { projectId: string }).projectId);
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, subscribe: (listener: (event: AppEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); }, onBeforeClose: (handler: () => Promise<void>) => { beforeClose = handler; return () => { beforeClose = undefined; }; } } });
  return invoke;
}
async function click(selector: string) { await act(async () => document.querySelector<HTMLButtonElement>(selector)!.click()); }
async function command(payload: string) { await act(async () => { [...listeners].forEach(listener => listener({ seq: 0, type: 'command', payload })); }); }
async function key(value: string, options: KeyboardEventInit = {}) { await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...options }))); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); state.flush.mockReset().mockResolvedValue(undefined); listeners = new Set();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('reopens the picker after a parser error and keeps the current project until another file succeeds', async () => {
  let count = 0;
  const invoke = setup(method => {
    if (method !== 'projects.import') return;
    if (!count++) throw new Error('JSON 文件不完整或格式有误。请重新导出曲谱，或选择其他文件。');
    return detail('imported');
  });
  await act(async () => root.render(<App />)); await click('.om-nav-project');
  await command('import-score');
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece a');
  expect(document.querySelector('[role=alert]')?.textContent).toContain('incomplete or malformed');
  expect(document.querySelector('.om-shell-feedback-actions button')?.textContent).toBe('Choose another file');
  await click('.om-shell-feedback-actions button');
  expect(invoke.mock.calls.filter(([method]) => method === 'projects.import')).toHaveLength(2);
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece imported');
});

it('routes native menu imports through flush, opens the result, and rejects commands behind a modal', async () => {
  const pending = deferred<void>();
  const invoke = setup(method => method === 'projects.import' ? detail('imported') : undefined);
  await act(async () => root.render(<App />)); await click('.om-nav-project');
  state.flush.mockImplementationOnce(() => pending.promise);
  await command('import-score');
  expect(invoke.mock.calls.some(call => call[0] === 'projects.import')).toBe(false);
  await act(async () => pending.resolve());
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece imported');
  expect(invoke).toHaveBeenCalledWith('projects.import', {});
  await command('new-project'); expect(document.querySelector('[role=dialog]')).not.toBeNull();
  const calls = invoke.mock.calls.length;
  await command('import-score'); expect(invoke.mock.calls.length).toBe(calls);
});

it('shows the pending action, prevents duplicate imports, and protects close until the action finishes', async () => {
  const pending = deferred<ProjectDetail>(); const invoke = setup(method => method === 'projects.import' ? pending.promise : undefined);
  await act(async () => root.render(<App />));
  await key('o', { ctrlKey: true, isComposing: true });
  expect(invoke.mock.calls.some(call => call[0] === 'projects.import')).toBe(false);
  await key('o', { ctrlKey: true });
  expect(document.querySelector('.om-operation-status')?.textContent).toContain('Import score');
  expect(document.querySelector('main')?.getAttribute('aria-busy')).toBe('true');
  await expect(beforeClose!()).rejects.toThrow('Wait');
  await command('import-score');
  expect(invoke.mock.calls.filter(call => call[0] === 'projects.import')).toHaveLength(1);
  await act(async () => pending.resolve(detail('imported')));
  expect(document.querySelector('.om-operation-status')).toBeNull();
  await expect(beforeClose!()).resolves.toBeUndefined();
  expect(state.flush).toHaveBeenCalled();
});

it('retries the selected open operation after failure without leaving the current project', async () => {
  let fail = true;
  const invoke = setup((method, input) => { if (method === 'projects.open' && (input as { projectId: string }).projectId === 'b' && fail) throw new Error('Directory unavailable'); });
  await act(async () => root.render(<App />)); await click('.om-nav-project');
  await click('.om-nav-project[aria-label="Piece b"]');
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece a');
  expect(document.querySelector('main [role=alert]')?.textContent).toContain('Directory unavailable');
  fail = false; await click('.om-shell-feedback-actions button');
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece b');
  expect(invoke.mock.calls.filter(call => call[0] === 'projects.open' && (call[1] as { projectId: string }).projectId === 'b')).toHaveLength(2);
  expect(document.querySelector('main [role=alert]')).toBeNull();
});

it('keeps the loaded library on refresh failure and recovers separately from navigation errors', async () => {
  vi.useFakeTimers(); let reads = 0; let fail = true;
  setup(method => { if (method === 'projects.list' && ++reads > 1 && fail) throw new Error('Index unavailable'); });
  await act(async () => root.render(<App />));
  await act(async () => { [...listeners].forEach(listener => listener({ seq: 1, type: 'project', payload: {} })); await vi.advanceTimersByTimeAsync(130); });
  expect(document.querySelectorAll('.om-nav-project')).toHaveLength(3);
  expect(document.querySelector('.om-library-warning')?.textContent).toContain('last loaded projects');
  fail = false; await click('.om-library-warning button');
  expect(document.querySelector('.om-library-warning')).toBeNull();
  expect(document.querySelectorAll('.om-nav-project')).toHaveLength(3);
});

it('routes project creation to storage preferences when the directory becomes unavailable', async () => {
  const invoke = setup();
  await act(async () => root.render(<App />));
  await act(async () => listeners.forEach(listener => listener({ seq: 1, type: 'backend', payload: { status: 'projects-directory-unavailable', message: 'Storage disconnected' } })));
  await command('new-project');
  expect(document.querySelector('[aria-selected="true"]')?.textContent).toContain('General');
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Storage disconnected');
  expect(invoke.mock.calls.filter(([method]) => method === 'projects.create')).toHaveLength(0);
});

it('moves keyboard focus through visible navigation projects without opening them', async () => {
  const invoke = setup(); await act(async () => root.render(<App />));
  const buttons = document.querySelectorAll<HTMLButtonElement>('.om-nav-project');
  await act(async () => buttons[0].focus()); await key('End'); expect(document.activeElement).toBe(buttons[2]);
  await key('ArrowDown'); expect(document.activeElement).toBe(buttons[0]);
  await key('ArrowUp'); expect(document.activeElement).toBe(buttons[2]);
  await key('Home'); expect(document.activeElement).toBe(buttons[0]);
  expect(invoke.mock.calls.some(call => call[0] === 'projects.open')).toBe(false);
});

it('bounds project history and skips unavailable visits and duplicate neighbours', () => {
  const library = [project('a'), project('c')];
  let history = initialHistory;
  for (const id of ['a', 'b', 'a', 'c']) history = recordVisit(history, id);
  expect(recordVisit(history, 'c')).toBe(history);
  expect(historyTargets(history, library).back).toMatchObject({ index: 3, project: { id: 'a' } });
  history = recordVisit(history, 'a', 3);
  expect(historyTargets(history, library).back).toEqual({ index: 0 });
  expect(historyTargets(history, library).forward?.project?.id).toBe('c');
  history = recordVisit(history, 'd');
  expect(history.entries).toEqual([null, 'a', 'b', 'a', 'd']);
  for (let index = 0; index < 60; index++) history = recordVisit(history, String(index));
  expect(history.entries).toHaveLength(50);
  expect(history.entries[0]).toBe('10');
  expect(history.index).toBe(49);
});

it('navigates Home and projects with buttons and shortcuts, truncating a forward branch only on a new visit', async () => {
  setup();
  await act(async () => root.render(<App />));
  const back = '.om-titlebar [aria-label="Back"]';
  const forward = '.om-titlebar [aria-label="Forward"]';
  const active = () => document.querySelector('main')?.dataset.navigationKey;
  expect(document.querySelector<HTMLButtonElement>(back)?.disabled).toBe(true);
  await click('.om-nav-project[aria-label="Piece a"]');
  await click('.om-nav-project[aria-label="Piece b"]');
  expect(document.querySelector(back)?.getAttribute('title')).toContain('Piece a');
  await key('[', { metaKey: true, isComposing: true });
  await key('[', { metaKey: true, repeat: true });
  expect(active()).toBe('b');
  await key('[', { metaKey: true });
  expect(active()).toBe('a');
  await click(back);
  expect(active()).toBe('home');
  await act(async () => document.querySelector<HTMLInputElement>('.om-nav-search input')!.focus());
  await key('ArrowRight', { altKey: true });
  expect(active()).toBe('home');
  await click(forward);
  expect(active()).toBe('a');
  await click('.om-nav-project[aria-label="Piece a"]');
  await key('ArrowRight', { altKey: true });
  expect(active()).toBe('b');
  await key('ArrowLeft', { altKey: true });
  await click('.om-nav-project[aria-label="Piece c"]');
  expect(active()).toBe('c');
  expect(document.querySelector<HTMLButtonElement>(forward)?.disabled).toBe(true);
});

it('keeps the navigation cursor intact after a late save failure and retries the original history visit', async () => {
  const invoke = setup();
  await act(async () => root.render(<App />));
  for (const id of ['a', 'b', 'c']) await click(`.om-nav-project[aria-label="Piece ${id}"]`);
  await click('.om-titlebar [aria-label="Back"]');
  state.flush.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Late save failed'));
  await click('.om-titlebar [aria-label="Back"]');
  expect(invoke.mock.calls.filter(([method]) => method === 'projects.open').at(-1)?.[1]).toMatchObject({ projectId: 'b', activate: true });
  expect(document.querySelector('main')?.dataset.navigationKey).toBe('b');
  expect(document.querySelector('.om-titlebar [aria-label="Back"]')?.getAttribute('title')).toContain('Piece a');
  expect(document.querySelector('.om-titlebar [aria-label="Forward"]')?.getAttribute('title')).toContain('Piece c');
  await click('.om-shell-feedback-actions button');
  expect(document.querySelector('main')?.dataset.navigationKey).toBe('a');
  await key(']', { metaKey: true });
  await key(']', { metaKey: true });
  expect(document.querySelector('main')?.dataset.navigationKey).toBe('c');
});

it('ranks exact switcher titles above pinned partial and metadata matches without hiding directory hits', () => {
  const entries = [
    { ...project('note'), constraints: 'Try north star' },
    { ...project('part'), title: 'North Star 2' },
    { ...project('exact'), title: 'North Star' },
    { ...project('folder'), directory: '/isolated/star/north' },
  ];
  const pins = new Set(['note', 'part']);
  const ids = (query: string) => switcherResults(entries, query, 'en', pins).map(entry => entry.id);
  expect(ids('')).toEqual(['note', 'part', 'exact', 'folder']);
  expect(ids('ＮＯＲＴＨ Star')).toEqual(['exact', 'part', 'note', 'folder']);
  expect(ids('star north')).toEqual(['part', 'exact', 'note', 'folder']);
  expect(ids('absent')).toEqual([]);
});

it.each(['MacIntel', 'Linux x86_64'])('shows platform shortcuts on %s and keeps commands behind the guide inactive', async platform => {
  const platformMock = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  const invoke = setup();
  try {
    await act(async () => root.render(<App />));
    const mac = platform === 'MacIntel';
    await key('/', mac ? { metaKey: true } : { ctrlKey: true });
    const guide = document.querySelector('.om-shortcuts')!;
    const binding = (name: string) => Array.from(guide.querySelectorAll('dt')).find(row => row.textContent === name)?.nextElementSibling?.textContent;
    expect(guide.querySelector('h2')?.textContent).toBe('Keyboard shortcuts');
    expect(document.activeElement).toBe(guide.querySelector('[role=region]'));
    expect(binding('Switch project')).toBe(mac ? '⌘K' : 'CtrlK');
    expect(binding('Back')).toBe(mac ? '⌘[' : 'Alt←');
    expect(binding('Forward')).toBe(mac ? '⌘]' : 'Alt→');
    expect(binding('Go to a measure or range')).toBe(mac ? '⌘G' : 'CtrlG');
    expect(binding('Add to conversation')).toBe('A');
    expect(binding('Loop or pause selection')).toBe('L');
    expect(binding('Bookmark selection')).toBe('B');
    expect(binding('Previous passage')).toBe(',');
    expect(binding('Next passage')).toBe('.');
    expect(guide.textContent).toContain('Practice speed when the score has focus');
    expect(binding('Decrease speed')).toBe('[');
    expect(binding('Increase speed')).toBe(']');
    expect(binding('Reset to 100%')).toBe('0');
    expect(binding('Keyboard shortcuts')).toBe(mac ? '⌘/' : 'Ctrl/');
    await key('k', { ctrlKey: true });
    await command('new-project');
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
    expect(invoke.mock.calls.some(([method]) => method === 'projects.open')).toBe(false);
    await key('Escape');
    expect(document.querySelector('.om-shortcuts')).toBeNull();
  } finally { platformMock.mockRestore(); }
});

it('leaves editing, composing, open menus and pending operations alone when requesting shortcut help', async () => {
  const pending = deferred<ProjectDetail>();
  setup(method => method === 'projects.open' ? pending.promise : undefined);
  await act(async () => root.render(<App />));
  const blocked = async (options: KeyboardEventInit = {}) => {
    await key('/', { ctrlKey: true, ...options });
    expect(document.querySelector('.om-shortcuts')).toBeNull();
  };
  for (const options of [{ ctrlKey: false }, { metaKey: true }, { repeat: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { keyCode: 229 }]) await blocked(options);
  const input = document.querySelector<HTMLTextAreaElement>('#music-idea')!;
  input.focus();
  await blocked();
  expect(document.activeElement).toBe(input);
  input.blur();
  const popup = document.createElement('div');
  popup.setAttribute('role', 'menu');
  container.append(popup);
  await blocked();
  popup.remove();
  await click('.om-nav-project');
  await blocked();
  await act(async () => pending.resolve(detail('a')));
  await key('/', { ctrlKey: true });
  expect(document.querySelector('.om-shortcuts')).not.toBeNull();
});

it('switches by ID from the collapsed library, keeping input focus and ignoring composition and no matches', async () => {
  localStorage.setItem('openmusic.sidebar-collapsed', 'true');
  const invoke = setup(method => method === 'projects.list' ? [project('a'), { ...project('b'), title: 'Piece a', origin: 'copy' }] : undefined);
  await act(async () => root.render(<App />));
  await key('k', { metaKey: true, isComposing: true });
  expect(document.querySelector('.om-switcher')).toBeNull();
  await key('k', { metaKey: true });
  const input = document.querySelector<HTMLInputElement>('.om-switcher [role="combobox"]')!;
  const select = () => document.getElementById(input.getAttribute('aria-activedescendant')!)?.textContent;
  expect(document.activeElement).toBe(input);
  const fill = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await fill('no such title');
  expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  await key('Enter');
  await fill('Piece a');
  await key('ArrowUp');
  expect(select()).toContain('Copy');
  await key('ArrowDown', { isComposing: true });
  await key('Enter', { keyCode: 229 });
  expect(select()).toContain('Copy');
  expect(document.activeElement).toBe(input);
  expect(invoke.mock.calls.some(([method]) => method === 'projects.open')).toBe(false);
  await key('Enter');
  expect(invoke).toHaveBeenCalledWith('projects.open', { projectId: 'b', compact: true, activate: true });
  expect(document.querySelector('.om-switcher')).toBeNull();
  expect(document.querySelector('.om-sidebar-collapsed')).not.toBeNull();
});

it('guards quick switching against open dialogs, failed saves and repeat commands during a switch', async () => {
  const invoke = setup();
  await act(async () => root.render(<App />));
  await click('.om-nav-project');
  await command('new-project');
  await key('k', { ctrlKey: true });
  expect(document.querySelector('.om-switcher')).toBeNull();
  await click('.om-create-dialog .om-dialog-heading button');
  const list = document.createElement('div');
  list.setAttribute('role', 'listbox');
  container.append(list);
  await key('k', { ctrlKey: true });
  expect(document.querySelector('.om-switcher')).toBeNull();
  list.hidden = true;
  await key('k', { ctrlKey: true });
  await key('ArrowDown');
  state.flush.mockRejectedValueOnce(new Error('Draft save failed'));
  await key('Enter');
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece a');
  expect(document.querySelector('.om-main [role=alert]')?.textContent).toContain('Draft save failed');
  expect(invoke.mock.calls.filter(([method]) => method === 'projects.open')).toHaveLength(1);
  const gate = deferred<void>();
  state.flush.mockImplementationOnce(() => gate.promise);
  await click('.om-shell-feedback-actions button');
  await key('k', { ctrlKey: true });
  expect(document.querySelector('.om-switcher')).toBeNull();
  await act(async () => gate.resolve());
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece b');
});

it('keeps the highlighted project selected when the library refreshes in a different order', async () => {
  let entries = [project('a'), project('b')];
  const invoke = setup(method => method === 'projects.list' ? entries : undefined);
  await act(async () => root.render(<App />));
  await key('k', { metaKey: true });
  await key('ArrowDown');
  entries = [project('c'), project('a'), project('b')];
  vi.useFakeTimers();
  await act(async () => {
    listeners.forEach(listener => listener({ seq: 1, type: 'project', payload: {} }));
    await vi.advanceTimersByTimeAsync(130);
  });
  vi.useRealTimers();
  expect(document.querySelectorAll('.om-switcher [role=option]')).toHaveLength(3);
  expect(document.querySelector('.om-switcher [aria-selected=true]')?.textContent).toContain('Piece b');
  await key('Enter');
  expect(invoke).toHaveBeenCalledWith('projects.open', { projectId: 'b', compact: true, activate: true });
});

it('keeps save failures visible and blocks both native import and close before opening a file', async () => {
  const invoke = setup(); await act(async () => root.render(<App />)); await click('.om-nav-project');
  state.flush.mockRejectedValue(new Error('Draft cannot be saved'));
  await command('import-score');
  expect(invoke.mock.calls.some(call => call[0] === 'projects.import')).toBe(false);
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece a');
  expect(document.querySelector('main [role=alert]')?.textContent).toContain('Draft cannot be saved');
  await expect(beforeClose!()).rejects.toThrow('Draft cannot be saved');
});

it('finishes the previous draft save before creating a project', async () => {
  const invoke = setup(method => method === 'projects.create' ? detail('created') : undefined);
  await act(async () => root.render(<App />)); await click('.om-nav-project');
  await command('new-project');
  state.flush.mockRejectedValueOnce(new Error('Draft cannot be saved'));
  await click('[role="dialog"] button[type="submit"]');
  expect(invoke.mock.calls.filter(([method]) => method === 'projects.create')).toHaveLength(0);
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('Draft cannot be saved');
  await click('[role="dialog"] button[type="submit"]');
  expect(invoke.mock.calls.filter(([method]) => method === 'projects.create')).toHaveLength(1);
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece created');
});

it('retries opening an already imported project without importing it a second time when the final save fails', async () => {
  const invoke = setup(method => method === 'projects.import' ? detail('imported') : undefined);
  await act(async () => root.render(<App />)); await click('.om-nav-project');
  state.flush.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Save failed after import'));
  await command('import-score');
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece a');
  expect(document.querySelector('main [role=alert]')?.textContent).toContain('Save failed after import');
  expect(invoke.mock.calls.filter(([method]) => method === 'projects.open').at(-1)).toEqual(['projects.open', { projectId: 'a', compact: true, activate: true }]);
  await click('.om-shell-feedback-actions button');
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece imported');
  expect(invoke.mock.calls.filter(([method]) => method === 'projects.open').at(-1)).toEqual(['projects.open', { projectId: 'imported', compact: true, activate: true }]);
  expect(invoke.mock.calls.filter(call => call[0] === 'projects.import')).toHaveLength(1);
});

it('protects native close while settings are being saved and allows close after the result arrives', async () => {
  const saving = deferred<unknown>(); const invoke = setup(method => method === 'providers.save' ? saving.promise : undefined);
  await act(async () => root.render(<App />)); await key(',', { ctrlKey: true });
  const model = MODEL_SUGGESTIONS.openai[0];
  const modelPicker = document.querySelector<HTMLElement>('[role="combobox"][aria-label="Model"]')!;
  await act(async () => { modelPicker.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(node => node.textContent?.trim() === model)!;
  await act(async () => { option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(document.querySelector<HTMLDetailsElement>('.om-settings-advanced')?.open).toBe(false);
  await click('.om-settings-model-footer button[type="submit"]');
  expect(invoke).toHaveBeenCalledWith('providers.save', expect.objectContaining({ name: `OpenAI · ${model}`, model }));
  expect(document.querySelector('.om-settings-layout')?.getAttribute('aria-busy')).toBe('true');
  await expect(beforeClose!()).rejects.toThrow('Wait');
  await act(async () => saving.resolve({ id: 'profile', name: `OpenAI · ${model}`, provider: 'openai', model, outputMode: 'schema', hasKey: false, keyStorage: 'none' }));
  await expect(beforeClose!()).resolves.toBeUndefined();
});

it.each(['Discard changes', 'Save & continue', 'Keep editing'])('guards a dirty model configuration on native close: %s', async choice => {
  const profile = { id: 'profile', name: 'Fixture', provider: 'openai', model: 'fixture-model', outputMode: 'schema', hasKey: true, keyStorage: 'session' };
  const invoke = setup(method => method === 'providers.list' ? [profile] : method === 'providers.save' ? profile : undefined);
  const close = vi.spyOn(window, 'close').mockImplementation(() => {});
  try {
    await act(async () => root.render(<App />)); await key(',', { ctrlKey: true });
    const input = document.querySelector<HTMLInputElement>('#settings-api-key')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'fixture-new-key'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(document.querySelector('.om-settings-dirty')?.textContent).toContain('Unsaved changes');
    await act(async () => { await expect(beforeClose!()).rejects.toMatchObject({ name: 'OpenMusicCloseDeferred' }); });
    const action = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent?.trim() === choice)!;
    await act(async () => action.click());
    if (choice === 'Keep editing') {
      expect(close).not.toHaveBeenCalled();
      await act(async () => { await expect(beforeClose!()).rejects.toMatchObject({ name: 'OpenMusicCloseDeferred' }); });
    } else {
      expect(close).toHaveBeenCalledOnce();
      await expect(beforeClose!()).resolves.toBeUndefined();
    }
    expect(invoke.mock.calls.filter(([method]) => method === 'providers.save')).toHaveLength(choice === 'Save & continue' ? 1 : 0);
  } finally { close.mockRestore(); }
});

it('keeps the window open when saving a dirty configuration before quit fails', async () => {
  const profile = { id: 'profile', name: 'Fixture', provider: 'openai', model: 'fixture-model', outputMode: 'schema', hasKey: true, keyStorage: 'session' };
  setup(method => { if (method === 'providers.list') return [profile]; if (method === 'providers.save') throw new Error('Key storage unavailable'); });
  const close = vi.spyOn(window, 'close').mockImplementation(() => {});
  try {
    await act(async () => root.render(<App />)); await key(',', { ctrlKey: true });
    const input = document.querySelector<HTMLInputElement>('#settings-api-key')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'fixture-new-key'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { await expect(beforeClose!()).rejects.toMatchObject({ name: 'OpenMusicCloseDeferred' }); });
    const save = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent?.trim() === 'Save & continue')!;
    await act(async () => save.click());
    expect(close).not.toHaveBeenCalled();
    expect(document.querySelector('.om-settings-feedback')?.textContent).toContain('Key storage unavailable');
  } finally { close.mockRestore(); }
});
