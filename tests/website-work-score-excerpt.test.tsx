import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { importer, Settings } from '@coderline/alphatab/core';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkScoreExcerpt } from '../apps/website/src/components/work-score-excerpt';
import { demo } from '../apps/website/src/lib/demo';
import bassScore from '../apps/website/src/lib/demo-score.json';

const assets = resolve('apps/website/public/works');
const cases = [
  { slug: 'watertower-last-train', bars: [25, 26] },
] as const;

it('maps every pair of Daybreak bass bars to the same Guitar Pro file as the hero download', () => {
  const source = resolve(assets, '../scores/daybreak-drive');
  const hash = createHash('sha256').update(readFileSync(source + '.gp')).digest('hex');
  const svg = new JSDOM(readFileSync(source + '-bass.svg', 'utf8'), { contentType: 'image/svg+xml' }).window.document;
  const { width, rowHeight, barsPerRow, bars } = bassScore;
  expect(svg.querySelector('metadata')?.textContent).toContain(hash);
  expect(bars).toHaveLength(demo.measures);
  const rows = svg.querySelectorAll('svg > g');
  expect(rows.length * barsPerRow).toBe(demo.measures);
  expect(svg.documentElement.getAttribute('viewBox')).toBe(`0 0 ${width} ${rowHeight * rows.length}`);
  rows.forEach((row, i) => {
    const first = i * barsPerRow;
    const [left, right] = bars.slice(first, first + barsPerRow);
    expect(left.left).toBeGreaterThanOrEqual(0);
    expect(left.right).toBe(right.left);
    expect(right.right).toBeLessThanOrEqual(width);
    const numbers = [...row.querySelectorAll('text')].map(node => node.textContent.trim());
    expect(numbers).toContain(String(first + 1));
    expect(numbers).toContain(String(first + 2));
  });
});

describe.each(cases)('$slug score engraving', ({ slug, bars }) => {
  const gp = readFileSync(resolve(assets, slug + '.gp'));

  it('ties both layouts to the published GP and ships self-contained music glyphs', () => {
    const sha256 = createHash('sha256').update(gp).digest('hex');
    for (const suffix of ['-score.svg', '-score-compact.svg']) {
      const svg = new JSDOM(readFileSync(resolve(assets, slug + suffix), 'utf8'), { contentType: 'image/svg+xml' }).window.document;
      expect(svg.querySelector('metadata')?.textContent).toContain(sha256);
      const uses = [...svg.querySelectorAll('use')];
      expect(uses.length).toBeGreaterThan(5);
      for (const use of uses) expect(svg.getElementById(use.getAttribute('href')!.slice(1))?.tagName).toBe('path');
      const barNumbers = [...svg.querySelectorAll('text')].map(node => node.textContent.trim());
      for (const bar of bars) expect(barNumbers).toContain(String(bar));
      expect(svg.querySelector('g.at > text, image, script')).toBeNull();
    }
  });

  it.each(['zh-CN', 'en'] as const)('provides an accessible native disclosure in %s', locale => {
    const html = renderToStaticMarkup(<WorkScoreExcerpt locale={locale} slug={slug}><audio controls /></WorkScoreExcerpt>);
    const document = new JSDOM(html).window.document;
    const details = document.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toContain(bars.join('–'));
    expect(details.querySelector('picture source')?.getAttribute('srcset')).toBe(`/works/${slug}-score-compact.svg`);
    expect(details.querySelector('picture img')?.getAttribute('alt')).toContain(bars.join('–'));
    expect(details.querySelector('figcaption')?.textContent).toBeTruthy();
    expect(details.querySelector('audio[controls]')?.closest('details')).toBe(details);
  });
});

it('matches the meter change and listening notes to events in the published Guitar Pro bars', () => {
  const score = (slug: string) => importer.ScoreLoader.loadScoreFromBytes(readFileSync(resolve(assets, slug + '.gp')), new Settings());
  const waterTower = score('watertower-last-train');
  expect(waterTower.masterBars[24]).toMatchObject({ timeSignatureNumerator: 7, timeSignatureDenominator: 8 });
  expect(waterTower.masterBars[24].section?.text).toContain('3 + 2 + 2');
  const trumpet = waterTower.tracks.find(track => track.playbackInfo.program === 56)!;
  const [first, second] = trumpet.staves[0].bars.slice(24, 26);
  expect(first.voices[0].beats.map(beat => beat.playbackDuration)).toEqual([480, 960, 480, 480, 960]);
  expect(first.voices[0].beats.map(beat => beat.notes[0].realValue)).toEqual([69, 74, 72, 76, 74]);
  expect(second.voices[0].beats.at(-1)).toMatchObject({ isRest: true, playbackDuration: 960 });
  const bass = waterTower.tracks.find(track => track.playbackInfo.program === 33)!;
  const [call, answer] = bass.staves[0].bars.slice(24, 26);
  const pickup = call.voices[0].beats.slice(-2);
  expect(pickup.map(beat => [beat.playbackStart, beat.playbackDuration, beat.notes[0].realValue]))
    .toEqual([[2880, 240, 32], [3120, 240, 33]]);
  expect(answer.voices[0].beats[0].notes[0].realValue).toBe(34);
});
