import type { RawBeat, RawMeasure, RawNote, RawPart } from "../model/score.ts";

// Match alphaTab's eight standard markings and the performance lane default.
const marks = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"];
export const defaultPlaybackDynamic = "f";
const limit = (index: number) => Math.max(0, Math.min(marks.length - 1, index));

export function dynamicLevel(value: string | number | undefined, fallback = 4): number {
  if (typeof value === "number" && Number.isFinite(value))
    return limit(Math.round((value - 15) / 16));
  const index = typeof value === "string" ? marks.indexOf(value) : -1;
  return index < 0 ? fallback : index;
}

const defaultLevel = dynamicLevel(defaultPlaybackDynamic);

/** alphaTab displays and exports one marking per beat. Use the shared attack
 * level when a beat has no written marking, including single-note imports. */
export function writtenDynamic(beat: RawBeat): number {
  if (beat.velocity !== undefined) return dynamicLevel(beat.velocity);
  let shared: number | undefined;
  for (const note of beat.notes) {
    if (note.rest || note.tie) continue;
    const level = dynamicLevel(note.velocity, defaultLevel);
    if (shared !== undefined && shared !== level) return defaultLevel;
    shared = level;
  }
  return shared ?? defaultLevel;
}

function visitAttacks(
  measure: RawMeasure,
  visit: (level: number, note: RawNote, beat: RawBeat, inherited: number) => void,
) {
  if (measure.rest) return;
  for (const voice of measure.voices) {
    if (voice.rest) continue;
    for (const beat of voice.beats) {
      // alphaTab renders a dead slap as one fixed-velocity stroke across all strings.
      if (beat.rest || beat.deadSlapped) continue;
      // All notes in a chord inherit the original level, even if the visitor
      // changes the written marking while processing its first note.
      const inherited = dynamicLevel(beat.velocity ?? defaultPlaybackDynamic);
      for (const note of beat.notes) {
        if (!note.rest && !note.tie) visit(dynamicLevel(note.velocity, inherited), note, beat, inherited);
      }
    }
  }
}

/** Inspect all available shifts in one read-only pass over the selected part. */
export function passageDynamics(part: RawPart, first: number, last: number) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first || last >= part.measures.length)
    return undefined;
  let count = 0;
  let low = marks.length;
  let high = -1;
  let softest = 0;
  let loudest = 0;
  const collect = (level: number) => {
    low = Math.min(low, level);
    high = Math.max(high, level);
    if (level === 0) softest++;
    if (level === marks.length - 1) loudest++;
    count++;
  };
  for (let index = first; index <= last; index++) visitAttacks(part.measures[index], collect);
  if (!count) return undefined;
  const range = (steps: number) => {
    const from = marks[limit(low + steps)];
    const to = marks[limit(high + steps)];
    return from === to ? from : `${from}–${to}`;
  };
  return {
    count, range: range(0),
    target(steps: number) {
      const changed = steps === 0 ? 0 : count - (steps < 0 ? softest : loudest);
      return { changed, range: range(steps) };
    },
  };
}

/** Adjust attacks on an Immer draft. Keep numeric detail within each level and
 * let notes without an explicit velocity continue to inherit their beat. */
export function shiftMeasureDynamics(measure: RawMeasure, steps: number): boolean {
  let changed = false;
  visitAttacks(measure, (previous, note, beat, inherited) => {
    const next = limit(previous + steps);
    if (next === previous) return;
    changed = true;
    if (note.velocity === undefined || beat.velocity !== undefined) {
      const marking = marks[limit(inherited + steps)];
      if (beat.velocity !== marking) beat.velocity = marking;
    }
    if (typeof note.velocity === "number") {
      const shifted = Math.max(1, Math.min(127, note.velocity + (next - previous) * 16));
      // Very low MIDI velocities can otherwise stay in ppp even after a step up.
      note.velocity = dynamicLevel(shifted) === next ? shifted : 15 + next * 16;
    } else if (note.velocity !== undefined) {
      note.velocity = marks[next];
    }
  });
  return changed;
}
