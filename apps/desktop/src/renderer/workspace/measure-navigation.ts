import type { ScoreContextSelection, SongDocument } from '@local-score/engine';
import { MAX_PASSAGE_MEASURES } from '../../shared/contracts';
import type { Translate } from '../ui';

/** Disambiguate the display only. Bookmarks continue to follow stable part IDs. */
export function practiceTrackLabels(parts: SongDocument['parts'], t: Translate) {
  const counts = new Map<string, number>();
  for (const { name } of parts) counts.set(name.trim(), (counts.get(name.trim()) ?? 0) + 1);
  return new Map(parts.map((part, index) => {
    const name = part.name.trim();
    const track = t(`音轨 ${index + 1}`, `Track ${index + 1}`);
    return [part.partId, !name ? track : counts.get(name) === 1 ? name : track + ' · ' + name];
  }));
}

// Displayed measure numbers are one-based, independent of playback repeats.
export function parseMeasureRange(value: string, partId: number, count: number): ScoreContextSelection | undefined {
  // Reject a long paste as a whole. Truncation could turn 1–12 into 1–1.
  if (value.length > 32 || /[\r\n]/.test(value)) return;
  // Only fold full-width ASCII. NFKC also changes e.g. 1² into measure 12.
  const input = value.replace(/[！-～]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0)).trim();
  // Accept a copied range label, never infer a range from arbitrary prose or a track name.
  const numbers = /^(?:第\s*)?(.+?)\s*小节$/.exec(input)?.[1]
    ?? /^(?:measures?|bars?)\s+(.+)$/i.exec(input)?.[1]
    ?? /^(.+?)\s+(?:measures?|bars?)$/i.exec(input)?.[1]
    ?? input;
  const match = /^(\d+)(?:\s*[-–—~至]\s*(\d+))?$/.exec(numbers);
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

/** Moving back must recover the original passage, even near a partial final group. */
export function adjacentMeasureRange(selection: ScoreContextSelection, count: number, direction: -1 | 1): ScoreContextSelection | undefined {
  const { partId, startMeasure, endMeasure } = selection;
  if (!Number.isInteger(startMeasure) || !Number.isInteger(endMeasure)
    || startMeasure < 0 || endMeasure < startMeasure || endMeasure >= count) return;
  const offset = direction * (endMeasure - startMeasure + 1);
  if (startMeasure + offset < 0 || endMeasure + offset >= count) return;
  return { partId, startMeasure: startMeasure + offset, endMeasure: endMeasure + offset };
}
