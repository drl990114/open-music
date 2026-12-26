import { describe, expect, it } from 'vitest';
import { adjacentMeasureRange, measureRangeInput, parseMeasureRange, practiceTrackLabels, scoreSections } from '../apps/desktop/src/renderer/workspace/measure-navigation';
import { scoreFixture } from './score-fixture';

describe('displayed measure numbers', () => {
  it('numbers unnamed or duplicate tracks by display order while keeping their stable IDs', () => {
    const part = scoreFixture().parts[0]!;
    const parts = ['Bass', 'Guitar', ' ', ' Bass '].map((name, i) => ({ ...part, partId: [7, 1, 8, 0][i], name }));
    expect([...practiceTrackLabels(parts, zh => zh)]).toEqual([
      [7, '音轨 1 · Bass'], [1, 'Guitar'], [8, '音轨 3'], [0, '音轨 4 · Bass'],
    ]);
    expect(parts[3].name).toBe(' Bass ');
  });

  it('maps the first, last and full-width ranges to the specified track', () => {
    expect(parseMeasureRange('1', 0, 60)).toEqual({ partId: 0, startMeasure: 0, endMeasure: 0 });
    expect(parseMeasureRange('60', 7, 60)).toEqual({ partId: 7, startMeasure: 59, endMeasure: 59 });
    for (const entry of [' ０８－１２ ', '8 – 12', '8—12', '8 至 12', '8 ~ 12', '第８至１２小节', '8–12 小节', '8–12 measures', 'Bars 8–12']) {
      const selection = parseMeasureRange(entry, 17, 60);
      expect(selection).toEqual({ partId: 17, startMeasure: 7, endMeasure: 11 });
      expect(measureRangeInput(selection)).toBe('8-12');
    }
    expect(measureRangeInput(parseMeasureRange('2-2', 3, 2))).toBe('2');
    expect(measureRangeInput(parseMeasureRange('Measure 2', 3, 2))).toBe('2');
    expect(measureRangeInput()).toBe('');
  });

  it('rejects malformed, reversed and out-of-bounds ranges without clamping', () => {
    for (const entry of ['', ' ', '-1', '0', '2-', '3-2', '1-61', '61', '2..5', '1.5', '1e1', '1-2-3', '2,4', '1 2',
      'Bass · 2–4 measures', 'Track 2', '第2-1小节', '1 2 小节', 'Bars 8-12 bars', '1 and 2', '1-2\n3-4',
      '1²', '①', '１－' + '０'.repeat(29) + '１２', '1-\n2']) {
      expect(parseMeasureRange(entry, 1, 60), entry).toBeUndefined();
    }
    expect(parseMeasureRange('1', 1, 0)).toBeUndefined();
    expect(parseMeasureRange('101-1124', 1, 1200)).toBeDefined();
    expect(parseMeasureRange('101-1125', 1, 1200)).toBeUndefined();
  });
});

describe('equal-length passage navigation', () => {
  it('moves by a whole selection and round-trips without drifting at partial edges', () => {
    const range = { partId: 17, startMeasure: 1, endMeasure: 4 };
    const next = adjacentMeasureRange(range, 12, 1)!;
    expect(next).toEqual({ partId: 17, startMeasure: 5, endMeasure: 8 });
    expect(adjacentMeasureRange(next, 12, -1)).toEqual(range);
    expect(adjacentMeasureRange(range, 12, -1)).toBeUndefined();
    expect(adjacentMeasureRange(next, 12, 1)).toBeUndefined();
    expect(adjacentMeasureRange(next, 13, 1)).toEqual({ partId: 17, startMeasure: 9, endMeasure: 12 });
  });

  it('supports the first and last single bar and ignores selections from a shorter or invalid track', () => {
    const first = { partId: 0, startMeasure: 0, endMeasure: 0 };
    const last = { partId: 0, startMeasure: 1, endMeasure: 1 };
    expect(adjacentMeasureRange(first, 2, 1)).toEqual(last);
    expect(adjacentMeasureRange(last, 2, -1)).toEqual(first);
    expect(adjacentMeasureRange(last, 1, -1)).toBeUndefined();
    for (const [startMeasure, endMeasure] of [[-1, 0], [2, 1], [0.5, 1], [0, NaN], [4, 6]]) {
      for (const step of [-1, 1] as const) {
        expect(adjacentMeasureRange({ partId: 0, startMeasure, endMeasure }, 6, step)).toBeUndefined();
      }
    }
  });
});

describe('sections in the displayed score', () => {
  it('uses each master marker once, keeps repeated names and ignores blank labels', () => {
    const song = scoreFixture();
    const conductor = song.parts[0]!;
    const first = conductor.measures[0]!;
    conductor.measures = ['', ' A ', ' ', 'A', 'B'].map(text => ({ ...first, marker: { text } }));
    song.parts.push({ ...structuredClone(conductor), partId: 12 });
    song.parts[1]!.measures[0]!.marker = { text: 'Hidden label on another part' };
    expect(scoreSections(song, 12)).toEqual([
      { name: 'A', selection: { partId: 12, startMeasure: 1, endMeasure: 2 } },
      { name: 'A', selection: { partId: 12, startMeasure: 3, endMeasure: 3 } },
      { name: 'B', selection: { partId: 12, startMeasure: 4, endMeasure: 4 } },
    ]);
  });

  it('follows the projected fallback for a longer part and bounds the range to the chosen track', () => {
    const song = scoreFixture();
    const part = song.parts[0]!;
    expect(scoreSections(song, part.partId)).toEqual([]);
    expect(scoreSections(song, 88)).toEqual([]);
    part.measures[0]!.marker = { text: 'Start' };
    const longer = { ...structuredClone(part), partId: 11 };
    longer.measures.push(part.measures[1]!, { ...part.measures[1]!, marker: { text: 'End' } });
    song.parts.push(longer);
    expect(scoreSections(song, part.partId).map(({ selection }) => measureRangeInput(selection))).toEqual(['1-2']);
    expect(scoreSections(song, 11).map(({ selection }) => measureRangeInput(selection))).toEqual(['1-3', '4']);
  });
});
