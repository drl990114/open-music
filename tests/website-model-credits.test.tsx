import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CreditsPage } from '../apps/website/src/components/credits-page';
import { ModelRoutes } from '../apps/website/src/components/model-routes';
import { demo } from '../apps/website/src/lib/demo';

describe.each(['zh-CN', 'en'] as const)('%s model routes and credits', locale => {
  it('serves both original model fragments with readable outcomes, setup steps and examples', () => {
    const document = new JSDOM(renderToStaticMarkup(<ModelRoutes locale={locale} />)).window.document;
    const score = document.querySelector('article#model-route-score')!;
    const song = document.querySelector('article#model-route-song')!;
    for (const route of [score, song]) {
      expect(route.querySelector('h3')?.id).toBe(route.getAttribute('aria-labelledby'));
      expect(route.closest('[hidden], [aria-hidden="true"], details')).toBeNull();
      expect(route.querySelector('details summary')?.textContent).toBeTruthy();
      expect(route.querySelector('figure figcaption')?.textContent).toBeTruthy();
    }
    expect(score.textContent).toContain('Ollama');
    expect(score.textContent).toContain('96 BPM');
    expect(score.textContent).toContain('GPT-6.2 Astra');
    expect(score.querySelector('a')?.getAttribute('href')).toBe('#workflow');
    expect(score.querySelector('header')?.textContent).toMatch(/多轨曲谱|multitrack score/);
    expect(song.querySelector('header')?.textContent).toMatch(/YuE2-Turbo/);
    expect(song.querySelector('header')?.textContent).toMatch(/FLAC.*ABC/);
    expect(song.querySelector('blockquote')?.textContent).toBeTruthy();
    expect(song.querySelector('details')?.textContent).toContain('HTTPS');
    const listen = song.querySelector(`a[href="/${locale === 'en' ? 'en' : 'zh'}/works/light-up-the-night"]`)!;
    expect(listen.closest('details')).toBeNull();
    expect(song.querySelector('details a[href$="#deploy-the-accelerated-service"]')).not.toBeNull();
  });

  it('resolves each contents link and associates each recording with its own license', () => {
    const document = new JSDOM(renderToStaticMarkup(<CreditsPage locale={locale} />)).window.document;
    const contents = Array.from(document.querySelectorAll('nav a'));
    const credits = document.querySelector('section[aria-labelledby="music-resources"]')!;
    const attribution = locale === 'en'
      ? `composed and arranged with ${demo.arrangementModel}.`
      : `本版由 ${demo.arrangementModel} 作曲与编曲。`;
    expect(credits.querySelector('p')?.textContent).toContain(attribution);
    expect(credits.textContent?.split(attribution)).toHaveLength(2);
    expect(contents).toHaveLength(4);
    for (const link of contents) {
      const heading = document.querySelector(link.getAttribute('href')!);
      expect(heading?.tagName).toBe('H2');
      expect(heading?.textContent).toBe(link.textContent);
    }
    const records = Array.from(document.querySelectorAll('section[aria-labelledby="sample-resources"] li'));
    expect(records.map(record => record.querySelector('h3')!.textContent?.trim())).toEqual([
      'MuldjordKit', 'Bass Guitar YR', 'FSBS Electric Guitar Distorted', 'FSBS Clean Guitar', 'MuseScore General HQ',
    ]);
    expect(records[0].textContent).toContain('Lars Muldjord');
    expect(records[0].textContent).toContain('Roberto');
    expect(records.map(record => record.querySelector('a[aria-label]')?.getAttribute('href'))).toEqual([
      'https://creativecommons.org/licenses/by/4.0/', 'https://creativecommons.org/publicdomain/zero/1.0/',
      'https://creativecommons.org/publicdomain/zero/1.0/',
      'https://creativecommons.org/publicdomain/zero/1.0/', '/audio/daybreak-drive-credits.txt',
    ]);
    expect(document.querySelector('a[download]')?.getAttribute('href')).toBe('/scores/daybreak-drive.gp');
    expect(document.querySelector('a[href$="#listen"]')?.getAttribute('href')).toBe(locale === 'en' ? '/en#listen' : '/zh#listen');
    const prefix = locale === 'en' ? '/en' : '/zh';
    for (const [group, file, back] of [
      ['collection', '/works/credits.txt', prefix + '/works'],
      ['practice', '/practice/credits.txt', prefix + '#practice'],
    ]) {
      const section = document.getElementById(group + '-credits')?.closest('section');
      if (group === 'collection') expect(section?.textContent).toContain('GPT-6.3 Astra');
      expect(section?.querySelector('a[hreflang="en"]')?.getAttribute('href')).toBe(file);
      expect(section?.querySelector('a:not([hreflang])')?.getAttribute('href')).toBe(back);
    }
  });
});
