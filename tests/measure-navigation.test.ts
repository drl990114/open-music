import { describe, expect, it } from 'vitest';
import { measureRangeInput, parseMeasureRange } from '../apps/desktop/src/renderer/workspace/measure-navigation';

describe('displayed measure numbers', () => {
  it('maps the first, last and full-width ranges to the specified track', () => {
    expect(parseMeasureRange('1', 0, 60)).toEqual({ partId: 0, startMeasure: 0, endMeasure: 0 });
    expect(parseMeasureRange('60', 7, 60)).toEqual({ partId: 7, startMeasure: 59, endMeasure: 59 });
    for (const entry of [' ０８－１２ ', '8 – 12', '8—12', '8 至 12', '8 ~ 12']) {
      const selection = parseMeasureRange(entry, 17, 60);
      expect(selection).toEqual({ partId: 17, startMeasure: 7, endMeasure: 11 });
      expect(measureRangeInput(selection)).toBe('8-12');
    }
    expect(measureRangeInput(parseMeasureRange('2-2', 3, 2))).toBe('2');
    expect(measureRangeInput()).toBe('');
  });

  it('rejects malformed, reversed and out-of-bounds ranges without clamping', () => {
    for (const entry of ['', ' ', '-1', '0', '2-', '3-2', '1-61', '61', '2..5', '1.5', '1e1', '1-2-3', '2,4', '1 2']) {
      expect(parseMeasureRange(entry, 1, 60), entry).toBeUndefined();
    }
    expect(parseMeasureRange('1', 1, 0)).toBeUndefined();
    expect(parseMeasureRange('101-1124', 1, 1200)).toBeDefined();
    expect(parseMeasureRange('101-1125', 1, 1200)).toBeUndefined();
  });
});
