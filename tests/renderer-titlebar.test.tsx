// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppEvent, AppWindowState } from '../apps/desktop/src/shared/contracts';
import { Titlebar } from '../apps/desktop/src/renderer/Titlebar';

afterEach(() => vi.unstubAllGlobals());

function mountTitlebar(initial: AppWindowState | Promise<AppWindowState>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let listener: (event: AppEvent) => void = () => {};
  const unsubscribe = vi.fn();
  const invoke = vi.fn(async () => initial);
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, subscribe: (callback: typeof listener) => { listener = callback; return unsubscribe; } } });
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  return { container, root, invoke, unsubscribe, emit: (state: AppWindowState) => listener({ seq: 0, type: 'window', payload: state }), clean: async () => { await act(async () => root.unmount()); container.remove(); } };
}

it('uses native traffic-light space only for a windowed Mac and dims an inactive title', async () => {
  const state: AppWindowState = { platform: 'darwin', focused: true, fullScreen: false, maximized: false };
  const fixture = mountTitlebar(state);
  try {
    await act(async () => fixture.root.render(<Titlebar title="October breeze" subtitle="OpenMusic" language="en" />));
    const header = fixture.container.querySelector('header')!;
    const content = fixture.container.querySelector('.om-titlebar-content')!;
    expect(fixture.invoke).toHaveBeenCalledWith('window.getState', undefined);
    expect(header.getAttribute('aria-label')).toBe('Window title bar');
    expect(header.textContent).toBe('October breeze/OpenMusic');
    expect(content.classList.contains('pl-[90px]')).toBe(true);
    expect(fixture.container.querySelector('button')).toBeNull();
    await act(async () => fixture.emit({ ...state, focused: false, fullScreen: true }));
    expect(header.dataset.focused).toBe('false');
    expect(header.dataset.fullscreen).toBe('true');
    expect(content.classList.contains('pl-[90px]')).toBe(false);
    expect(content.classList.contains('text-[var(--muted)]')).toBe(true);
  } finally { await fixture.clean(); }
  expect(fixture.unsubscribe).toHaveBeenCalledOnce();
});

it('respects the system overlay safe area on Windows instead of reserving Mac controls', async () => {
  const state: AppWindowState = { platform: 'win32', focused: true, fullScreen: false, maximized: true };
  const fixture = mountTitlebar(state);
  try {
    await act(async () => fixture.root.render(<Titlebar />));
    const content = fixture.container.querySelector<HTMLElement>('.om-titlebar-content')!;
    expect(content.classList.contains('ml-[env(titlebar-area-x,0px)]')).toBe(true);
    expect(content.classList.contains('w-[env(titlebar-area-width,100%)]')).toBe(true);
    expect(content.classList.contains('pl-[90px]')).toBe(false);
    await act(async () => fixture.emit({ ...state, fullScreen: true }));
    expect(content.classList.contains('ml-[env(titlebar-area-x,0px)]')).toBe(false);
    expect(content.classList.contains('w-full')).toBe(true);
  } finally { await fixture.clean(); }
});

it('does not replace a newer native event with a delayed initial IPC response', async () => {
  let resolve!: (state: AppWindowState) => void;
  const fixture = mountTitlebar(new Promise(value => { resolve = value; }));
  const state: AppWindowState = { platform: 'darwin', focused: true, fullScreen: false, maximized: false };
  try {
    await act(async () => fixture.root.render(<Titlebar />));
    await act(async () => fixture.emit({ ...state, fullScreen: true }));
    await act(async () => resolve(state));
    expect(fixture.container.querySelector('header')!.dataset.fullscreen).toBe('true');
  } finally { await fixture.clean(); }
});
