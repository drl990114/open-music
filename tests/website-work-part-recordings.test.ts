import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { compilePerformance } from '../packages/engine/src/independent/performance';
import { importGuitarPro } from '../packages/importers/src/guitar-pro';
import { scoreWorks } from '../apps/website/src/lib/works';
import { workPartKinds, workPartScores, workPartSource } from '../apps/website/src/lib/work-parts';

it.each(workPartScores)('cuts all three recordings of $slug at the printed score boundaries', async piece => {
  const fromWebsite = (file: string) => readFile(new URL(`../apps/website/public${file}`, import.meta.url));
  const source = await readFile(new URL(`../public/sample/${piece.slug}/${piece.score}`, import.meta.url));
  const song = await importGuitarPro(source);
  const hash = createHash('sha256').update(source).digest('hex');
  const { bars } = compilePerformance(song);
  const firstIndex = bars.findIndex(bar => bar.sourceMeasure === piece.firstBar - 1);
  const first = bars[firstIndex]!;
  const last = bars[firstIndex + 1]!;
  expect(last.sourceMeasure).toBe(first.sourceMeasure + 1);
  const [start, end] = piece.slug === 'stairwell-dust' ? [810 / 7, 120] : [64, 68];
  expect(first.start / 1000).toBeCloseTo(start, 9);
  expect(last.end / 1000).toBeCloseTo(end, 9);
  const startFrame = Math.round(start * 44100);
  const endFrame = Math.round(end * 44100);
  const print = await fromWebsite(`/works/${piece.slug}-score.svg`);
  expect(print.includes(`bars ${piece.firstBar}–${piece.firstBar + 1}`)).toBe(true);
  expect(print.includes(hash)).toBe(true);

  for (const part of workPartKinds) {
    const flac = await fromWebsite(workPartSource(piece, part));
    expect(flac.toString('ascii', 0, 4)).toBe('fLaC');
    const streamInfo = flac.readBigUInt64BE(18);
    expect(Number(streamInfo >> 44n)).toBe(44100);
    expect(Number(streamInfo & 0xfffffffffn)).toBe(endFrame - startFrame);
    expect((endFrame - startFrame) % flac.readUInt16BE(10)).toBe(0);
    expect(flac.includes(`Source frames ${startFrame}–${endFrame} at 44100 Hz.`)).toBe(true);
    expect(flac.includes(`Guitar Pro SHA-256: ${hash}`)).toBe(true);
    if (part === 'band') {
      expect(flac.includes('Full band.')).toBe(true);
    } else {
      const solo = song.parts.filter(track => track.instrumentId === piece[part].program);
      expect(solo).toHaveLength(1);
      expect(flac.includes(`Solo part ${solo[0]!.partId}, GM ${piece[part].program}.`)).toBe(true);
    }
  }

  const work = scoreWorks.find(work => work.slug === piece.slug)!;
  const preview = await fromWebsite(`/works/${piece.slug}-excerpt.mp3`);
  expect(preview.includes(`Excerpt at ${work.cueSeconds}s. Guitar Pro SHA-256: ${hash}`)).toBe(true);
});
