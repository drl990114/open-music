// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageSwitch } from '../apps/website/src/components/language-switch';

describe('language links before hydration', () => {
  it.each([
    { page: 'home', locale: 'zh-CN', entry: '/' },
    { page: 'credits', locale: 'en', entry: '/credits' },
  ] as const)('offers both explicit language choices on $page and marks $locale as current', ({ page, locale, entry }) => {
    const menu = document.createElement('div');
    menu.innerHTML = renderToStaticMarkup(<LanguageSwitch page={page} locale={locale} />);
    const links = [...menu.querySelectorAll('a')];
    expect(links.map(link => link.getAttribute('href'))).toEqual([`${entry}?lang=zh-CN`, `${entry}?lang=en`]);
    expect(links.map(link => link.hreflang)).toEqual(['zh-CN', 'en']);
    expect(links.filter(link => link.getAttribute('aria-current') === 'true').map(link => link.lang)).toEqual([locale]);
  });
});

describe('language menu navigation', () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalUrl: string;

  beforeEach(async () => {
    originalUrl = window.location.href;
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<LanguageSwitch locale="zh-CN" page="credits" />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, '', originalUrl);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    { event: 'click', target: 'en', button: 0 },
    { event: 'auxclick', target: 'zh-CN', button: 1 },
    { event: 'contextmenu', target: 'en', button: 2 },
  ])('preserves the query and fragment for $event with exactly one target language', async ({ event, target, button }) => {
    window.history.replaceState(null, '', '/zh/credits?tag=one&lang=old&tag=two&lang=other#music-resources');
    const writeCookie = vi.spyOn(document, 'cookie', 'set');
    const link = container.querySelector<HTMLAnchorElement>(`a[hreflang="${target}"]`)!;
    // Stop jsdom navigation after React has handled the event at the root.
    document.addEventListener(event, e => e.preventDefault(), { once: true });
    await act(async () => link.dispatchEvent(new MouseEvent(event, { button, bubbles: true, cancelable: true })));
    const destination = new URL(link.href);
    expect(destination.pathname).toBe('/credits');
    expect(destination.searchParams.getAll('lang')).toEqual([target]);
    expect(destination.searchParams.getAll('tag')).toEqual(['one', 'two']);
    expect(destination.hash).toBe('#music-resources');
    expect(writeCookie).not.toHaveBeenCalled();
  });

  it('opens on an arrow key and restores focus to the trigger on Escape', async () => {
    const menu = container.querySelector('details')!;
    const trigger = container.querySelector('summary')!;
    trigger.focus();
    await act(async () => trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(menu.open).toBe(true);
    const firstOption = menu.querySelector('a')!;
    expect(document.activeElement).toBe(firstOption);
    await act(async () => firstOption.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it.each([
    ['', '#models'],
    ['#practice', '#models'],
    ['#model-route-song', '#model-route-song'],
  ])('keeps the chapter being read after manually scrolling with fragment "%s"', async (oldFragment, destination) => {
    window.history.replaceState(null, '', '/zh?ref=reader' + oldFragment);
    await act(() => root.render(<>
      <LanguageSwitch locale="zh-CN" page="home" />
      <main><section id="practice" /><section id="models" data-home-current-chapter=""><article id="model-route-song" /></section></main>
    </>));
    const link = container.querySelector<HTMLAnchorElement>('[hreflang="en"]')!;
    await act(() => { link.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
    const url = new URL(link.href);
    expect(url.searchParams.get('ref')).toBe('reader');
    expect(url.hash).toBe(destination);
  });
});
