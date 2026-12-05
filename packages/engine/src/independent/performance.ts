import { midi, Settings, type model } from "@coderline/alphatab/core";
import type { SongDocument } from "../model/score.ts";
import type { ScoreSelection } from "../document.ts";
import { projectSong } from "./projection.ts";
import {
  performanceLanes,
  strokeOffset,
  type PerformanceLane,
} from "./performance-lanes.ts";

export type PerformanceEvent =
  | {
      type: "note";
      tick: number;
      endTick: number;
      partId: number;
      channel: number;
      key: number;
      velocity: number;
    }
  | {
      type: "control";
      tick: number;
      partId: number;
      channel: number;
      controller: number;
      value: number;
    }
  | {
      type: "program";
      tick: number;
      partId: number;
      channel: number;
      program: number;
    }
  | {
      type: "bend";
      tick: number;
      partId: number;
      channel: number;
      key?: number;
      value: number;
    };
export interface TempoPoint {
  tick: number;
  bpm: number;
  milliseconds: number;
}
export interface PerformanceBeat {
  start: number;
  end: number;
  selection: ScoreSelection;
}
export interface PerformanceBar {
  sourceMeasure: number;
  start: number;
  end: number;
  numerator: number;
  denominator: number;
  clicks: number[];
}
export interface PerformancePlan {
  events: PerformanceEvent[];
  tempos: TempoPoint[];
  beats: PerformanceBeat[];
  bars: PerformanceBar[];
  duration: number;
  endTick: number;
  partIds: number[];
  drumPartIds: number[];
  beatsByPart: Record<number, PerformanceBeat[]>;
  firstBySource: Record<string, number>;
}
export type PerformanceTimeline = Omit<PerformancePlan, "events">;
export class UnsupportedPerformanceError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`独立播放尚不支持此曲谱：${issues.join("；")}`);
    this.issues = issues;
    this.name = "UnsupportedPerformanceError";
  }
}
const TICKS_PER_QUARTER = 960;
export function tickToMilliseconds(tempos: TempoPoint[], tick: number): number {
  let low = 0,
    high = tempos.length;
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (tempos[middle].tick <= tick) low = middle;
    else high = middle;
  }
  const point = tempos[low] ?? { tick: 0, bpm: 120, milliseconds: 0 };
  return (
    point.milliseconds +
    ((tick - point.tick) * 60000) / (point.bpm * TICKS_PER_QUARTER)
  );
}
export function millisecondsToTick(
  tempos: TempoPoint[],
  milliseconds: number,
): number {
  let low = 0,
    high = tempos.length;
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (tempos[middle].milliseconds <= milliseconds) low = middle;
    else high = middle;
  }
  const point = tempos[low] ?? { tick: 0, bpm: 120, milliseconds: 0 };
  return (
    point.tick +
    ((milliseconds - point.milliseconds) * point.bpm * TICKS_PER_QUARTER) /
      60000
  );
}

/** Pure projection into public alphaTab MIDI interfaces. No historical player code is loaded. */
export function compilePerformance(song: SongDocument): PerformancePlan {
  const laneProjection = performanceLanes(song);
  const projection = projectSong(laneProjection.song);
  const errors = projection.diagnostics.filter(
    (issue) => issue.severity === "error",
  );
  if (errors.length)
    throw new UnsupportedPerformanceError(errors.map((issue) => issue.message));
  return compileProjectedPerformance(
    song,
    projection.score,
    projection.sourceByBeat,
    laneProjection.lanes,
  );
}
export function compileProjectedPerformance(
  song: SongDocument,
  score: model.Score,
  sourceByBeat: Map<number, ScoreSelection>,
  lanes?: PerformanceLane[],
): PerformancePlan {
  const partIds = song.parts.map((part) => part.partId);
  for (const [i, track] of score.tracks.entries()) {
    track.playbackInfo.primaryChannel = i * 2;
    track.playbackInfo.secondaryChannel = i * 2 + 1;
  }
  const events: PerformanceEvent[] = [];
  const tempoMap = new Map<number, number>([[0, score.tempo || 120]]);
  let endTick = 0,
    shift = 0;
  const part = (track: number) =>
    lanes?.[track]?.partId ?? partIds[track] ?? partIds[0];
  const handler: midi.IMidiFileHandler = {
    addTimeSignature() {},
    addRest() {},
    addNote(track, tick, length, key, velocity, channel) {
      events.push({
        type: "note",
        tick,
        endTick: tick + length,
        partId: part(track),
        channel,
        key,
        velocity,
      });
    },
    addControlChange(track, tick, channel, controller, value) {
      events.push({
        type: "control",
        tick,
        partId: part(track),
        channel,
        controller,
        value,
      });
    },
    addProgramChange(track, tick, channel, program) {
      events.push({
        type: "program",
        tick,
        partId: part(track),
        channel,
        program,
      });
    },
    addTempo(tick, bpm) {
      if (Number.isFinite(bpm) && bpm > 0) tempoMap.set(tick, bpm);
    },
    addNoteBend(track, tick, channel, key, value) {
      events.push({
        type: "bend",
        tick,
        partId: part(track),
        channel,
        key,
        value,
      });
    },
    addBend(track, tick, channel, value) {
      events.push({ type: "bend", tick, partId: part(track), channel, value });
    },
    finishTrack(_track, tick) {
      endTick = Math.max(endTick, tick);
    },
    addTickShift(value) {
      shift = value;
    },
  };
  const generator = new midi.MidiFileGenerator(score, new Settings(), handler);
  generator.generate();
  const tempos: TempoPoint[] = [...tempoMap]
    .sort((a, b) => a[0] - b[0])
    .map(([tick, bpm]) => ({
      tick: Math.max(0, tick + shift),
      bpm,
      milliseconds: 0,
    }));
  if (tempos[0].tick > 0)
    tempos.unshift({ tick: 0, bpm: tempos[0].bpm, milliseconds: 0 });
  for (let i = 1; i < tempos.length; i++) {
    const before = tempos[i - 1];
    tempos[i].milliseconds =
      before.milliseconds +
      ((tempos[i].tick - before.tick) * 60000) /
        (before.bpm * TICKS_PER_QUARTER);
  }
  for (const event of events) {
    event.tick = Math.max(0, event.tick + shift);
    if (event.type === "note")
      event.endTick = Math.max(event.tick, event.endTick + shift);
  }
  const beats: PerformanceBeat[] = [],
    bars: PerformanceBar[] = [];
  const offsets = new Map<
    number,
    { start: number; end: number; value: number }[]
  >();
  const originalParts = new Map(song.parts.map((part) => [part.partId, part]));
  const seenBeats = new Set<string>();
  for (const occurrence of generator.tickLookup.masterBars) {
    bars.push({
      sourceMeasure: occurrence.masterBar.index,
      start: tickToMilliseconds(tempos, occurrence.start + shift),
      end: tickToMilliseconds(tempos, occurrence.end + shift),
      numerator: occurrence.masterBar.timeSignatureNumerator,
      denominator: occurrence.masterBar.timeSignatureDenominator,
      clicks: Array.from(
        { length: occurrence.masterBar.timeSignatureNumerator },
        (_, index) =>
          tickToMilliseconds(
            tempos,
            occurrence.start +
              shift +
              (index * TICKS_PER_QUARTER * 4) /
                occurrence.masterBar.timeSignatureDenominator,
          ),
      ),
    });
    for (const track of score.tracks)
      for (const staff of track.staves) {
        const bar = staff.bars[occurrence.masterBar.index];
        if (!bar) continue;
        for (const voice of bar.voices)
          for (const beat of voice.beats) {
            const projectedSelection = sourceByBeat.get(beat.id);
            if (!projectedSelection) continue;
            const lane = lanes?.[track.index];
            const selection = lane
              ? {
                  ...projectedSelection,
                  partId: lane.partId,
                  voice: lane.voice,
                  string: lane.string,
                }
              : projectedSelection;
            const range =
              generator.tickLookup.getRelativeBeatPlaybackRange(beat);
            const start =
              occurrence.start +
              (range?.startTick ?? beat.playbackStart) +
              shift;
            const end =
              occurrence.start +
              (range?.endTick ?? beat.playbackStart + beat.playbackDuration) +
              shift;
            if (lane) {
              const raw = originalParts.get(lane.partId)?.measures[
                selection.measure
              ]?.voices[lane.voice]?.beats[selection.beat];
              const value = raw ? strokeOffset(raw, lane) : 0;
              if (value)
                for (const channel of [
                  track.playbackInfo.primaryChannel,
                  track.playbackInfo.secondaryChannel,
                ]) {
                  const list = offsets.get(channel) ?? [];
                  list.push({ start, end, value });
                  offsets.set(channel, list);
                }
            }
            const identity = `${start}/${selection.partId}/${selection.voice}/${selection.beat}`;
            if (!seenBeats.has(identity)) {
              seenBeats.add(identity);
              beats.push({
                start: tickToMilliseconds(tempos, start),
                end: tickToMilliseconds(tempos, end),
                selection: { ...selection, string: 0 },
              });
            }
          }
      }
  }
  for (const event of events) {
    if (event.type !== "note" && event.type !== "bend") continue;
    const list = offsets.get(event.channel) ?? [];
    let low = 0,
      high = list.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (list[middle].start <= event.tick) low = middle + 1;
      else high = middle;
    }
    const candidate = list[low - 1],
      offset = candidate && event.tick < candidate.end ? candidate : undefined;
    if (offset) {
      event.tick = Math.max(0, event.tick + offset.value);
      if (event.type === "note")
        event.endTick = Math.max(event.tick + 1, event.endTick);
    }
  }
  events.sort((a, b) => a.tick - b.tick);
  beats.sort((a, b) => a.start - b.start);
  const beatsByPart: Record<number, PerformanceBeat[]> = {},
    firstBySource: Record<string, number> = {};
  for (const beat of beats) {
    (beatsByPart[beat.selection.partId] ??= []).push(beat);
    firstBySource[sourceKey(beat.selection)] ??= beat.start;
  }
  endTick += shift;
  return {
    events,
    tempos,
    beats,
    bars,
    endTick,
    beatsByPart,
    firstBySource,
    duration: tickToMilliseconds(tempos, endTick),
    partIds,
    drumPartIds: song.parts
      .filter((part) => part.instrumentId === 1024)
      .map((part) => part.partId),
  };
}
const sourceKey = (selection: ScoreSelection) =>
  `${selection.partId}/${selection.measure}/${selection.voice}/${selection.beat}`;
export function performancePositionAt(
  plan: PerformanceTimeline,
  milliseconds: number,
  partId: number,
): ScoreSelection | undefined {
  const beats = plan.beatsByPart[partId] ?? [];
  let low = 0,
    high = beats.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (beats[middle].start <= milliseconds) low = middle + 1;
    else high = middle;
  }
  let result = beats[low - 1];
  if (!result) return undefined;
  for (
    let index = low - 2;
    index >= 0 && beats[index].start === result.start;
    index--
  )
    if (beats[index].selection.voice < result.selection.voice)
      result = beats[index];
  return { ...result.selection };
}
export function performanceTimeAt(
  plan: PerformanceTimeline,
  selection: ScoreSelection,
): number {
  return plan.firstBySource[sourceKey(selection)] ?? 0;
}

/** A range must occur consecutively, including when a repeat jumps back or an ending is skipped. */
export function performanceMeasureLoop(
  plan: PerformanceTimeline,
  startMeasure: number,
  endMeasure: number,
): [number, number] | undefined {
  let start: number | undefined;
  let expected = startMeasure;
  for (const bar of plan.bars) {
    if (bar.sourceMeasure === startMeasure) {
      start = bar.start;
      expected = startMeasure;
    }
    if (start === undefined) continue;
    if (bar.sourceMeasure !== expected) {
      start = undefined;
      continue;
    }
    if (bar.sourceMeasure === endMeasure && bar.end > start)
      return [start, bar.end];
    expected++;
  }
}
