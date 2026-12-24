import type { ScoreContextSelection } from '@local-score/engine';

// Displayed measure numbers are one-based, independent of playback repeats.
export function parseMeasureRange(value: string, partId: number, count: number): ScoreContextSelection | undefined {
  const match = /^(\d+)(?:\s*[-–—~至]\s*(\d+))?$/.exec(value.normalize('NFKC').trim());
  if (!match) return;
  const first = Number(match[1]);
  const last = Number(match[2] ?? match[1]);
  if (first < 1 || last < first || last > count || last - first >= 1024) return;
  return { partId, startMeasure: first - 1, endMeasure: last - 1 };
}

export function measureRangeInput(selection?: ScoreContextSelection) {
  if (!selection) return '';
  const { startMeasure, endMeasure } = selection;
  return startMeasure === endMeasure ? String(startMeasure + 1) : `${startMeasure + 1}-${endMeasure + 1}`;
}
