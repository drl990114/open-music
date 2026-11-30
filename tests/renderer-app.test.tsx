// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { AppEvent, AppSettings, Project } from '../apps/desktop/src/shared/contracts';
import { App } from '../apps/desktop/src/renderer/App';

it('refreshes the home library after a project is imported by the native menu', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const listeners = new Set<(event: AppEvent) => void>();
  let projects: Project[] = [];
  const invoke = vi.fn(async (method: string) => {
    if (method === 'projects.list') return projects;
    if (method === 'providers.list') return [];
    if (method === 'settings.get') return { projectsDirectory: '/projects', theme: 'light', language: 'en' };
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, onBeforeClose: () => () => {}, subscribe: (callback: (event: AppEvent) => void) => { listeners.add(callback); return () => listeners.delete(callback); } } });
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<App />));
    expect(container.querySelector('.om-home')).not.toBeNull();
    expect(container.querySelector('.om-api-status')?.textContent).toContain('No model connected');
    projects = [{ id: 'native-import', title: 'Imported from menu', directory: '/projects/native-import', createdAt: '2026-10-23', updatedAt: '2026-10-23', template: 'guitar', constraints: '' }];
    await act(async () => {
      for (const listener of listeners) listener({ seq: 1, projectId: 'native-import', type: 'project', payload: {} });
      await vi.advanceTimersByTimeAsync(130);
    });
    expect(container.querySelector('.om-recent-list')?.textContent).toContain('Imported from menu');
    expect(container.querySelector('.om-project-nav')?.textContent).toContain('Imported from menu');
    expect(container.querySelector('.om-home')).not.toBeNull();
    expect(invoke.mock.calls.some(call => call[0] === 'projects.open')).toBe(false);
  } finally { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); }
});

it('carries an inspiration through project creation without starting a model request', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const invoke = vi.fn(async (method: string, input: Record<string, unknown>) => {
    if (method === 'projects.list' || method === 'providers.list') return [];
    if (method === 'settings.get') return { projectsDirectory: '/projects', theme: 'light', language: 'en' };
    if (method === 'projects.create') return { project: { id: 'new-piece', ...input, directory: '/projects/new-piece', createdAt: '2026-10-23', updatedAt: '2026-10-23' }, revisions: [], messages: [], runs: [], artifacts: [] };
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, onBeforeClose: () => () => {}, subscribe: () => () => {} } });
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<App />));
    await act(async () => container.querySelector<HTMLButtonElement>('.om-idea-guitar')!.click());
    const brief = container.querySelector('textarea')!.value;
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Collapse sidebar"]')!.click());
    expect(container.querySelector('.om-sidebar-collapsed')).not.toBeNull();
    expect(container.querySelector('textarea')!.value).toBe(brief);
    await act(async () => container.querySelector('form.om-home-composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const dialog = document.querySelector('[role=dialog]')!;
    expect(dialog.querySelector('textarea')!.value).toBe(brief);
    expect(dialog.querySelector('[role=combobox]')).toBeNull();
    expect(dialog.querySelector('.om-template-preview')?.textContent).toContain('lead guitar, rhythm guitar, bass and drums');
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(invoke).toHaveBeenCalledWith('projects.create', expect.objectContaining({ template: 'band', constraints: brief }));
    expect(container.querySelector<HTMLTextAreaElement>('.om-composer textarea')!.value).toBe(brief);
    expect(container.querySelector('[aria-label="Creation mode"]')?.textContent).toContain('Compose');
    expect(container.querySelector('[aria-label="Music style"]')).not.toBeNull();
    expect(container.querySelector('.om-generation-instruments summary')?.textContent).toContain('Lead guitar · Rhythm guitar · Bass · Drums');
    expect(invoke.mock.calls.some(call => call[0] === 'runs.create')).toBe(false);
  } finally { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); }
});

it('switches the desktop UI language from Settings and reloads the stored choice', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const originalScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  let settings: AppSettings = { projectsDirectory: '/projects', theme: 'light', language: 'zh-CN' };
  const invoke = vi.fn(async (method: string, input?: Partial<AppSettings>) => {
    if (method === 'projects.list' || method === 'providers.list') return [];
    if (method === 'settings.update') settings = { ...settings, ...input };
    if (method === 'settings.update' || method === 'settings.get') return settings;
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, onBeforeClose: () => () => {}, subscribe: () => () => {} } });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<App />));
    expect(document.documentElement.lang).toBe('zh-CN');
    const label = (name: string) => document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sidebar-bottom [aria-label="设置"]')!.click());
    const preferences = [...document.querySelectorAll('button[role="tab"]')].find(tab => tab.textContent === '通用')!;
    await act(async () => preferences.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true })));
    await act(async () => {
      label('界面语言').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const option = [...document.querySelectorAll('[role="option"]')].find(item => item.textContent === 'English')!;
    expect(option.getAttribute('lang')).toBe('en');
    expect(document.querySelector('[role="option"][lang="zh-CN"]')?.getAttribute('aria-selected')).toBe('true');
    await act(async () => {
      option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(invoke).toHaveBeenCalledWith('settings.update', { language: 'en' });
    expect(document.documentElement.lang).toBe('en');
    expect(label('Display language').textContent).toBe('English');
    expect(label('Display language').querySelector('[lang="en"]')?.textContent).toBe('English');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Display language updated.');
    await act(async () => label('Close settings').click());
    expect(container.querySelector('[aria-label="New project"]')).not.toBeNull();
    await act(async () => root.render(null));
    await act(async () => root.render(<App />));
    expect(document.documentElement.lang).toBe('en');
    expect(container.querySelector('[aria-label="Import score"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount()); container.remove(); Element.prototype.scrollIntoView = originalScroll; vi.unstubAllGlobals();
  }
});
