// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeMotion } from '../apps/website/src/components/home-motion';

class MockIntersectionObserver implements IntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  readonly root = null;
  readonly rootMargin: string;
  readonly thresholds = [0];
  readonly observed = new Set<Element>();
  readonly observe = vi.fn((target: Element) => this.observed.add(target));
  readonly unobserve = vi.fn((target: Element) => this.observed.delete(target));
  readonly disconnect = vi.fn(() => this.observed.clear());

  constructor(private readonly callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.rootMargin = options?.rootMargin ?? '0px';
    MockIntersectionObserver.instances.push(this);
  }

  takeRecords() { return []; }

  intersect(target: Element, isIntersecting: boolean, intersectionRatio = isIntersecting ? 1 : 0) {
    if (!this.observed.has(target)) return;
    const bounds = target.getBoundingClientRect();
    this.callback([{
      target,
      isIntersecting,
      intersectionRatio,
      boundingClientRect: bounds,
      intersectionRect: bounds,
      rootBounds: null,
      time: 0,
    }], this);
  }
}

let root: Root;
let container: HTMLDivElement;
let hidden: boolean;
let reduced: boolean;
let preference: MediaQueryList;
let animateDescriptor: PropertyDescriptor | undefined;
let animation: { cancel: ReturnType<typeof vi.fn>; onfinish: (() => void) | null };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  reduced = false;
  preference = Object.assign(new EventTarget(), { onchange: null }) as MediaQueryList;
  Object.defineProperty(preference, 'matches', { get: () => reduced });
  vi.stubGlobal('matchMedia', vi.fn(() => preference));

  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(0, Number((this as HTMLElement).dataset.top ?? 0), 240, 120);
  });
  animateDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
  animation = { cancel: vi.fn(), onfinish: null };
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: vi.fn(() => animation) });

  MockIntersectionObserver.instances = [];
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  if (animateDescriptor) Object.defineProperty(Element.prototype, 'animate', animateDescriptor);
  else Reflect.deleteProperty(Element.prototype, 'animate');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderHome(children: ReactNode) {
  await act(async () => root.render(<HomeMotion>{children}</HomeMotion>));
}

function observerFor(scene: Element) {
  const observer = MockIntersectionObserver.instances.find(candidate => candidate.observed.has(scene));
  expect(observer).toBeDefined();
  return observer!;
}

describe('website entrance motion', () => {
  it('preserves HTML on hydration and animates only newly visible below-fold elements once', async () => {
    await renderHome(<>
      <h1 data-reveal="0">让灵感，谱成音乐。</h1>
      <section data-reveal="900" data-top={window.innerHeight + 320}>下一段内容</section>
    </>);
    const heading = container.querySelector('h1')!;
    const section = container.querySelector('section')!;
    expect(MockIntersectionObserver.instances.some(observer => observer.observed.has(heading))).toBe(false);
    expect(section.style.opacity).toBe('');
    expect(Element.prototype.animate).not.toHaveBeenCalled();
    const observer = observerFor(section);
    observer.intersect(section, false);
    expect(Element.prototype.animate).not.toHaveBeenCalled();
    observer.intersect(section, true);
    expect(Element.prototype.animate).toHaveBeenCalledWith(
      [{ opacity: .58, transform: 'translateY(18px)' }, { opacity: 1, transform: 'translateY(0)' }],
      expect.objectContaining({ delay: 120, duration: 480 }),
    );
    expect(observer.observed.has(section)).toBe(false);
    observer.intersect(section, true);
    expect(Element.prototype.animate).toHaveBeenCalledOnce();

    await renderHome(<>
      <h1 data-reveal="0">让灵感，谱成音乐。</h1>
      <section data-reveal="900" data-top={window.innerHeight + 320}>下一段更新内容</section>
    </>);
    expect(container.querySelector('section')).toBe(section);
    expect(MockIntersectionObserver.instances.some(candidate => candidate.observed.has(section))).toBe(false);
  });

  it('fades interactive surfaces in place and clears the fade on pointer interaction', async () => {
    await renderHome(<section data-reveal="-60" data-top={window.innerHeight + 200}><button>播放</button></section>);
    const section = container.querySelector('section')!;
    observerFor(section).intersect(section, true);
    expect(Element.prototype.animate).toHaveBeenCalledWith(
      [{ opacity: .72 }, { opacity: 1 }],
      expect.objectContaining({ delay: 0 }),
    );
    container.querySelector('button')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(animation.cancel).toHaveBeenCalledOnce();
  });

  it('skips the reveal when the keyboard has already reached its controls', async () => {
    await renderHome(<section data-reveal="0" data-top={window.innerHeight + 10}><button>下载曲谱</button></section>);
    const section = container.querySelector('section')!;
    container.querySelector('button')!.focus();
    observerFor(section).intersect(section, true);
    expect(Element.prototype.animate).not.toHaveBeenCalled();
  });

  it.each(['hidden', 'reduced'] as const)('clears active motion when the page becomes %s', async reason => {
    await renderHome(<section data-reveal="0" data-top={window.innerHeight + 10}>继续创作</section>);
    const section = container.querySelector('section')!;
    observerFor(section).intersect(section, true);
    expect(Element.prototype.animate).toHaveBeenCalledOnce();

    if (reason === 'hidden') {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    } else {
      reduced = true;
      preference.dispatchEvent(new Event('change'));
    }
    expect(animation.cancel).toHaveBeenCalledOnce();
    expect(section.textContent).toBe('继续创作');
    await act(async () => root.render(null));
    expect(animation.cancel).toHaveBeenCalledOnce();
  });

  it('never starts motion for a reduced-motion visitor', async () => {
    reduced = true;
    await renderHome(<section data-reveal="0" data-top={window.innerHeight + 10}>静态页面</section>);
    const section = container.querySelector('section')!;
    observerFor(section).intersect(section, true);
    expect(Element.prototype.animate).not.toHaveBeenCalled();
    expect(section.textContent).toBe('静态页面');
  });

  it('leaves server-rendered content intact when viewport observation is unavailable', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    await renderHome(<main><h1 data-hero-enter="0">OpenMusic</h1><a href="#listen">先听一首</a></main>);
    expect(container.querySelector('h1')?.textContent).toBe('OpenMusic');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('#listen');
    expect(Element.prototype.animate).not.toHaveBeenCalled();
  });

  it('updates active navigation independently of reduced motion and releases the observer', async () => {
    reduced = true;
    await renderHome(<>
      <nav className="main-nav"><a href="#workflow">如何创作</a><a href="#listen">试听</a></nav>
      <main><section id="hero">首页</section><section id="workflow">创作流程</section><section id="listen">示范曲</section></main>
    </>);
    const workflow = container.querySelector('#workflow')!;
    const listen = container.querySelector('#listen')!;
    const links = container.querySelectorAll('.main-nav a');
    const observer = observerFor(workflow);
    const readingLine = Math.round(window.innerHeight * .34);
    expect(observer.rootMargin).toBe(`-${readingLine}px 0px -${window.innerHeight - readingLine - 2}px 0px`);

    observer.intersect(workflow, true);
    expect(workflow.hasAttribute('data-home-current-chapter')).toBe(true);
    expect(links[0].getAttribute('aria-current')).toBe('location');
    expect(links[1].hasAttribute('aria-current')).toBe(false);
    observer.intersect(listen, true);
    expect(workflow.hasAttribute('data-home-current-chapter')).toBe(false);
    expect(listen.hasAttribute('data-home-current-chapter')).toBe(true);
    observer.intersect(workflow, false);
    expect(links[0].hasAttribute('aria-current')).toBe(false);
    expect(links[1].getAttribute('aria-current')).toBe('location');
    observer.intersect(listen, false);
    expect(links[1].hasAttribute('aria-current')).toBe(false);

    await act(async () => root.render(null));
    expect(observer.disconnect).toHaveBeenCalledOnce();
  });

  it('activates the last chapter when the footer is nearly fully visible', async () => {
    await renderHome(<>
      <nav className="main-nav"><a href="#faq">常见问题</a></nav>
      <main><section id="faq">常见问题</section></main>
      <footer className="site-footer">页脚</footer>
    </>);
    const link = container.querySelector('.main-nav a')!;
    const footer = container.querySelector('footer')!;
    const observer = observerFor(footer);
    observer.intersect(footer, true, .96);
    expect(link.getAttribute('aria-current')).toBe('location');
    observer.intersect(footer, true, .5);
    expect(link.hasAttribute('aria-current')).toBe(false);
  });

  it('uses the native scroll timeline without subscribing to frame updates when supported', async () => {
    vi.stubGlobal('CSS', { supports: (feature: string) => feature === 'animation-timeline: scroll(root block)' });
    const request = vi.fn();
    vi.stubGlobal('requestAnimationFrame', request);
    await renderHome(<header className="site-header">OpenMusic</header>);
    window.dispatchEvent(new Event('scroll'));
    expect(request).not.toHaveBeenCalled();
    expect(container.querySelector('header')!.style.getPropertyValue('--home-scroll-progress')).toBe('');
  });

  it('selects the linked model on entry, history changes and repeated visits to the same fragment', async () => {
    const originalUrl = window.location.href;
    try {
      window.history.replaceState(null, '', '#model-route-song');
      await renderHome(<>
        <a href="#models" data-model-route="model-route-score">LLM</a>
        <input type="radio" name="model-route" id="model-route-score" defaultChecked />
        <input type="radio" name="model-route" id="model-route-song" />
      </>);
      const score = container.querySelector<HTMLInputElement>('#model-route-score')!;
      const song = container.querySelector<HTMLInputElement>('#model-route-song')!;
      expect(container.querySelector('a')!.getAttribute('href')).toBe('#model-route-score');
      expect(song.checked).toBe(true);

      window.history.replaceState(null, '', '#model-route-score');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      expect(score.checked).toBe(true);

      song.click();
      expect(window.location.hash).toBe('#model-route-song');

      window.history.replaceState(null, '', '#model-route-score');
      container.querySelector('a')!.click();
      expect(score.checked).toBe(true);
    } finally {
      window.history.replaceState(null, '', originalUrl);
    }
  });

  it('only opts into smooth anchors for pointer navigation within the page', async () => {
    await renderHome(<a href="#models">Models</a>);
    const home = container.querySelector('.homepage')!;
    const link = container.querySelector('a')!;
    expect(home.hasAttribute('data-smooth-anchors')).toBe(false);
    await act(async () => { link.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); });
    expect(home.hasAttribute('data-smooth-anchors')).toBe(true);
    await act(async () => { link.click(); });
    expect(home.hasAttribute('data-smooth-anchors')).toBe(false);
  });

  it('tracks page progress in one frame and clears it on reduced motion', async () => {
    const pending = new Map<number, FrameRequestCallback>();
    let frame = 0;
    const request = vi.fn((callback: FrameRequestCallback) => {
      pending.set(++frame, callback);
      return frame;
    });
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
    const runFrame = () => {
      const scheduled = [...pending.values()];
      pending.clear();
      scheduled.forEach(callback => callback(0));
    };
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(window.innerHeight + 800);
    await renderHome(<header className="site-header">OpenMusic</header>);
    const header = container.querySelector('header')!;
    runFrame();
    expect(header.style.getPropertyValue('--home-scroll-progress')).toBe('0');

    document.documentElement.scrollTop = 400;
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('scroll'));
    expect(request).toHaveBeenCalledTimes(2);
    runFrame();
    expect(header.style.getPropertyValue('--home-scroll-progress')).toBe('0.5');

    window.dispatchEvent(new Event('scroll'));
    reduced = true;
    preference.dispatchEvent(new Event('change'));
    expect(pending.size).toBe(0);
    expect(header.style.getPropertyValue('--home-scroll-progress')).toBe('');
    window.dispatchEvent(new Event('scroll'));
    expect(request).toHaveBeenCalledTimes(3);
    document.documentElement.scrollTop = 0;
  });

  it('marks the last chapter when the footer is reached on a taller viewport', async () => {
    await renderHome(<>
      <nav className="main-nav"><a href="#faq">常见问题</a></nav>
      <main><section id="workflow">创作流程</section><section id="faq">问题</section></main>
      <footer className="site-footer">OpenMusic</footer>
    </>);
    const workflow = container.querySelector('#workflow')!;
    const faq = container.querySelector('#faq')!;
    const footer = container.querySelector('.site-footer')!;
    observerFor(workflow).intersect(workflow, true);
    expect(workflow.hasAttribute('data-home-current-chapter')).toBe(true);
    observerFor(footer).intersect(footer, true);
    expect(faq.hasAttribute('data-home-current-chapter')).toBe(true);
    expect(container.querySelector('a')?.getAttribute('aria-current')).toBe('location');
    observerFor(footer).intersect(footer, false);
    expect(faq.hasAttribute('data-home-current-chapter')).toBe(false);
    expect(workflow.hasAttribute('data-home-current-chapter')).toBe(true);
  });
});
