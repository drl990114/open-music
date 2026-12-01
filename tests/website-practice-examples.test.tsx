// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { PracticeExamples } from '../apps/website/src/components/practice-examples';
import type { SiteLocale } from '../apps/website/src/lib/locale';

async function renderStudies(locale: SiteLocale) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    element.remove();
    vi.unstubAllGlobals();
  });
  await act(async () => root.render(<PracticeExamples locale={locale} />));
  return [...element.querySelectorAll('details')];
}

it.each(['zh-CN', 'en'] as const)('shows one initial study and copies the selected exercise in %s', async locale => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const studies = await renderStudies(locale);
  expect(studies.map(study => study.open)).toEqual([true, false, false]);
  expect(new Set(studies.map(study => study.getAttribute('name')))).toEqual(new Set(['openmusic-practice-study']));
  const bass = studies[1]!;
  bass.querySelector('summary')!.click();
  expect(bass.open).toBe(true);
  expect(bass.querySelector('summary')?.textContent).toContain('80 BPM');
  const prompt = bass.querySelector('[id^="practice-prompt"]')!.textContent;
  await act(async () => bass.querySelector('button')!.click());
  expect(writeText).toHaveBeenCalledWith(prompt);
  expect(bass.querySelector('[role="status"]')?.textContent).toBe(locale === 'en' ? 'Copied' : '已复制');
});

it('selects the exact displayed prompt if clipboard access fails', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) } });
  const [guitar] = await renderStudies('en');
  await act(async () => guitar!.querySelector('button')!.click());
  expect(window.getSelection()?.toString()).toBe(guitar!.querySelector('[id^="practice-prompt"]')?.textContent);
  expect(guitar!.querySelector('[role="status"]')?.textContent).toContain('Copy command');
});
