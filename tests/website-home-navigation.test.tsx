// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeNavigation } from '../apps/website/src/components/home-navigation';
import { SamplePlayer } from '../apps/website/src/components/sample-player';
import { works } from '../apps/website/src/lib/works';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openMenu(index: number) {
  const button = container.querySelectorAll<HTMLButtonElement>('.nav-trigger')[index]!;
  await act(async () => button.click());
  expect(button.getAttribute('aria-expanded')).toBe('true');
  return container.querySelector<HTMLElement>('.nav-viewport .nav-panel')!;
}

describe('homepage navigation', () => {
  it.each(['zh-CN', 'en'] as const)('switches product, listening and resource destinations in %s', async locale => {
    await act(async () => root.render(<HomeNavigation locale={locale} />));
    const links = (panel: HTMLElement) => [...panel.querySelectorAll('a')].map(a => a.getAttribute('href'));
    const prefix = locale === 'en' ? '/en' : '/zh';
    expect(links(await openMenu(0))).toEqual(['#practice', '#workflow', '#workspace', '#desktop-walkthrough']);
    const listening = await openMenu(1);
    expect(links(listening)).toEqual(['#listen', ...works.map(work => prefix + '/works/' + work.slug), prefix + '/works']);
    expect(listening.querySelector('.nav-track bdi')?.textContent).toBe('GPT-6.3 Astra');
    expect(links(await openMenu(2))).toEqual(['#workflow-compare', '#models', '#faq', prefix + '/credits']);
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(container.querySelector('.nav-viewport')).toBeNull();
  });

  it('keeps the language disclosure and navigation panels mutually exclusive', async () => {
    await act(async () => root.render(<HomeNavigation locale="zh-CN" />));
    const language = container.querySelector<HTMLDetailsElement>('.header-tools > .site-language')!;
    language.open = true;
    await openMenu(0);
    expect(language.open).toBe(false);
    await act(async () => language.querySelector('summary')!.focus());
    expect(container.querySelector('.nav-viewport')).toBeNull();
  });

  it('keeps the same audio playing after the menu closes and pauses it when reopened', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { configurable: true, value: false });
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    await act(async () => root.render(<><HomeNavigation locale="zh-CN" /><SamplePlayer /></>));
    const audio = container.querySelector('audio')!;
    const control = container.querySelector<HTMLButtonElement>('#sample-play-control')!;
    const toggle = (await openMenu(1)).querySelector<HTMLButtonElement>('.nav-play')!;
    expect(toggle.form).toBe(control.form);
    expect(container.querySelector<HTMLButtonElement>('.mobile-nav .nav-play')!.form).toBe(control.form);
    await act(async () => toggle.click());
    expect(play).toHaveBeenCalledTimes(1);
    expect(control.dataset.samplePlaying).toBe('true');
    await act(async () => container.querySelector<HTMLButtonElement>('.nav-listen')!.click());
    expect(container.querySelector('.nav-viewport')).toBeNull();
    expect(control.dataset.samplePlaying).toBe('true');
    expect(audio.paused).toBe(false);
    const reopened = await openMenu(1);
    await act(async () => reopened.querySelector<HTMLButtonElement>('.nav-play')!.click());
    expect(audio.pause).toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
  });
});
