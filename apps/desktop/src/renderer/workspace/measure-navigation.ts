import type { ScoreContextSelection, SongDocument } from '@local-score/engine';
import { MAX_PASSAGE_MEASURES } from '../../shared/contracts';

// Displayed measure numbers are one-based, independent of playback repeats.
export function parseMeasureRange(value: string, partId: number, count: number): ScoreContextSelection | undefined {
  const match = /^(\d+)(?:\s*[-–—~至]\s*(\d+))?$/.exec(value.normalize('NFKC').trim());
  if (!match) return;
  const first = Number(match[1]);
  const last = Number(match[2] ?? match[1]);
  if (first < 1 || last < first || last > count || last - first >= MAX_PASSAGE_MEASURES) return;
  return { partId, startMeasure: first - 1, endMeasure: last - 1 };
}

export function scoreSections(song: SongDocument, partId: number) {
  const count = song.parts.find(part => part.partId === partId)?.measures.length ?? 0;
  const sections: { name: string; selection: ScoreContextSelection }[] = [];
  for (let index = 0; index < count; index++) {
    // Match the master bar used by the notation projection, even when tracks have different lengths.
    const measure = song.parts.find(part => part.measures[index])?.measures[index];
    const name = measure?.marker?.text?.trim();
    if (!name) continue;
    const previous = sections.at(-1);
    if (previous) previous.selection.endMeasure = index - 1;
    sections.push({ name, selection: { partId, startMeasure: index, endMeasure: count - 1 } });
  }
  return sections;
}

export function measureRangeInput(selection?: ScoreContextSelection) {
  if (!selection) return '';
  const { startMeasure, endMeasure } = selection;
  return startMeasure === endMeasure ? String(startMeasure + 1) : `${startMeasure + 1}-${endMeasure + 1}`;
}
