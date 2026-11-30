import type { RawBeat, RawPart, SongDocument } from "../model/score.ts";
import { isPitchedPart } from "../core/selection.ts";

export interface PerformanceLane {
  partId: number;
  voice: number;
  string: number;
  pitched: boolean;
}
export interface LaneProjection {
  song: SongDocument;
  lanes: PerformanceLane[];
}
/** Logical channels belong to source voices/strings or non-stringed MIDI pitches,
 * not the sixteen-channel SMF namespace. Pitch lanes keep ties stable when chord
 * tones are reordered, while equal pitches on distinct strings retain independent bends. */
export function performanceLanes(source: SongDocument): LaneProjection {
  const lanes: PerformanceLane[] = [],
    parts: RawPart[] = [];
  for (const part of source.parts) {
    const pitched = isPitchedPart(part);
    const keys = new Set<string>();
    for (const measure of part.measures)
      measure.voices.forEach((voice, v) => {
        for (const beat of voice.beats)
          beat.notes.forEach((note) => {
            if (!note.rest && !beat.rest)
              keys.add(
                `${v}/${pitched ? (note.fret ?? 60) : part.instrumentId === 1024 ? (note.fret ?? 38) : (note.string ?? 0)}`,
              );
          });
      });
    if (!keys.size) keys.add("0/0");
    for (const key of keys) {
      const [voice, string] = key.split("/").map(Number),
        id = parts.length;
      lanes.push({ partId: part.partId, voice, string, pitched });
      parts.push({
        ...part,
        partId: id,
        measures: part.measures.map((measure) => ({
          ...measure,
          voices: [
            {
              beats: (measure.voices[voice]?.beats ?? []).map((beat) => {
                const notes = beat.notes.filter(
                  (note) =>
                    (pitched
                      ? (note.fret ?? 60)
                      : part.instrumentId === 1024
                        ? (note.fret ?? 38)
                        : (note.string ?? 0)) === string,
                );
                const result: RawBeat = {
                  ...beat,
                  velocity: beat.velocity ?? "f",
                  notes: notes.map((note) => ({ ...note, shift: undefined })),
                  tremolo:
                    beat.tremolo ?? notes.find((note) => note.tremolo)?.tremolo,
                  brushStroke: undefined,
                  arpeggio: undefined,
                  upStroke: undefined,
                  downStroke: undefined,
                };
                return result;
              }),
            },
          ],
        })),
      });
    }
  }
  return { song: { ...source, defaultTrack: 0, parts }, lanes };
}
/** Stroke durations use 480 PPQ. The shift percentage places that portion of
 * the stroke after the beat. Playback uses the stroke timing fields only. */
export function strokeOffset(beat: RawBeat, lane: PerformanceLane): number {
  const stroke = beat.arpeggio ?? beat.brushStroke;
  const duration =
    stroke?.duration ?? Math.abs(beat.upStroke ?? beat.downStroke ?? 0);
  if (!duration) return 0;
  const notes = beat.notes
    .map((note) => ({
      note,
      key: lane.pitched ? (note.fret ?? 60) : (note.string ?? 0),
    }))
    .filter(({ note }) => !note.rest);
  const up = stroke?.direction === "up" || (!stroke && !!beat.upStroke);
  notes.sort((a, b) => (up ? a.key - b.key : b.key - a.key));
  const rank = notes.findIndex((note) => note.key === lane.string);
  if (rank < 0 || notes.length < 2) return 0;
  const interval = (duration * 2) / notes.length;
  return (
    interval * (rank - (notes.length - 1) * (1 - (stroke?.shift ?? 100) / 100))
  );
}
