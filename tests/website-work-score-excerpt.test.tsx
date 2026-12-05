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
  { slug: 'watertower-last-train', bars: [25, 26] },
] as const;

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
  expect(first.voices[0].beats.map(beat => beat.playbackDuration)).toEqual([480, 960, 480, 480, 480, 480]);
  expect(second.voices[0].beats.at(-1)).toMatchObject({ isRest: true, playbackDuration: 960 });
  const bass = waterTower.tracks.find(track => track.playbackInfo.program === 33)!;
  const [call, answer] = bass.staves[0].bars.slice(24, 26);
  const pickup = call.voices[0].beats.at(-1)!;
  expect(pickup).toMatchObject({ isRest: false, playbackStart: 3120, playbackDuration: 240 });
  expect(answer.voices[0].beats[0].notes[0].realValue).toBe(pickup.notes[0].realValue + 1);
});
