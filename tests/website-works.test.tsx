import { createHash } from 'node:crypto';
import { importer, Settings } from '@coderline/alphatab/core';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CollectionShelf } from '../apps/website/src/components/collection-shelf';
import { WorkDetail, WorksPage } from '../apps/website/src/components/works-page';
import { demo } from '../apps/website/src/lib/demo';
import { scoreWorks, waterTowerScore, works, yue2Song } from '../apps/website/src/lib/works';
import { compilePerformance } from '../packages/engine/src/independent/performance';
import type { SongDocument } from '../packages/engine/src/model/score';
import { convertScore, importGuitarPro } from '../packages/importers/src/guitar-pro';
import { importYue2Abc } from '../packages/importers/src/yue2-abc';

it.each(scoreWorks)('matches the $slug recordings and credits to the editable score', async work => {
  const original = await readFile(new URL(`../public/sample/${work.slug}/${work.slug}.gp`, import.meta.url));
  const [gp, mp3, excerpt] = await Promise.all(['.gp', '.mp3', '-excerpt.mp3'].map(extension =>
    readFile(new URL(`../apps/website/public/works/${work.slug}${extension}`, import.meta.url))));
  const [source, song] = await Promise.all([importGuitarPro(original), importGuitarPro(gp)]);
  expect(song).toEqual({ ...source, title: work.notes['zh-CN'].title });
  if (source.title === song.title) expect(gp.equals(original)).toBe(true);
  expect(song.parts).toHaveLength(work.tracks);
  expect(song.parts[0].measures).toHaveLength(work.bars);
  const scoreId = createHash('sha256').update(gp).digest('hex');
  expect(mp3.includes(scoreId)).toBe(true);
  expect(excerpt.includes(`Excerpt at ${work.cueSeconds}s. Guitar Pro SHA-256: ${scoreId}`)).toBe(true);
});

it('keeps the Distant Lights parts, mixed meters and composer in sync across JSON, alphaTex and Guitar Pro', async () => {
  const { slug, model } = waterTowerScore;
  const path = new URL(`../public/sample/${slug}/`, import.meta.url);
  const source: SongDocument = JSON.parse(await readFile(new URL('song.json', path), 'utf8'));
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(await readFile(new URL(`${slug}.atex`, path), 'utf8'), new Settings());
  const gp = await importGuitarPro(await readFile(new URL(`${slug}.gp`, path)));
  const performedNotes = (score: SongDocument) => compilePerformance(score).events.flatMap(event =>
    event.type === 'note' ? [[event.partId, event.tick, event.endTick, event.key, event.velocity]] : []);
  expect(model).toBe('GPT-6.3 Astra');
  expect(source.artist).toContain(model);
  const notes = performedNotes(source);
  for (const score of [convertScore(tex.readScore()), gp]) {
    expect(score.artist).toBe(source.artist);
    expect(performedNotes(score)).toEqual(notes);
    const plan = compilePerformance(score);
    expect(plan.bars).toHaveLength(76);
    for (const bar of plan.bars.slice(0, 73)) expect(bar.end - bar.start).toBeCloseTo(2000);
    expect(plan.tempos.map(tempo => tempo.bpm)).toEqual([90, 120, 105, 90, 120, 105, 120, 90, 84, 75, 60]);
  }
});

it('opens the homepage demo using the Chinese score title in both locales', async () => {
  const gp = await readFile(new URL(`../apps/website/public${demo.scoreUrl}`, import.meta.url));
  const score = await importGuitarPro(gp);
  expect(score.title).toBe('破晓');
});

it('publishes the YuE2 score and both recordings from the same take', async () => {
  const [abc, mp3, excerpt] = await Promise.all(['.abc', '.mp3', '-excerpt.mp3'].map(extension =>
    readFile(new URL(`../apps/website/public/works/${yue2Song.slug}${extension}`, import.meta.url))));
  const score = importYue2Abc(abc, yue2Song.slug);
  expect(score.title).toBe(yue2Song.notes['zh-CN'].title);
  expect(score.parts.map(part => part.name)).toEqual(['Vocal', 'Ins']);
  const [vocal, instrumental] = score.parts;
  const verseStart = vocal.measures.findIndex(measure => measure.marker?.text === 'verse');
  expect(vocal.measures[0].marker?.text).toBe('intro');
  expect(verseStart).toBe(3);
  expect(vocal.measures.slice(0, verseStart).every(measure => measure.voices[0].beats.every(beat => beat.rest))).toBe(true);
  expect(instrumental.measures.slice(0, verseStart).some(measure => measure.voices[0].beats.some(beat => !beat.rest))).toBe(true);
  expect(vocal.measures.some(measure => measure.marker?.text === 'chorus')).toBe(true);
  const hash = createHash('sha256').update(abc).digest('hex');
  for (const recording of [mp3, excerpt]) {
    expect(recording.includes(yue2Song.model)).toBe(true);
    expect(recording.includes(`ABC SHA-256: ${hash}`)).toBe(true);
  }
  expect(excerpt.includes('Excerpt at 0s.')).toBe(true);
});

it.each(['en', 'zh-CN'] as const)('offers localized tracks, playable excerpts and scores without hydration for %s', locale => {
  const destination = new JSDOM(renderToStaticMarkup(<WorksPage locale={locale} />)).window.document;
  const shelf = new JSDOM(renderToStaticMarkup(<CollectionShelf locale={locale} />)).window.document;
  expect(destination.getElementById('stairwell-dust')).toBeNull();
  for (const [index, work] of works.entries()) {
    const panel = destination.getElementById(work.slug)!;
    expect(panel.querySelector('img')?.getAttribute('loading')).toBe(index < 2 ? 'eager' : 'lazy');
    expect(panel.querySelector('h2')?.textContent).toBe(work.notes[locale].title);
    expect(panel.textContent).toContain(work.model);
    expect(panel.querySelector('audio[controls]')?.getAttribute('src')).toBe(`/works/${work.slug}.mp3`);
    const extension = work.kind === 'song' ? 'abc' : 'gp';
    const download = panel.querySelector('a[download]');
    expect(download?.getAttribute('href')).toBe(`/works/${work.slug}.${extension}`);
    expect(download?.getAttribute('download')).toBe(`${work.notes[locale].title}.${extension}`);
    expect(panel.querySelector(`a[href$="#t=${work.cueSeconds}"]`)).toBeTruthy();
    expect(shelf.querySelector(`a[href="/${locale === 'en' ? 'en' : 'zh'}/works/${work.slug}"]`)?.textContent).toContain(work.model);
    expect(shelf.querySelector(`a[href="/works/${work.slug}-excerpt.mp3"]`)).toBeTruthy();
  }
});

it.each(['en', 'zh-CN'] as const)('offers a way back to the collection in the source HTML for a missing score in %s', locale => {
  const document = new JSDOM(renderToStaticMarkup(<WorkDetail locale={locale} slug="old-score" />)).window.document;
  const prefix = locale === 'en' ? '/en/works' : '/zh/works';
  expect(document.querySelector('h1')?.textContent).toBe(locale === 'en' ? 'Track not found' : '找不到这首作品');
  expect(document.querySelector('main a')?.getAttribute('href')).toBe(prefix);
  for (const work of works) expect(document.querySelector(`a[href="${prefix}/${work.slug}"]`)?.textContent).toContain(work.notes[locale].title);
});
