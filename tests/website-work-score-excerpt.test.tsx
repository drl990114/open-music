import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { importer, Settings } from '@coderline/alphatab/core';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkScoreExcerpt } from '../apps/website/src/components/work-score-excerpt';

const assets = resolve('apps/website/public/works');
const cases = [
  { slug: 'stairwell-dust', original: 'score.gp', bars: [55, 56] },
  { slug: 'watertower-last-train', original: 'watertower-last-train.gp', bars: [25, 26] },
] as const;

describe.each(cases)('$slug score engraving', ({ slug, original, bars }) => {
  const gp = readFileSync(resolve(assets, slug + '.gp'));

  it('uses the published source GP and ships self-contained music glyphs for both layouts', () => {
    expect(gp.equals(readFileSync(resolve('public/sample', slug, original)))).toBe(true);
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

it('matches both listening notes to events in the published Guitar Pro bars', () => {
  const score = (slug: string) => importer.ScoreLoader.loadScoreFromBytes(readFileSync(resolve(assets, slug + '.gp')), new Settings());
  const stairwell = score('stairwell-dust');
  const bass = stairwell.tracks.find(track => track.playbackInfo.program === 34)!;
  const bar56 = bass.staves[0].bars[55].voices[0].beats;
  expect(bar56.map(beat => [beat.playbackDuration, beat.isRest])).toEqual([[960, false], [2880, true]]);
  for (const track of stairwell.tracks) {
    for (const staff of track.staves) {
      for (const voice of staff.bars[55].voices) {
        expect(voice.beats.filter(beat => !beat.isRest).every(beat => beat.playbackStart + beat.playbackDuration <= 960)).toBe(true);
      }
    }
  }
  const waterTower = score('watertower-last-train');
  expect(waterTower.masterBars[24]).toMatchObject({ timeSignatureNumerator: 7, timeSignatureDenominator: 8 });
  expect(waterTower.masterBars[24].section?.text).toContain('3 + 2 + 2');
  const trumpet = waterTower.tracks.find(track => track.playbackInfo.program === 56)!;
  const [first, second] = trumpet.staves[0].bars.slice(24, 26);
  expect(first.voices[0].beats.map(beat => beat.playbackDuration)).toEqual([480, 960, 480, 480, 480, 480]);
  expect(second.voices[0].beats.at(-1)).toMatchObject({ isRest: true, playbackDuration: 960 });
});
