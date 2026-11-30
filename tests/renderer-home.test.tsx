// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Home } from '../apps/desktop/src/renderer/Home';
import type { Project } from '../apps/desktop/src/shared/contracts';

let container: HTMLDivElement;
let root: Root;
const onStart = vi.fn();
const onOpen = vi.fn();
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  onStart.mockReset(); onOpen.mockReset();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function mount(projects: Project[] = []) {
  await act(async () => root.render(<Home projects={projects} profiles={[]} settings={{ projectsDirectory: '/projects', theme: 'light', language: 'en' }} busy={false} t={(_zh, en) => en} onStart={onStart} onOpen={onOpen} onImport={vi.fn()} onSettings={vi.fn()} />));
}
async function click(element: Element | null) { expect(element).not.toBeNull(); await act(async () => (element as HTMLElement).click()); }
async function input(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
it('turns an inspiration into an editable brief and starts with the default band', async () => {
  await mount();
  await click(container.querySelector('.om-idea-guitar'));
  const textarea = container.querySelector('textarea')!;
  expect(textarea.value).toContain('folk band');
  expect(document.activeElement).toBe(textarea);
  expect(container.querySelector('.om-instrument-picker')).toBeNull();
  expect(onStart).not.toHaveBeenCalled();
  await input(textarea, '  My own guitar idea  ');
  await act(async () => container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onStart).toHaveBeenCalledWith('band', 'My own guitar idea');
});
it('ignores blank briefs and IME confirmation but accepts the create shortcut', async () => {
  await mount();
  const textarea = container.querySelector('textarea')!;
  await act(async () => container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onStart).not.toHaveBeenCalled();
  await input(textarea, 'A quiet melody');
  await act(async () => textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true, bubbles: true })));
  expect(onStart).not.toHaveBeenCalled();
  await act(async () => textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })));
  expect(onStart).toHaveBeenCalledWith('band', 'A quiet melody');
});
it('filters by title and brief and opens the corresponding project', async () => {
  const projects: Project[] = [
    { id: 'piano', title: 'Rain', constraints: 'Warm piano', directory: '/projects/piano', template: 'piano', createdAt: '2026-10-23', updatedAt: '2026-10-23' },
    { id: 'band', title: 'Evening groove', constraints: 'Bass and drums', directory: '/projects/band', template: 'band', createdAt: '2026-10-23', updatedAt: '2026-10-23' },
  ];
  await mount(projects);
  const search = container.querySelector<HTMLInputElement>('[aria-label="Search projects"]')!;
  await input(search, '  BASS ');
  expect(container.querySelectorAll('.om-project-card')).toHaveLength(1);
  await click(container.querySelector('.om-project-card'));
  expect(onOpen).toHaveBeenCalledWith(projects[1]);
  await input(search, 'unmatched');
  expect(container.querySelector('.om-search-empty')).not.toBeNull();
  await click(container.querySelector('.om-search-empty button'));
  expect(container.querySelectorAll('.om-project-card')).toHaveLength(2);
});
