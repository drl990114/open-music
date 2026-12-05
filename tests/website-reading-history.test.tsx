// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ReadingHistory } from '../apps/website/src/components/reading-history';

vi.mock('next/navigation', () => ({ usePathname: () => location.pathname }));

function Studies() {
  return <>
    <details data-reading-section="" id="guitar" open><summary>Guitar</summary></details>
    <details data-reading-section="" id="bass"><summary>Bass</summary></details>
    <a id="credits" href="/en/credits">Credits</a>
    <ReadingHistory />
  </>;
}

it('restores the open study and originating link from the same history entry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const originalURL = location.href;
  const originalState = history.state;
  history.replaceState({ routerData: 'preserve' }, '', '/en');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(() => root.unmount());
    host.remove();
    history.replaceState(originalState, '', originalURL);
    vi.unstubAllGlobals();
  });
  await act(() => root.render(<Studies />));
  const guitar = host.querySelector<HTMLDetailsElement>('#guitar')!;
  const bass = host.querySelector<HTMLDetailsElement>('#bass')!;
  guitar.open = false;
  bass.open = true;
  bass.dispatchEvent(new Event('toggle'));
  expect(history.state.openMusicReading.open).toEqual(['bass']);
  const link = host.querySelector<HTMLAnchorElement>('#credits')!;
  link.addEventListener('click', event => event.preventDefault(), { once: true });
  link.click();
  expect(history.state.routerData).toBe('preserve');
  expect(history.state.openMusicReading.focus).toBe('credits');
  await act(() => root.render(null));
  await act(() => root.render(<Studies />));
  expect(host.querySelector<HTMLDetailsElement>('#bass')!.open).toBe(true);
  expect(host.querySelector<HTMLDetailsElement>('#guitar')!.open).toBe(false);
  expect(document.activeElement?.id).toBe('credits');

  await act(() => root.render(null));
  history.replaceState({}, '', '/en');
  await act(() => root.render(<Studies />));
  expect(host.querySelector<HTMLDetailsElement>('#guitar')!.open).toBe(true);
  expect(host.querySelector<HTMLDetailsElement>('#bass')!.open).toBe(false);
});
