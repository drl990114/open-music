// @vitest-environment jsdom
import { act, forwardRef, useImperativeHandle, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppEvent, Artifact, Project, ProjectDetail, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';
import { scoreFixture } from './score-fixture';
import { createDocument } from '../packages/engine/src/core/identity';

// Keep App, Radix dialogs, Workspace and draft persistence real. Device audio
// and notation are covered separately; this peer supplies a range-selection event.
vi.mock('../apps/desktop/src/renderer/PlayerPane', () => ({ PlayerPane: forwardRef(function WelcomePlayer({ initial, onContextSelection, preview }: {
  initial: ScoreSnapshot; preview?: boolean;
  onContextSelection?: (selection?: { partId: number; startMeasure: number; endMeasure: number }) => void;
}, ref) {
  const [snapshot, setSnapshot] = useState(initial);
  useImperativeHandle(ref, () => ({ snapshot: () => snapshot, pause: vi.fn(), mix: () => undefined,
    restore: async (next: ScoreSnapshot) => setSnapshot(next),
    selectContext: (selection?: { partId: number; startMeasure: number; endMeasure: number }) => onContextSelection?.(selection),
  }));
  return preview ? <p>Read-only score</p> : <button onClick={() => onContextSelection?.({ partId: snapshot.song.parts[0]!.partId, startMeasure: 0, endMeasure: 1 })}>Select measures 1–2</button>;
}) }));
import { App } from '../apps/desktop/src/renderer/App';

let root: Root; let container: HTMLDivElement;
let beforeClose: (() => Promise<void>) | undefined;
let library: Project[]; let demo: ProjectDetail; let failWelcome: boolean; let directoryError: string | undefined;
const listeners = new Set<(event: AppEvent) => void>();
const existing: Project = { id: 'existing', title: 'Existing work', directory: '/fixture/existing', template: 'piano', constraints: '', createdAt: '2026-11-01', updatedAt: '2026-11-01' };
function example(): ProjectDetail {
  const { song, ...identity } = createDocument({ ...scoreFixture(), title: '破晓' }, 'welcome-test');
  const snapshot: ScoreSnapshot = { song, identity, editorRevision: 0 };
  return {
    project: { ...existing, id: 'welcome', title: '破晓', currentRevisionId: 'welcome-initial', builtinDemo: 'open-horizon-v1' },
    revisions: [{ ...snapshot, id: 'welcome-initial', projectId: 'welcome', createdAt: '2026-11-01', source: 'import', status: 'accepted', hash: 'fixture', summary: 'Original example' }],
    messages: [], runs: [], artifacts: [], composerDraft: { id: 'welcome-draft', kind: 'edit', prompt: '' },
  };
}
function installBridge() {
  const invoke = vi.fn(async (method: string, input: unknown) => {
    if (method === 'projects.list') return structuredClone(library);
    if (method === 'providers.list') return [];
    if (method === 'settings.get') return { projectsDirectory: '/fixture', projectsDirectoryError: directoryError, language: 'en', theme: 'light' };
    if (method === 'settings.chooseDirectory') return { projectsDirectory: '/fixture', language: 'en', theme: 'light' };
    if (method === 'window.getState') return { platform: 'darwin', focused: true, fullScreen: false, maximized: false };
    if (method === 'projects.welcome') {
      if (failWelcome) throw new Error('Example could not be saved');
      if (!library.some(project => project.id === demo.project.id)) library.push(demo.project);
      return structuredClone(demo);
    }
    if (method === 'projects.open') return structuredClone(demo);
    if (method === 'projects.update') {
      Object.assign(demo.project, input as { title?: string; constraints?: string });
      return structuredClone(demo.project);
    }
    if (method === 'drafts.save') return (input as { draft: unknown }).draft;
    if (method === 'exports.create') {
      const artifact: Artifact = { id: 'demo-midi', projectId: demo.project.id, revisionId: demo.project.currentRevisionId!, format: 'mid', name: '破晓.mid', createdAt: '2026-11-01', sha256: 'fixture', path: '/fixture/demo.mid' };
      return artifact;
    }
    if (method === 'exports.saveAs') return true;
    if (method === 'runs.events') return [];
    throw new Error(`Unexpected welcome UI request: ${method}`);
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: {
    invoke,
    subscribe: (listener: (event: AppEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    onBeforeClose: (handler: () => Promise<void>) => { beforeClose = handler; return () => { beforeClose = undefined; }; },
  } });
  return invoke;
}
async function mount() { await act(async () => root.render(<App />)); }
async function click(name: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === name || item.getAttribute('aria-label') === name);
  expect(button, name).toBeDefined();
  await act(async () => button!.click());
}
beforeEach(() => {
  library = []; demo = example(); failWelcome = false; directoryError = undefined; listeners.clear(); localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it('opens a selectable example on the first empty-library startup without prompting for an API', async () => {
  const invoke = installBridge(); await mount();
  expect(invoke).toHaveBeenCalledWith('projects.welcome', undefined);
  expect(container.querySelector('.om-project-heading h1')?.textContent).toBe('Daybreak');
  expect(document.title).toBe('Daybreak — OpenMusic');
  expect(container.querySelector('.om-demo-banner')?.getAttribute('aria-label')).toBe('Example score tips');
  expect(container.querySelector<HTMLElement>('.om-chat')?.hidden).toBe(true);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(invoke.mock.calls.some(([method]) => method === 'runs.create' || method === 'providers.test')).toBe(false);
});

it('displays the localized welcome title in settings without writing the English label into the project', async () => {
  const invoke = installBridge(); await mount();
  await click('Project settings');
  const field = Array.from(document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')).find(input => input.value === 'Daybreak');
  expect(field).toBeDefined();
  await act(async () => field!.form!.requestSubmit());
  expect(invoke).toHaveBeenCalledWith('projects.update', { projectId: demo.project.id, constraints: demo.project.constraints });
  expect(demo.project.title).toBe('破晓');
});

it('opens a legacy example directly from the sidebar under its localized title and saves its brief without renaming it', async () => {
  const legacyTitle = '破晓脉冲 / Daybreak Drive';
  demo.project.title = legacyTitle;
  library = [demo.project, { ...existing, title: legacyTitle }];
  const invoke = installBridge(); await mount();
  const sidebar = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-nav-project'));
  expect(sidebar.map(button => button.title)).toEqual(['Daybreak', legacyTitle]);
  await act(async () => sidebar[0].click());
  expect(invoke.mock.calls.some(([method]) => method === 'projects.welcome')).toBe(false);
  expect(container.querySelector('.om-project-heading h1')?.textContent).toBe('Daybreak');
  await click('Project settings');
  const brief = container.ownerDocument.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(brief, 'New practice notes');
    brief.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => brief.form!.requestSubmit());
  expect(invoke).toHaveBeenCalledWith('projects.update', { projectId: demo.project.id, constraints: 'New practice notes' });
  expect(demo.project.title).toBe(legacyTitle);
});

it('keeps user-owned names literal in the English library and workspace', async () => {
  library = [{ ...existing, title: '破晓' }];
  demo.project.title = 'My Daybreak arrangement';
  installBridge(); await mount();
  expect(container.querySelector('.om-project-card-copy strong')?.textContent).toBe('破晓');
  await click('Open the example');
  expect(container.querySelector('.om-project-heading h1')?.textContent).toBe('My Daybreak arrangement');
});

it('respects an existing conversation layout preference and remembers dismissed example tips', async () => {
  localStorage.setItem('openmusic.chat-collapsed', 'false');
  installBridge(); await mount();
  expect(container.querySelector<HTMLElement>('.om-chat')?.hidden).toBe(false);
  await click('Dismiss example tips');
  expect(container.querySelector('.om-demo-banner')).toBeNull();
  await click('Home'); await click('Open the example');
  expect(container.querySelector('.om-demo-banner')).toBeNull();
});

it('does not attempt to create an example in an unavailable project directory', async () => {
  directoryError = 'Project directory is unavailable';
  const invoke = installBridge(); await mount();
  expect(invoke.mock.calls.some(([method]) => method === 'projects.welcome')).toBe(false);
  expect(container.querySelector('.om-project-heading')).toBeNull();
  expect(container.querySelector('.om-welcome-project')?.textContent).toContain('Daybreak');
  expect(container.querySelector('.om-welcome-project')?.textContent).toContain('bass-driven five-piece band · 144 BPM · about 100 seconds');
  expect(container.textContent).toContain('Project directory is unavailable');
});

it('leads straight from the directory error to its settings and keeps model settings available', async () => {
  directoryError = 'Project directory is unavailable';
  installBridge();
  await mount();
  expect(container.querySelector<HTMLButtonElement>('.om-api-status')?.disabled).toBe(false);
  await click('Choose projects folder');
  expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('General');
  expect(document.querySelector('.om-settings-directory [role="alert"]')?.textContent).toBe(directoryError);
  await click('Choose directory');
  expect(document.querySelector('.om-settings-directory [role="alert"]')).toBeNull();
  expect(document.querySelector('.om-general-settings [role="status"]')?.textContent).toBe('The projects directory is available again.');
  await click('Close settings');
  expect(container.textContent).not.toContain(directoryError);
  expect(container.querySelector<HTMLButtonElement>('.om-welcome-project button')?.disabled).toBe(false);
});

it('keeps existing libraries on Home and opens the example only through the explicit entry', async () => {
  library = [existing];
  const invoke = installBridge(); await mount();
  expect(invoke.mock.calls.some(([method]) => method === 'projects.welcome')).toBe(false);
  expect(container.querySelector('.om-project-heading')).toBeNull();
  await click('Open the example');
  expect(invoke).toHaveBeenCalledWith('projects.welcome', { explicit: true });
  expect(container.querySelector('.om-project-heading h1')?.textContent).toBe('Daybreak');
  expect(library.some(project => project.id === existing.id)).toBe(true);
});

it('falls back to Home after a welcome failure and retries from its explicit entry', async () => {
  failWelcome = true;
  const invoke = installBridge(); await mount();
  expect(container.querySelector('.om-project-heading')).toBeNull();
  expect(container.textContent).toContain('Example could not be saved');
  failWelcome = false; await click('Open the example');
  expect(invoke).toHaveBeenCalledWith('projects.welcome', { explicit: true });
  expect(container.querySelector('.om-project-heading h1')?.textContent).toBe('Daybreak');
});

it('attaches a selected demo passage and exports the original saved score without model configuration', async () => {
  const original = structuredClone(demo.revisions[0]!);
  const invoke = installBridge(); await mount();
  await click('Select measures 1–2');
  expect(container.querySelector('.om-context-toolbar')?.textContent).toContain('Bass · 1–2 measures');
  expect(container.querySelector('.om-composer .om-context-attachments')).toBeNull();
  expect(container.querySelector<HTMLElement>('.om-chat')?.hidden).toBe(true);
  await click('Add to conversation');
  expect(container.querySelector<HTMLElement>('.om-chat')?.hidden).toBe(false);
  expect(container.querySelector('.om-composer .om-context-attachments')?.textContent).toContain('Bass · 1–2 measures');
  await act(async () => beforeClose!());
  expect(invoke).toHaveBeenCalledWith('drafts.save', expect.objectContaining({ projectId: 'welcome', draft: expect.objectContaining({ context: [expect.objectContaining({ revisionId: 'welcome-initial', label: 'Bass', startMeasure: 1, endMeasure: 2 })] }) }));
  expect(demo.revisions).toEqual([original]);
  expect(demo.project.currentRevisionId).toBe('welcome-initial');
  await click('Export');
  const midi = [...document.querySelectorAll<HTMLButtonElement>('.om-export-grid button')].find(button => button.textContent?.includes('MIDI'))!;
  await act(async () => midi.click());
  expect(invoke).toHaveBeenCalledWith('exports.create', expect.objectContaining({ revisionId: 'welcome-initial', format: 'mid' }));
  expect(invoke).toHaveBeenCalledWith('exports.saveAs', { projectId: 'welcome', artifactId: 'demo-midi' });
  expect(invoke.mock.calls.some(([method]) => method === 'runs.create' || method === 'providers.test' || method === 'revisions.save')).toBe(false);
});

it('shows an updated built-in arrangement as a reviewable candidate while keeping the edited score current', async () => {
  library = [existing];
  const current = demo.revisions[0];
  current.song.title = 'My edited example';
  demo.revisions.push({ ...current, id: 'new-demo-arrangement', parentId: current.id, status: 'candidate', source: 'manual', hash: 'new-arrangement', song: { ...current.song, title: 'Updated built-in arrangement' }, summary: '内置示范曲新版编配 · Updated built-in arrangement · Preview before applying; your edits are kept' });
  const invoke = installBridge(); await mount();
  await click('Open the example');
  expect(container.querySelector('.om-workspace-next')?.textContent).toContain('1 candidate ready');
  expect(container.querySelector('.om-candidate-banner')).toBeNull();
  expect(demo.project.currentRevisionId).toBe(current.id);
  await click('Review latest candidate');
  expect(container.querySelector('.om-candidate-banner')?.textContent).toContain('Updated built-in arrangement');
  expect(container.querySelector('.om-preview-slot')).not.toBeNull();
  expect(invoke.mock.calls.some(([method]) => method === 'revisions.adopt' || method === 'runs.create')).toBe(false);
  expect(demo.revisions[0].song.title).toBe('My edited example');
});

it('reads the project library only once per live change and skips refresh on an empty replay', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const invoke = installBridge();
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    invoke.mockClear();
    const change: AppEvent = { seq: 1, type: 'project', projectId: demo.project.id, payload: demo.project };
    await act(async () => {
      listeners.forEach(listener => listener(change));
      await vi.advanceTimersByTimeAsync(300);
    });
    const requests = () => invoke.mock.calls.map(([method]) => method);
    expect(requests().sort()).toEqual(['projects.list', 'projects.open']);
    invoke.mockClear();
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(requests()).toEqual(['runs.events']);
    expect(invoke).toHaveBeenCalledWith('runs.events', { after: 1 });
    invoke.mockClear();
    invoke.mockResolvedValueOnce([{ ...change, seq: 2 }]);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(requests().sort()).toEqual(['projects.list', 'projects.open', 'runs.events']);

    // A live notification for a different project must not acknowledge a gap.
    invoke.mockClear();
    const unrelated: AppEvent = { ...change, seq: 4, type: 'run', projectId: 'other' };
    await act(async () => { listeners.forEach(listener => listener(unrelated)); });
    invoke.mockResolvedValueOnce([{ ...change, seq: 3 }, unrelated]);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(invoke).toHaveBeenCalledWith('runs.events', { after: 2 });
    expect(requests().sort()).toEqual(['projects.list', 'projects.open', 'runs.events']);
    invoke.mockClear();
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(invoke).toHaveBeenCalledWith('runs.events', { after: 4 });
    expect(requests()).toEqual(['runs.events']);
  } finally { vi.useRealTimers(); }
});
