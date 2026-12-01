import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CreditsPage } from '../apps/website/src/components/credits-page';
import { ModelRoutes } from '../apps/website/src/components/model-routes';

describe.each(['zh-CN', 'en'] as const)('%s model routes and credits', locale => {
  it('connects each native choice to its label, output, setup, and guide', () => {
    const document = new JSDOM(renderToStaticMarkup(<ModelRoutes locale={locale} />)).window.document;
    for (const mode of ['score', 'song']) {
      const choice = document.querySelector<HTMLInputElement>(`#model-route-${mode}`)!;
      const panel = document.getElementById(choice.getAttribute('aria-controls')!)!;
      expect(choice.checked).toBe(mode === 'score');
      expect(choice.labels?.[0]?.textContent).toContain(mode === 'score' ? 'LLM' : 'YuE2-Turbo');
      expect(panel.querySelectorAll('dl > div > dd')).toHaveLength(2);
      expect(panel.textContent).toContain(mode === 'score' ? 'Ollama' : 'HTTPS');
      expect(panel.querySelector('a')!.href).toContain(mode === 'score' ? '#workflow' : '#deploy-the-accelerated-service');
    }
  });

  it('resolves each contents link and associates each recording with its own license', () => {
    const document = new JSDOM(renderToStaticMarkup(<CreditsPage locale={locale} />)).window.document;
    const contents = Array.from(document.querySelectorAll('nav a'));
    expect(contents).toHaveLength(4);
    for (const link of contents) {
      const heading = document.querySelector(link.getAttribute('href')!);
      expect(heading?.tagName).toBe('H2');
      expect(heading?.textContent).toBe(link.textContent);
    }
    const records = Array.from(document.querySelectorAll('section[aria-labelledby="sample-resources"] li'));
    expect(records.map(record => record.querySelector('h3')!.textContent?.trim())).toEqual([
      'MuldjordKit', 'Bass Guitar YR', 'FSBS Electric Guitar Distorted', 'MuseScore General HQ',
    ]);
    expect(records[0].textContent).toContain('Lars Muldjord');
    expect(records[0].textContent).toContain('Roberto');
    expect(records.map(record => record.querySelector('a[aria-label]')?.getAttribute('href'))).toEqual([
      'https://creativecommons.org/licenses/by/4.0/', 'https://creativecommons.org/publicdomain/zero/1.0/',
      'https://creativecommons.org/publicdomain/zero/1.0/', '/audio/daybreak-drive-credits.txt',
    ]);
    expect(document.querySelector('a[download]')?.getAttribute('href')).toBe('/scores/daybreak-drive.gp');
    expect(document.querySelector('a[href$="#listen"]')?.getAttribute('href')).toBe(locale === 'en' ? '/en#listen' : '/zh#listen');
  });
});
