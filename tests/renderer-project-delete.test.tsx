// @vitest-environment jsdom
import { act, forwardRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppEvent, Project, ProjectDetail } from '../apps/desktop/src/shared/contracts';
import { App } from '../apps/desktop/src/renderer/App';
import { PROJECT_PINS_KEY } from '../apps/desktop/src/renderer/home-library';
import { bookmarkKey } from '../apps/desktop/src/renderer/workspace/score-bookmarks';

const state = vi.hoisted(() => ({ flush: vi.fn(async () => {}) }));
vi.mock('../apps/desktop/src/renderer/Workspace', () => ({ Workspace: forwardRef(function TestWorkspace({ initial }: { initial: ProjectDetail }, ref) {
  useImperativeHandle(ref, () => ({ flush: state.flush }));
  return <div data-testid="workspace">{initial.project.title}</div>;
}) }));
let root: Root;
let container: HTMLDivElement;
let listeners: Set<(event: AppEvent) => void>;
let beforeClose: (() => Promise<void>) | undefined;
const project = (id: string, overrides: Partial<Project> = {}): Project => ({ id, title: `Piece ${id}`, template: 'guitar', constraints: '', directory: `/isolated/${id}.openmusic`, createdAt: '2026-10-29', updatedAt: '2026-10-29', ...overrides });
function setup(options: { projects?: Project[]; list?: () => Promise<Project[]>; remove?: () => Promise<void> } = {}) {
  let library = options.projects ?? [project('a'), project('b')];
  const invoke = vi.fn(async (method: string, input: unknown) => {
    if (method === 'projects.list') return options.list ? options.list() : [...library];
    if (method === 'providers.list') return [];
    if (method === 'settings.get') return { projectsDirectory: '/isolated', theme: 'light', language: 'en' };
    if (method === 'window.getState') return { platform: 'darwin', focused: true, fullScreen: false, maximized: false };
    if (method === 'projects.open') return { project: library.find(item => item.id === (input as { projectId: string }).projectId), revisions: [], messages: [], runs: [], artifacts: [] };
    if (method === 'projects.duplicate' || method === 'projects.update') {
      const { projectId, title } = input as { projectId: string; title: string };
      const saved = project(method === 'projects.duplicate' ? 'copy' : projectId, { title });
      library = [saved, ...library.filter(item => item.id !== saved.id)];
      return saved;
    }
    if (method === 'projects.delete') {
      await options.remove?.();
      library = library.filter(item => item.id !== (input as { projectId: string }).projectId);
    }
    if (method === 'projects.welcome') return null;
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: {
    invoke,
    subscribe: (listener: (event: AppEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    onBeforeClose: (handler: () => Promise<void>) => { beforeClose = handler; return () => { beforeClose = undefined; }; },
  } });
  return invoke;
}
const delay = () => new Promise(resolve => setTimeout(resolve, 0));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
async function click(element: Element | null | undefined) { expect(element).toBeTruthy(); await act(async () => { (element as HTMLElement).click(); await delay(); }); }
async function press(element: Element, key: string) { await act(async () => { element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await delay(); }); }
function button(label: string, scope: ParentNode = document) { return [...scope.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim() === label); }
async function openAction(id: string, scope: ParentNode, label: string) {
  const trigger = scope.querySelector<HTMLButtonElement>(`[aria-label="Project actions: Piece ${id}"]`)!;
  expect(trigger).toBeTruthy();
  await act(async () => trigger.focus());
  await press(trigger, 'ArrowDown');
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(node => node.textContent?.trim() === label);
  await click(item);
  return trigger;
}
async function openDelete(id: string, scope: ParentNode = document.querySelector('.om-home')!) {
  const trigger = await openAction(id, scope, 'Delete project…');
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Move this project to Trash?');
  return trigger;
}
async function mount() { await act(async () => { root.render(<App />); await delay(); }); }
const deleteCalls = (invoke: ReturnType<typeof setup>) => invoke.mock.calls.filter(([method]) => method === 'projects.delete');
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); listeners = new Set(); beforeClose = undefined;
  state.flush.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => { root.unmount(); await delay(); }); container.remove(); vi.unstubAllGlobals(); });

it('pins by ID across both lists without editing the project or displacing the latest card', async () => {
  const invoke = setup({ projects: [project('a', { updatedAt: '2026-11-01' }), project('b')] });
  await mount();
  const sidebar = document.querySelector('.om-sidebar')!;
  const home = document.querySelector('.om-home')!;
  const trigger = await openAction('b', sidebar, 'Pin project');
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(sidebar.querySelector('.om-nav-project')?.getAttribute('aria-label')).toBe('Piece b · Pinned');
  expect(home.querySelector('.om-project-card')?.getAttribute('data-project-id')).toBe('b');
  expect(home.querySelector('.om-resume-details strong')?.textContent).toBe('Piece a');
  expect(JSON.parse(localStorage.getItem(PROJECT_PINS_KEY)!)).toEqual(['b']);
  expect(invoke.mock.calls.filter(([method]) => ['projects.update', 'projects.open'].includes(method))).toEqual([]);
  await openAction('b', home, 'Unpin project');
  expect(sidebar.querySelector('.om-nav-project')?.getAttribute('aria-label')).toBe('Piece a');
  expect(home.querySelector('.om-project-card')?.getAttribute('data-project-id')).toBe('a');
  expect(document.querySelector('.om-project-pin')).toBeNull();
  expect(invoke.mock.calls.filter(([method]) => method === 'settings.flushLocalStorage')).toHaveLength(2);
});

it('ignores malformed pins, removes only deleted IDs and keeps temporarily missing projects pinned', async () => {
  localStorage.setItem(PROJECT_PINS_KEY, JSON.stringify(['missing', 'b', 0, null, 'b']));
  setup(); await mount();
  expect(document.querySelectorAll('.om-project-pin')).toHaveLength(2);
  await openDelete('b');
  await click(button('Move to Trash'));
  expect(document.querySelector('.om-project-pin')).toBeNull();
  expect(JSON.parse(localStorage.getItem(PROJECT_PINS_KEY)!)).toEqual(['missing']);
});

it('keeps focus at the same visible position when unpinning removes the menu trigger from the page', async () => {
  localStorage.setItem(PROJECT_PINS_KEY, JSON.stringify(['14']));
  setup({ projects: Array.from({ length: 14 }, (_, i) => project(String(i + 1))) });
  await mount();
  expect(document.querySelector('.om-project-card')?.getAttribute('data-project-id')).toBe('14');
  await openAction('14', document.querySelector('.om-home')!, 'Unpin project');
  expect(document.querySelector('[data-project-id="14"]')).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-project-id="1"]')));
});

it('keeps pins available for the window when preferences are corrupt or cannot be saved', async () => {
  localStorage.setItem(PROJECT_PINS_KEY, '{');
  const invoke = setup(); await mount();
  expect(document.querySelector('.om-project-pin')).toBeNull();
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  try {
    await openAction('b', document.querySelector('.om-home')!, 'Pin project');
    expect(document.querySelector('.om-project-notice')?.textContent).toContain('only in this window');
    expect(document.querySelector('.om-project-card')?.getAttribute('data-project-id')).toBe('b');
  } finally { write.mockRestore(); }
  expect(invoke.mock.calls.some(([method]) => method === 'settings.flushLocalStorage')).toBe(false);
  await openAction('b', document.querySelector('.om-home')!, 'Unpin project');
  expect(document.querySelector('.om-project-notice')).toBeNull();
  expect(invoke.mock.calls.filter(([method]) => method === 'settings.flushLocalStorage')).toEqual([['settings.flushLocalStorage', undefined]]);
});

it('renames a library item without touching its brief and rejects blank names', async () => {
  const invoke = setup(); await mount();
  await openAction('a', document.querySelector('.om-home')!, 'Rename…');
  const field = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  expect(field.value).toBe('Piece a');
  expect(button('Save name')?.disabled).toBe(true);
  const fill = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await fill('   ');
  expect(button('Save name')?.disabled).toBe(true);
  await fill('  Acoustic take  '); await click(button('Save name'));
  expect(invoke).toHaveBeenCalledWith('projects.update', { projectId: 'a', title: 'Acoustic take' });
  expect(document.querySelector('.om-nav-project[aria-label="Acoustic take"]')).not.toBeNull();
  expect(document.querySelector('[data-project-id="a"]')?.textContent).toContain('Acoustic take');
});

it('flushes the open workspace before copying from the sidebar and opens the independent copy on request', async () => {
  const invoke = setup(); await mount();
  await click(document.querySelector('.om-nav-project'));
  await openAction('a', document.querySelector('.om-sidebar')!, 'Duplicate project…');
  const gate = deferred<void>();
  state.flush.mockImplementationOnce(() => gate.promise);
  await click(button('Create copy'));
  expect(invoke.mock.calls.some(([method]) => method === 'projects.duplicate')).toBe(false);
  await act(async () => gate.resolve());
  expect(invoke).toHaveBeenCalledWith('projects.duplicate', { projectId: 'a', title: 'Piece a copy' });
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece a');
  await click(button('Open copy'));
  expect(document.querySelector('[data-testid=workspace]')?.textContent).toBe('Piece a copy');
});

it('opens the card action without navigating, explains the scope and returns focus on cancel', async () => {
  const invoke = setup(); await mount();
  const trigger = await openDelete('a');
  expect(invoke.mock.calls.some(([method]) => method === 'projects.open')).toBe(false);
  expect(document.querySelector('button button')).toBeNull();
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('revision history, chats and exports');
  expect(dialog.textContent).toContain('original file you imported');
  expect(dialog.textContent).toContain('/isolated/a.openmusic');
  await click(button('Cancel', dialog));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(deleteCalls(invoke)).toHaveLength(0);
  expect(document.querySelectorAll('.om-project-card')).toHaveLength(2);
});

it('waits for saves and deletion before leaving the active project, blocks duplicate confirmation and native close', async () => {
  const saving = deferred<void>(), trash = deferred<void>();
  const invoke = setup({ remove: () => trash.promise }); await mount();
  await click(document.querySelector('.om-nav-project[aria-label="Piece a"]'));
  state.flush.mockImplementationOnce(() => saving.promise);
  await openDelete('a', document.querySelector('aside')!);
  const confirm = button('Move to Trash')!;
  await act(async () => { confirm.click(); confirm.click(); await delay(); });
  expect(deleteCalls(invoke)).toHaveLength(0);
  expect(document.querySelector('[data-testid="workspace"]')?.textContent).toBe('Piece a');
  expect(confirm.disabled).toBe(true);
  expect(document.querySelector('[role="dialog"] [aria-busy="true"]')).not.toBeNull();
  await expect(beforeClose!()).rejects.toThrow('Wait');
  await press(confirm, 'Escape');
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => { saving.resolve(); await delay(); });
  expect(deleteCalls(invoke)).toHaveLength(1);
  expect(document.querySelector('[data-testid="workspace"]')?.textContent).toBe('Piece a');
  await act(async () => { trash.resolve(); await delay(); });
  expect(document.querySelector('[data-testid="workspace"]')).toBeNull();
  expect(document.querySelector('.om-home')).not.toBeNull();
  expect(document.querySelector('.om-nav-project[aria-label="Piece a"]')).toBeNull();
  expect(document.querySelector('.om-library-count')?.textContent).toBe('1');
  expect(document.querySelector('.om-project-notice')?.textContent).toContain('Piece a');
  await vi.waitFor(() => expect(document.activeElement?.id).toBe('main-content'));
  await expect(beforeClose!()).resolves.toBeUndefined();
});

it('keeps an active project mounted when deleting another item through the collapsed sidebar', async () => {
  const invoke = setup(); await mount();
  await click(document.querySelector('.om-nav-project[aria-label="Piece a"]'));
  await click(document.querySelector('[aria-label="Collapse sidebar"]'));
  expect(document.querySelector('.om-sidebar-collapsed')).not.toBeNull();
  await openDelete('b', document.querySelector('aside')!);
  await click(button('Move to Trash'));
  expect(invoke).toHaveBeenCalledWith('projects.delete', { projectId: 'b' });
  expect(document.querySelector('[data-testid="workspace"]')?.textContent).toBe('Piece a');
  expect(document.querySelector('.om-nav-project[aria-current="page"]')?.textContent).toBe('Piece a');
  expect(document.querySelector('.om-nav-project[aria-label="Piece b"]')).toBeNull();
});

it('skips deleted projects when following navigation history in either direction', async () => {
  const invoke = setup({ projects: [project('a'), project('b'), project('c')] });
  await mount();
  for (const id of ['a', 'b', 'c']) await click(document.querySelector(`.om-nav-project[aria-label="Piece ${id}"]`));
  await openDelete('b', document.querySelector('.om-sidebar')!);
  await click(button('Move to Trash'));
  await click(document.querySelector('.om-titlebar [aria-label="Back"]'));
  expect(document.querySelector('main')?.dataset.navigationKey).toBe('a');
  await click(document.querySelector('.om-titlebar [aria-label="Forward"]'));
  expect(document.querySelector('main')?.dataset.navigationKey).toBe('c');
  expect(invoke.mock.calls.filter(([method, value]) => method === 'projects.open' && (value as { projectId: string }).projectId === 'b')).toHaveLength(1);
});

it('keeps the project and confirmation when saving fails and does not send a deletion request', async () => {
  const invoke = setup(); await mount();
  await click(document.querySelector('.om-nav-project[aria-label="Piece a"]'));
  state.flush.mockRejectedValueOnce(new Error('Draft cannot be saved'));
  await openDelete('a', document.querySelector('aside')!);
  await click(button('Move to Trash'));
  expect(deleteCalls(invoke)).toHaveLength(0);
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('Draft cannot be saved');
  expect(document.querySelector('[data-testid="workspace"]')?.textContent).toBe('Piece a');
  expect(document.querySelector('.om-nav-project[aria-label="Piece a"]')).not.toBeNull();
  expect(document.querySelector('.om-shell-feedback-actions')).toBeNull();
  await click(button('Move to Trash'));
  expect(deleteCalls(invoke)).toHaveLength(1);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('reports backend refusal in the dialog and retries only through explicit confirmation', async () => {
  let fail = true;
  localStorage.setItem(bookmarkKey('a'), 'saved');
  localStorage.setItem(bookmarkKey('b'), 'keep');
  const invoke = setup({ remove: async () => { if (fail) throw new Error('Generation is running. Stop it before deleting.'); } }); await mount();
  await openDelete('a'); await click(button('Move to Trash'));
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('Generation is running');
  expect(document.querySelectorAll('.om-project-card')).toHaveLength(2);
  expect(button('Move to Trash')?.disabled).toBe(false);
  expect(document.querySelector('.om-shell-feedback-actions')).toBeNull();
  expect(deleteCalls(invoke)).toHaveLength(1);
  expect(localStorage.getItem(bookmarkKey('a'))).toBe('saved');
  fail = false; await click(button('Move to Trash'));
  expect(deleteCalls(invoke)).toHaveLength(2);
  expect(localStorage.getItem(bookmarkKey('a'))).toBeNull();
  expect(localStorage.getItem(bookmarkKey('b'))).toBe('keep');
  expect(document.querySelectorAll('.om-project-card')).toHaveLength(1);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('ignores a pre-deletion library response that arrives after the confirmed removal', async () => {
  const stale = deferred<Project[]>(); let reads = 0;
  const invoke = setup({ list: async () => ++reads === 1 ? [project('a'), project('b')] : stale.promise }); await mount();
  await act(async () => {
    listeners.forEach(listener => listener({ seq: 1, type: 'project', payload: {} }));
    await new Promise(resolve => setTimeout(resolve, 140));
  });
  expect(reads).toBe(2);
  await openDelete('a'); await click(button('Move to Trash'));
  expect(deleteCalls(invoke)).toHaveLength(1);
  await act(async () => { stale.resolve([project('a'), project('b')]); await delay(); });
  expect(document.querySelector('.om-nav-project[aria-label="Piece a"]')).toBeNull();
  expect(document.querySelector('.om-project-card[data-project-id="a"]')).toBeNull();
  expect(document.querySelector('.om-library-count')?.textContent).toBe('1');
});

it('can delete the last built-in example without recreating it or clearing the Home draft', async () => {
  const invoke = setup({ projects: [project('a', { builtinDemo: 'open-horizon-v1' })] }); await mount();
  const input = document.querySelector<HTMLTextAreaElement>('#music-idea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Keep my next idea');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await openDelete('a'); await click(button('Move to Trash'));
  expect(deleteCalls(invoke)).toHaveLength(1);
  expect(document.querySelector('.om-library-empty')).not.toBeNull();
  expect(document.querySelectorAll('.om-nav-project')).toHaveLength(0);
  expect(document.querySelector<HTMLTextAreaElement>('#music-idea')!.value).toBe('Keep my next idea');
  expect(invoke.mock.calls.some(([method]) => method === 'projects.welcome')).toBe(false);
});
