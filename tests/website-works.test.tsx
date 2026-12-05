import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CollectionShelf } from '../apps/website/src/components/collection-shelf';
import { WorkDetail, WorksPage } from '../apps/website/src/components/works-page';
import { scoreWorks } from '../apps/website/src/lib/works';
import { importGuitarPro } from '../packages/importers/src/guitar-pro';

it.each(scoreWorks)('matches the $slug recording and excerpt to the original downloadable score', async work => {
  const sourceFilename = work.slug === 'stairwell-dust' ? 'score.gp' : work.slug + '.gp';
  const original = await readFile(new URL(`../public/sample/${work.slug}/${sourceFilename}`, import.meta.url));
  const [gp, mp3, excerpt] = await Promise.all(['.gp', '.mp3', '-excerpt.mp3'].map(extension =>
    readFile(new URL(`../apps/website/public/works/${work.slug}${extension}`, import.meta.url))));
  expect(gp.equals(original)).toBe(true);
  const song = await importGuitarPro(gp);
  expect(song.title).toBe(work.notes['zh-CN'].title);
  expect(song.parts).toHaveLength(work.tracks);
  expect(song.parts[0].measures).toHaveLength(work.bars);
  const scoreId = createHash('sha256').update(gp).digest('hex');
  expect(mp3.includes(scoreId)).toBe(true);
  expect(excerpt.includes(`Excerpt at ${work.cueSeconds}s. Guitar Pro SHA-256: ${scoreId}`)).toBe(true);
});

it.each(['en', 'zh-CN'] as const)('offers localized tracks, playable excerpts and scores without hydration for %s', locale => {
  const destination = new JSDOM(renderToStaticMarkup(<WorksPage locale={locale} />)).window.document;
  const shelf = new JSDOM(renderToStaticMarkup(<CollectionShelf locale={locale} />)).window.document;
  for (const work of scoreWorks) {
    const panel = destination.getElementById(work.slug)!;
    expect(panel.querySelector('h2')?.textContent).toBe(work.notes[locale].title);
    expect(panel.querySelector('audio[controls]')?.getAttribute('src')).toBe(`/works/${work.slug}.mp3`);
    expect(panel.querySelector('a[download]')?.getAttribute('href')).toBe(`/works/${work.slug}.gp`);
    expect(panel.querySelector(`a[href$="#t=${work.cueSeconds}"]`)).toBeTruthy();
    expect(shelf.querySelector(`a[href="/${locale === 'en' ? 'en' : 'zh'}/works/${work.slug}"]`)).toBeTruthy();
    expect(shelf.querySelector(`a[href="/works/${work.slug}-excerpt.mp3"]`)).toBeTruthy();
  }
});

it.each(['en', 'zh-CN'] as const)('offers a way back to the collection in the source HTML for a missing score in %s', locale => {
  const document = new JSDOM(renderToStaticMarkup(<WorkDetail locale={locale} slug="old-score" />)).window.document;
  const prefix = locale === 'en' ? '/en/works' : '/zh/works';
  expect(document.querySelector('h1')?.textContent).toBe(locale === 'en' ? 'Score not found' : '找不到这首曲谱');
  expect(document.querySelector('main a')?.getAttribute('href')).toBe(prefix);
  for (const work of scoreWorks) expect(document.querySelector(`a[href="${prefix}/${work.slug}"]`)?.textContent).toContain(work.notes[locale].title);
});
