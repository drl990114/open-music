import type { Fraction, RawPart, SongDocument, Tempo } from "../model/score.ts";
import type { ScoreSelection } from "./types.ts";
import { drumString } from "./percussion.ts";

/** The single zero tuning is the legacy interchange representation of MIDI pitches. */
export const isPitchedPart = (part: { instrumentId: number; tuning?: readonly number[] }) =>
  part.instrumentId !== 1024 &&
  (!part.tuning?.length || (part.tuning.length === 1 && part.tuning[0] === 0));

export const noteInputMaximum = (part: { instrumentId: number; tuning?: readonly number[]; frets?: number; capo?: number }) =>
  isPitchedPart(part) || part.instrumentId === 1024
    ? 127
    : (part.frets ?? 24) - (part.capo ?? 0);

export const quarterNoteBpm = (tempo: Tempo) =>
  ((tempo.bpm * 4) / (tempo.type || 4)) * (tempo.dotted ? 1.5 : 1);

export function signatureAt(part: RawPart, measure: number): Fraction {
  for (let index = measure; index >= 0; index--) {
    const signature = part.measures[index]?.signature;
    if (signature) return [...signature];
  }
  return [4, 4];
}
const limit = (value: number, max: number) =>
  Math.max(0, Math.min(Number.isFinite(value) ? value : 0, Math.max(0, max)));
export function clampSelection(
  song: SongDocument,
  value: ScoreSelection,
): ScoreSelection {
  const part =
    song.parts.find((candidate) => candidate.partId === value.partId) ??
    song.parts[0];
  if (!part) throw new Error("曲谱缺少音轨");
  const measure = Math.trunc(limit(value.measure, part.measures.length - 1));
  const bar = part.measures[measure];
  const voice = Math.trunc(limit(value.voice, (bar?.voices.length ?? 0) - 1));
  const beat = Math.trunc(limit(value.beat, (bar?.voices[voice]?.beats.length ?? 0) - 1));
  const notes = bar?.voices[voice]?.beats[beat]?.notes ?? [];
  return {
    partId: part.partId,
    measure,
    voice,
    beat,
    string:
      part.instrumentId === 1024
        ? Math.round(limit(value.string, 5.5) * 2) / 2
        : Math.round(limit(value.string, part.strings - 1)),
    ...(isPitchedPart(part) && value.note !== undefined
      ? { note: Math.trunc(limit(value.note, Math.min(31, notes.length))) }
      : {}),
  };
}
export function selectedBeat(song: SongDocument, selection: ScoreSelection) {
  return song.parts.find((part) => part.partId === selection.partId)?.measures[
    selection.measure
  ]?.voices[selection.voice]?.beats[selection.beat];
}
export function selectedNote(part: RawPart, selection: ScoreSelection) {
  const notes = part.measures[selection.measure]?.voices[selection.voice]?.beats[
    selection.beat
  ]?.notes;
  return notes?.[selectedNoteIndex(part, selection)];
}
export function selectedNoteIndex(part: RawPart, selection: ScoreSelection): number {
  const notes = part.measures[selection.measure]?.voices[selection.voice]?.beats[
    selection.beat
  ]?.notes ?? [];
  if (isPitchedPart(part)) {
    const index = selection.note ?? notes.findIndex((note) => !note.rest);
    return notes[index] && !notes[index].rest ? index : -1;
  }
  return notes.findIndex(
    (note) =>
      !note.rest &&
      (part.instrumentId === 1024
        ? drumString(note.fret!, true)
        : note.string) === selection.string,
  );
}
