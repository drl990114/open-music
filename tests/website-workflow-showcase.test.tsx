// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkflowShowcase } from '../apps/website/src/components/workflow-showcase';

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<WorkflowShowcase />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function tabs() {
  return [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
}

function visiblePanel() {
  return container.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
}

async function key(button: HTMLButtonElement, name: string) {
  await act(async () => button.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })));
}

it('switches through the workflow with arrows, Home and End and preserves tab focus', async () => {
  const [compose, edit, compare] = tabs();
  compose!.focus();
  expect(visiblePanel().textContent).toContain('写下想听见的声音');
  await key(compose!, 'ArrowRight');
  expect(document.activeElement).toBe(edit);
  expect(edit?.getAttribute('aria-selected')).toBe('true');
  expect(visiblePanel().textContent).toContain('吉他 · 第 2–3 小节');
  expect(visiblePanel().id).toBe(edit?.getAttribute('aria-controls'));
  expect(visiblePanel().querySelector('[data-animate]')).toBeNull();
  await key(edit!, 'End');
  expect(document.activeElement).toBe(compare);
  await key(compare!, 'ArrowRight');
  expect(document.activeElement).toBe(compose);
  await key(compose!, 'ArrowLeft');
  expect(document.activeElement).toBe(compare);
  await key(compare!, 'Home');
  expect(document.activeElement).toBe(compose);
  expect(tabs().map(tab => tab.tabIndex)).toEqual([0, -1, -1]);
});

it('shows the difference between the original notes and candidate without editing the original', async () => {
  await act(async () => tabs()[2]!.click());
  const panel = visiblePanel();
  const revisions = [...panel.querySelectorAll<HTMLButtonElement>('[aria-pressed]')];
  expect(revisions.map(button => button.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  expect(panel.querySelectorAll('ellipse')).toHaveLength(12);
  await act(async () => revisions[0]!.click());
  expect(revisions.map(button => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  expect(panel.querySelectorAll('ellipse')).toHaveLength(16);
  await act(async () => revisions[1]!.click());
  expect(panel.querySelectorAll('ellipse')).toHaveLength(12);
});

it('translates workflow controls while preserving the selected comparison', async () => {
  await act(async () => tabs()[2]!.click());
  await act(async () => root.render(<WorkflowShowcase locale="en" />));
  expect(container.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Composition workflow');
  expect(tabs().map(tab => tab.textContent)).toEqual(['Compose', 'Revise', 'Compare']);
  expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
  const comparison = visiblePanel().querySelector('[aria-label="Compare score versions"]');
  expect(comparison?.querySelector('[aria-pressed="true"]')?.textContent).toBe('Candidate');
  await act(async () => tabs()[1]!.click());
  expect(visiblePanel().textContent).toContain('Guitar · Bars 2–3');
});

it('follows scroll chapters in both directions without replacing focused controls or resetting the compared version', async () => {
  // Set up deterministic desktop layout and frame scheduling before mounting.
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const media = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', () => media);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => { frames.delete(frame); });
  await act(async () => root.render(<WorkflowShowcase key="desktop" />));
  const rail = container.querySelector('ol')!;
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ top: 80, bottom: 900 } as DOMRect);
  const markers = Array.from(rail.children);
  async function scrollTo(index: number) {
    markers.forEach((marker, chapter) => {
      vi.spyOn(marker, 'getBoundingClientRect').mockReturnValue({ top: 80 + (chapter - index) * 400 } as DOMRect);
    });
    await act(async () => {
      window.dispatchEvent(new Event('scroll'));
      for (const [frame, callback] of frames) {
        frames.delete(frame);
        callback(0);
      }
    });
  }

  await scrollTo(1);
  expect(visiblePanel().textContent).toContain('吉他 · 第 2–3 小节');
  expect(markers[1]?.getAttribute('aria-current')).toBe('step');
  await scrollTo(2);
  const original = visiblePanel().querySelector<HTMLButtonElement>('[aria-pressed=false]')!;
  original.focus();
  await act(async () => original.click());
  await scrollTo(1);
  expect(document.activeElement).toBe(original);
  expect(visiblePanel().querySelectorAll('ellipse')).toHaveLength(16);

  original.blur();
  await scrollTo(0);
  expect(visiblePanel().textContent).toContain('写下想听见的声音');
  await scrollTo(2);
  expect(visiblePanel().querySelectorAll('ellipse')).toHaveLength(16);

  media.matches = false;
  await act(async () => media.addEventListener.mock.calls[0]?.[1]());
  expect(container.querySelector('[data-scroll-story]')).toBeNull();
  await scrollTo(0);
  expect(visiblePanel().querySelectorAll('ellipse')).toHaveLength(16);
  await act(async () => tabs()[0]!.click());
  expect(visiblePanel().textContent).toContain('写下想听见的声音');
});
