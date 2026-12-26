import type { RawBeat, RawPart, SongDocument } from "../model/score.ts";
import { isPitchedPart } from "../core/selection.ts";
import { defaultPlaybackDynamic } from "../core/dynamics.ts";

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
    const slapVoices = new Set<number>();
    for (const measure of part.measures)
      measure.voices.forEach((voice, v) => {
        if (measure.rest || voice.rest) return;
        for (const beat of voice.beats) {
          if (beat.rest) continue;
          if (beat.deadSlapped) {
            slapVoices.add(v);
            continue;
          }
          beat.notes.forEach((note) => {
            if (!note.rest)
              keys.add(
                `${v}/${pitched ? (note.fret ?? 60) : part.instrumentId === 1024 ? (note.fret ?? 38) : (note.string ?? 0)}`,
              );
          });
        }
      });
    // A dead slap triggers the entire tuning. Give it just one lane, even
    // if this voice contains no fretted notes anywhere in the score.
    const slapLanes = new Set<string>();
    for (const v of slapVoices) {
      const lane = [...keys].find(key => key.startsWith(`${v}/`)) ?? `${v}/0`;
      keys.add(lane);
      slapLanes.add(lane);
    }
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
              rest: measure.voices[voice]?.rest,
              beats: (measure.voices[voice]?.beats ?? []).map((beat) => {
                const notes = beat.deadSlapped ? [] : beat.notes.filter(
                  (note) =>
                    (pitched
                      ? (note.fret ?? 60)
                      : part.instrumentId === 1024
                        ? (note.fret ?? 38)
                        : (note.string ?? 0)) === string,
                );
                const result: RawBeat = {
                  ...beat,
                  deadSlapped: beat.deadSlapped && slapLanes.has(key),
                  velocity: beat.velocity ?? defaultPlaybackDynamic,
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
  if (beat.deadSlapped) return 0;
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
