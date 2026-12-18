// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Home } from '../apps/desktop/src/renderer/Home';
import { NewProjectDialog } from '../apps/desktop/src/renderer/NewProjectDialog';
import { HOME_SESSION_KEY, projectNameHints, readHomeSession, selectHomeProjects, suggestedCopyTitle } from '../apps/desktop/src/renderer/home-library';
import type { Project } from '../apps/desktop/src/shared/contracts';

let container: HTMLDivElement;
let root: Root;
let scrollDescriptor: PropertyDescriptor | undefined;
const onStart = vi.fn();
const onOpen = vi.fn();
const onImport = vi.fn();
const t = (_zh: string, en: string) => en;
const project = (id: string, overrides: Partial<Project> = {}): Project => ({ id, title: `Piece ${id}`, constraints: 'Warm piano', directory: `/projects/${id}`, template: 'piano', createdAt: '2026-10-23T00:00:00Z', updatedAt: '2026-10-23T00:00:00Z', ...overrides });
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  scrollDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  sessionStorage.clear(); onStart.mockReset(); onOpen.mockReset(); onImport.mockReset();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  if (scrollDescriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
async function mount(props: Partial<ComponentProps<typeof Home>> = {}) {
  await act(async () => root.render(<Home projects={[]} profiles={[]} settings={{ projectsDirectory: '/projects', theme: 'light', language: 'en' }} busy={false} t={t} onStart={onStart} onOpen={onOpen} onImport={onImport} onSettings={vi.fn()} {...props} />));
}
async function remount(props: Partial<ComponentProps<typeof Home>> = {}) {
  await act(async () => root.unmount()); root = createRoot(container); await mount(props);
}
async function click(element: Element | null | undefined) { expect(element).toBeTruthy(); await act(async () => (element as HTMLElement).click()); }
async function input(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(element: Element, key: string) {
  await act(async () => element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
const button = (label: string, scope: ParentNode = container) => Array.from(scope.querySelectorAll('button')).find(element => element.textContent === label);
const cards = () => Array.from(container.querySelectorAll<HTMLElement>('.om-project-card')).map(element => element.dataset.projectId);

it('restores an unsent home idea with the default band after visiting a project', async () => {
  await mount();
  await input(container.querySelector('textarea')!, '  Save my warm melody  ');
  expect(container.querySelector('.om-instrument-picker')).toBeNull();
  await remount();
  expect(container.querySelector('textarea')?.value).toBe('  Save my warm melody  ');
  expect(container.querySelector('.om-home-ensemble')?.textContent).toContain('Choose instruments and style in the music assistant');
  await click(button('Start creating'));
  expect(onStart).toHaveBeenCalledExactlyOnceWith('band', 'Save my warm melody');
});

it('clears a saved home idea with one undo and drops stale undo after editing', async () => {
  await mount(); await input(container.querySelector('textarea')!, 'Original melody');
  await click(button('Clear idea'));
  expect(container.querySelector('textarea')?.value).toBe('');
  expect(JSON.parse(sessionStorage.getItem(HOME_SESSION_KEY)!).brief).toBe('');
  await click(button('Undo'));
  expect(container.querySelector('textarea')?.value).toBe('Original melody');
  await click(button('Clear idea'));
  await input(container.querySelector('textarea')!, 'A new melody');
  expect(button('Undo')).toBeUndefined();
});

it('opens the most recently updated project independently of current filters', async () => {
  const source = [project('old'), project('new', { template: 'band', updatedAt: '2026-10-29T00:00:00Z' })];
  await mount({ projects: source });
  await click(button('Piano', container.querySelector('.om-library-filters')!));
  expect(cards()).toEqual(['old']);
  await click(button('Continue creating'));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(source[1]);
  await mount({ projects: source, busy: true });
  expect(button('Continue creating')?.disabled).toBe(true);
});

it('keeps long briefs searchable without announcing the entire draft on every row', async () => {
  const constraints = 'Piano\n' + '🎶'.repeat(700) + ' finale';
  await mount({ projects: [project('solo', { constraints })] });
  await input(container.querySelector('.om-project-search input')!, 'finale');
  const card = container.querySelector('.om-project-card')!;
  const label = card.getAttribute('aria-label')!;
  expect(label).toContain('Piano 🎶');
  expect(label).not.toContain('finale');
  expect(label).not.toContain('\uFFFD');
  expect(label).toContain(card.querySelector('time')!.textContent);
  expect(card.querySelector('small')?.title).toBe(constraints);
});

it('distinguishes normalized duplicate names while keeping their full directories accessible', async () => {
  const source = [project('one', { title: 'Rain', directory: '/albums/one' }), project('two', { title: 'Ｒａｉｎ', directory: '/albums/two' })];
  await mount({ projects: source });
  const locations = Array.from(container.querySelectorAll('.om-project-location'));
  expect(locations.map(element => element.getAttribute('title'))).toEqual(['/albums/one', '/albums/two']);
  expect(new Set(locations.map(element => element.textContent)).size).toBe(2);
  expect(locations[0].textContent).not.toContain('/albums');
  expect(container.querySelector('[data-project-id="two"]')?.getAttribute('aria-label')).toContain('/albums/two');
  await click(container.querySelector('[data-project-id="two"]'));
  expect(onOpen).toHaveBeenCalledWith(source[1]);
});

it('keeps source labels stable when same-name imports move and numbers repeated copies', () => {
  const source = [
    project('a', { title: 'Rain', builtinDemo: 'demo' }),
    project('b', { title: 'rain', origin: 'gp' }),
    project('c', { title: 'Rain', origin: 'json' }),
    project('d', { title: 'Rain', origin: 'json' }),
    project('e', { title: 'RAIN COPY' }),
  ];
  const hints = projectNameHints(source, 'en');
  expect(hints.get('a')?.short).toContain('Demo');
  expect(hints.get('b')?.short).toContain('Guitar Pro');
  expect(hints.get('c')?.short).toContain('JSON');
  expect(hints.get('d')?.short).toContain('JSON #2');
  expect(hints.has('e')).toBe(false);
  expect(projectNameHints([...source].reverse(), 'en')).toEqual(hints);
  expect(suggestedCopyTitle(source[0], source, 'en')).toBe('Rain copy 2');
  const long = project('long', { title: '歌'.repeat(156) + '🎹🎹' });
  const title = suggestedCopyTitle(long, [long], 'zh-CN');
  expect(title.length).toBeLessThanOrEqual(160);
  expect(title).toBe('歌'.repeat(156) + ' 副本');
});

it('restores library query, instrument and sort after returning from a project', async () => {
  const source = [project('10'), project('2'), project('guitar', { template: 'guitar' })];
  await mount({ projects: source });
  await input(container.querySelector<HTMLInputElement>('input[type="search"]')!, 'Piece');
  await click(button('Piano', container.querySelector('.om-library-filters')!));
  await press(container.querySelector('[aria-label="Sort projects"]')!, 'ArrowDown');
  await press(document.activeElement!, 'End'); await press(document.activeElement!, 'Enter');
  await remount({ projects: source });
  expect(container.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('Piece');
  expect(container.querySelector('.om-library-filters [aria-pressed="true"]')?.textContent).toBe('Piano');
  expect(container.querySelector('[aria-label="Sort projects"]')?.textContent).toBe('Name');
  expect(cards()).toEqual(['2', '10']);
});

it('allows oldest-created sorting even when an older piece was updated recently', async () => {
  const source = [project('new', { createdAt: '2026-10-25T00:00:00Z' }), project('old', { createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-10-29T00:00:00Z' })];
  await mount({ projects: source });
  const select = container.querySelector('[aria-label="Sort projects"]')!;
  await press(select, 'ArrowDown');
  await press(document.activeElement!, 'Home'); await press(document.activeElement!, 'ArrowDown'); await press(document.activeElement!, 'Enter');
  expect(select.textContent).toBe('Oldest created'); expect(cards()).toEqual(['old', 'new']);
});

it('exposes instrument totals and removes only the chosen filter', async () => {
  await mount({ projects: [project('piano'), project('band', { template: 'band', constraints: 'Bass' })] });
  expect(container.querySelector('.om-library-filters [aria-label="Band (1)"]')?.getAttribute('data-count')).toBe('1');
  expect(container.querySelector('.om-library-filters [aria-label="Guitar (0)"]')?.getAttribute('data-count')).toBe('0');
  await click(button('Band', container.querySelector('.om-library-filters')!));
  await input(container.querySelector<HTMLInputElement>('input[type="search"]')!, 'piano');
  expect(cards()).toEqual([]);
  await click(container.querySelector('[aria-label="Remove ensemble filter"]'));
  expect(container.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('piano');
  expect(cards()).toEqual(['piano']);
  await click(container.querySelector('[aria-label="Remove search: piano"]'));
  expect(container.querySelector('.om-active-filters')).toBeNull();
});

it('searches local directory paths without changing project metadata', () => {
  const source = [project('a', { directory: '/Music/First Album' }), project('b', { directory: '/Music/Second Album' })];
  expect(selectHomeProjects(source, 'second album', 'all', 'recent', 'en').map(item => item.id)).toEqual(['b']);
  expect(source[1].directory).toBe('/Music/Second Album');
});

it('gives a local import route with supported formats before configuring AI', async () => {
  await mount();
  const formats = container.querySelector('.om-home-import-help')?.textContent;
  for (const name of ['JSON', 'Guitar Pro', 'YuE2 ABC']) expect(formats).toContain(name);
  expect(formats).toContain('browse, play and export locally');
  await click(button('Import score'));
  expect(onImport).toHaveBeenCalledOnce(); expect(onStart).not.toHaveBeenCalled();
});

it('appends an editable creative outline without replacing the original brief', async () => {
  await mount(); await input(container.querySelector('textarea')!, 'My melody');
  await click(button('Add a brief outline'));
  expect(container.querySelector('textarea')?.value).toBe('My melody\n\nMood:\nTempo and duration:\nStyle reference:\nPlaying difficulty:');
  expect(document.activeElement).toBe(container.querySelector('textarea'));
  expect(onStart).not.toHaveBeenCalled();
  await click(button('Undo')); expect(container.querySelector('textarea')?.value).toBe('My melody');
});

it('explains the selected template and creation-to-composer handoff without issuing AI requests', async () => {
  const onCreate = vi.fn();
  const props = { template: 'band' as const, title: '', constraints: 'x'.repeat(8001), busy: false, error: '', t, onTemplate: vi.fn(), onTitle: vi.fn(), onConstraints: vi.fn(), onClose: vi.fn(), onCreate };
  await act(async () => root.render(<NewProjectDialog {...props} />));
  expect(document.querySelector('.om-template-preview')?.textContent).toContain('lead guitar, rhythm guitar, bass and drums');
  expect(document.querySelector('.om-create-next')?.textContent).toContain('blank score');
  expect(document.querySelector('.om-create-next')?.textContent).toContain('The full brief is saved with the project');
  expect(onCreate).not.toHaveBeenCalled();
  await click(Array.from(document.querySelectorAll('button')).find(element => element.textContent === 'Create project'));
  expect(onCreate).toHaveBeenCalledOnce();
  await act(async () => root.render(<NewProjectDialog {...props} error="Could not save" />));
  const form = document.querySelector('.om-create-dialog form')!;
  expect(form.querySelector('.om-create-scroll [role="status"]')).toBeTruthy();
  expect(form.querySelector(':scope > [role="alert"]')?.textContent).toContain('Could not save');
  expect(form.querySelector(':scope > .om-form-actions button[type="submit"]')).toBeTruthy();
});

it('validates stale session state and keeps creation usable when storage is unavailable', async () => {
  sessionStorage.setItem(HOME_SESSION_KEY, JSON.stringify({ version: 1, instrument: 'invalid', filter: 'old', sort: 'random', visibleCount: -5, brief: 'Recover me' }));
  expect(readHomeSession()).toMatchObject({ instrument: 'band', filter: 'all', sort: 'recent', visibleCount: 12, brief: 'Recover me' });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Unavailable'); });
  await mount();
  expect(container.querySelector('.om-home-draft-actions')?.textContent).toContain('Session storage is unavailable');
  await click(button('Start creating'));
  expect(onStart).toHaveBeenCalledWith('band', 'Recover me');
});
