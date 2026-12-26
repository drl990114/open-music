import { current, isDraft } from "immer";
import type {
  Fraction,
  RawBeat,
  RawMeasure,
  RawNote,
  RawPart,
  SongDocument,
} from "../model/score.ts";
import { entityId, identifyBeat } from "./identity.ts";
import { drumString } from "./percussion.ts";
import { shiftMeasureDynamics } from "./dynamics.ts";
import {
  add,
  beatDuration,
  compare,
  fraction,
  notatedDuration,
  rest,
} from "./rational.ts";
import { isPitchedPart, noteInputMaximum, selectedNoteIndex, signatureAt } from "./selection.ts";
import type {
  EditCommand,
  EditImpact,
  ScoreDocument,
  ScoreSelection,
} from "./types.ts";

const denominators = [1, 2, 4, 8, 16, 32, 64, 128];
const integer = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;
const copy = <T>(value: T): T =>
  structuredClone(isDraft(value) ? current(value as object) : value) as T;
const sounding = (note: RawNote) => !note.rest;

export function validateDocument(song: SongDocument): void {
  if (
    !song ||
    !Array.isArray(song.parts) ||
    song.parts.length < 1 ||
    song.parts.length > 25
  )
    throw new Error("曲谱需要包含 1–25 条音轨");
  const ids = new Set<number>();
  for (const part of song.parts) {
    if (!Number.isInteger(part.partId) || ids.has(part.partId))
      throw new Error("音轨 ID 重复或无效");
    ids.add(part.partId);
    if (
      !Array.isArray(part.measures) ||
      !integer(part.measures.length, 1, 3000)
    )
      throw new Error("小节数需要在 1–3000 之间");
    if (!integer(part.strings, 1, 16)) throw new Error("不支持的弦数");
    for (const measure of part.measures) {
      if (!Array.isArray(measure.voices) || measure.voices.length > 4)
        throw new Error("每小节最多支持四个声部");
      for (const voice of measure.voices) {
        if (!Array.isArray(voice.beats)) throw new Error("声部缺少节拍数据");
        for (const beat of voice.beats) {
          if (
            !Array.isArray(beat.duration) ||
            beat.duration.length !== 2 ||
            !beat.duration.every(
              (value) => Number.isFinite(value) && value > 0,
            ) ||
            !Array.isArray(beat.notes)
          )
            throw new Error("音符时值无效");
        }
      }
    }
  }
  if (!ids.has(song.defaultTrack)) throw new Error("曲谱缺少默认音轨");
}

export function impactAt(selection: ScoreSelection): EditImpact {
  return {
    parts: new Set(),
    measures: new Set(),
    positions: new Map(),
    fromMeasure: selection.measure,
    structureChanged: false,
    metadataChanged: false,
    layout: "measures",
    playback: true,
  };
}
function touch(
  document: ScoreDocument,
  impact: EditImpact,
  part: RawPart,
  measure: number,
) {
  impact.parts.add(part.partId);
  const positions = impact.positions.get(part.partId) ?? new Set<number>();
  positions.add(measure);
  impact.positions.set(part.partId, positions);
  const id = document.entities[part.partId]?.measures[measure]?.id;
  if (id) impact.measures.add(id);
  impact.fromMeasure = Math.min(impact.fromMeasure, measure);
}
function notationFor(beat: RawBeat, duration: Fraction) {
  beat.duration = [...duration];
  delete beat.dots;
  delete beat.dotted;
  delete beat.tuplet;
  delete beat.tupletStart;
  delete beat.tupletStop;
  for (const denominator of denominators)
    for (const tuplet of [0, 3])
      for (const dots of [0, 1, 2, 3]) {
        const candidate = {
          type: denominator,
          duration,
          notes: [],
          dots,
          tuplet,
        };
        if (compare(notatedDuration(candidate), duration) === 0) {
          beat.type = denominator;
          if (dots) beat.dots = dots;
          if (tuplet) beat.tuplet = tuplet;
          return;
        }
      }
  // Unusual imported fractions stay exact even if no standard glyph spells them.
  beat.type = rest(duration).type;
}
function restBeat(duration: Fraction): RawBeat {
  const beat = rest(duration);
  notationFor(beat, duration);
  return beat;
}
function target(
  document: ScoreDocument,
  selection: ScoreSelection,
  impact: EditImpact,
) {
  const part = document.song.parts.find(
    (item) => item.partId === selection.partId,
  )!;
  const measure = part.measures[selection.measure];
  const ids = document.entities[part.partId].measures[selection.measure];
  touch(document, impact, part, selection.measure);
  return { part, measure, ids };
}
function ensureBeat(
  document: ScoreDocument,
  selection: ScoreSelection,
  impact: EditImpact,
) {
  const context = target(document, selection, impact);
  while (context.measure.voices.length <= selection.voice) {
    context.measure.voices.push({ beats: [] });
    context.ids.voices.push({ id: entityId(document), beats: [] });
    impact.structureChanged = true;
  }
  const voice = context.measure.voices[selection.voice],
    voiceIds = context.ids.voices[selection.voice];
  if (!voice.beats.length) {
    const beat = restBeat(
      fraction(...signatureAt(context.part, selection.measure)),
    );
    voice.beats.push(beat);
    voiceIds.beats.push(identifyBeat(document, beat));
    impact.structureChanged = true;
  }
  return {
    ...context,
    voice,
    voiceIds,
    beat: voice.beats[selection.beat],
    beatIds: voiceIds.beats[selection.beat],
  };
}

// A rest can hide imported content. When editing a single voice, keep the
// others silent without deleting their original notes or entity IDs.
function openMeasure(measure: RawMeasure) {
  if (!measure.rest) return;
  for (const voice of measure.voices) voice.rest = true;
  delete measure.rest;
}

/** Find the immediately adjacent written beat in this voice; a rest breaks a tie. */
function neighbor(part: RawPart, selection: ScoreSelection, direction: -1 | 1) {
  let measure = selection.measure,
    beat = selection.beat + direction;
  while (measure >= 0 && measure < part.measures.length) {
    const bar = part.measures[measure];
    const voice = bar.voices[selection.voice];
    if (bar.rest || voice?.rest) return undefined;
    const beats = voice?.beats ?? [];
    if (beats[beat]?.rest || beats[beat]?.deadSlapped) return undefined;
    if (beat >= 0 && beat < beats.length)
      return { beat: beats[beat], measure, index: beat };
    measure += direction;
    beat =
      direction > 0
        ? 0
        : (part.measures[measure]?.voices[selection.voice]?.beats.length ?? 0) -
          1;
  }
  return undefined;
}
function noteOnLane(part: RawPart, beat: RawBeat, lane: number) {
  return beat.notes.find(
    (note) =>
      !note.rest &&
      (part.instrumentId === 1024
        ? drumString(note.fret!, true)
        : isPitchedPart(part) ? note.fret : note.string) === lane,
  );
}
function carryTiedPitch(
  document: ScoreDocument,
  part: RawPart,
  selection: ScoreSelection,
  fret: number,
  impact: EditImpact,
  lane = selection.string,
) {
  let cursor = selection;
  while (true) {
    const next = neighbor(part, cursor, 1);
    const note = next && noteOnLane(part, next.beat, lane);
    if (!next || !note?.tie) break;
    if (note.fret !== fret) {
      if (isPitchedPart(part) && next.beat.notes.some((other) => other !== note && !other.rest && other.fret === fret))
        throw new Error("同一和弦不能重复使用同一音高");
      note.fret = fret;
      touch(document, impact, part, next.measure);
    }
    cursor = { ...cursor, measure: next.measure, beat: next.index };
  }
}
/** Structural transactions can remove the partner of a tie/hammer-on. Only visit
 * the edited bars and adjacent boundaries, never rescan an unrelated score. */
export function reconcileRelationships(
  document: ScoreDocument,
  impact: EditImpact,
): void {
  for (const part of document.song.parts) {
    if (!impact.parts.has(part.partId)) continue;
    const positions = new Set<number>();
    for (const origin of impact.positions.get(part.partId) ?? []) {
      for (let m = Math.max(0, origin - 1); m <= Math.min(part.measures.length - 1, origin + 2); m++) positions.add(m);
      // Empty imported bars have no written partner; inspect the next actual
      // voice boundary too, without traversing unrelated populated measures.
      const voices = part.measures[Math.min(origin, part.measures.length - 1)]?.voices.length ?? 0;
      for (let voice = 0; voice < voices; voice++) {
        for (const direction of [-1, 1] as const) {
          for (let m = origin + direction; m >= 0 && m < part.measures.length; m += direction) {
            if (part.measures[m].voices[voice]?.beats.length) { positions.add(m); break; }
          }
        }
      }
    }
    for (const m of [...positions].sort((a, b) => a - b))
      part.measures[m].voices.forEach((voice, v) =>
        voice.beats.forEach((beat, b) => {
          if (part.measures[m].rest || voice.rest || beat.rest || beat.deadSlapped) return;
          for (const note of beat.notes) {
            if (note.rest || (!note.tie && !note.hp)) continue;
            const selection = {
              partId: part.partId,
              measure: m,
              voice: v,
              beat: b,
              string: percussionLane(part, note),
            };
            if (note.tie) {
              const previous = neighbor(part, selection, -1);
              const origin =
                previous && noteOnLane(part, previous.beat, selection.string);
              if (
                !origin ||
                origin.dead ||
                note.dead ||
                origin.fret !== note.fret
              ) {
                delete note.tie;
                touch(document, impact, part, m);
              }
            }
            if (note.hp) {
              const next = neighbor(part, selection, 1);
              const destination =
                next && noteOnLane(part, next.beat, selection.string);
              if (
                !destination ||
                destination.dead ||
                note.dead ||
                destination.fret === note.fret
              ) {
                delete note.hp;
                touch(document, impact, part, m);
              }
            }
          }
        }),
      );
  }
}
export function applyCommand(
  document: ScoreDocument,
  selection: ScoreSelection,
  command: EditCommand,
  impact: EditImpact,
): ScoreSelection {
  const after = { ...selection };
  if (command.type === "shiftDynamics") {
    const { steps, endMeasure } = command;
    const part = document.song.parts.find(item => item.partId === selection.partId)!;
    if (!integer(endMeasure, selection.measure, part.measures.length - 1) || !integer(steps, -7, 7) || !steps)
      throw new Error("力度调整范围或档位无效");
    impact.fromMeasure = Number.MAX_SAFE_INTEGER;
    for (let index = selection.measure; index <= endMeasure; index++) {
      if (shiftMeasureDynamics(part.measures[index], steps)) touch(document, impact, part, index);
    }
    return after;
  }
  if (command.type === "text") {
    const value = command.value.trim().slice(0, 200);
    if (!value) throw new Error(command.field === "title" ? "曲名不能为空" : "音轨名称不能为空");
    if (command.field === "title") document.song.title = value;
    else {
      const part = document.song.parts.find(part => part.partId === selection.partId)!;
      part.name = value;
      impact.parts.add(part.partId);
    }
    impact.layout = "none";
    impact.playback = false;
    impact.metadataChanged = true;
    return after;
  }
  const initial = target(document, selection, impact);
  if (command.type === "tempo") {
    if (!Number.isFinite(command.bpm) || command.bpm < 20 || command.bpm > 400)
      throw new Error("速度需要在 20–400 BPM 之间");
    for (const part of document.song.parts) {
      part.automations ??= {};
      const tempos = part.automations.tempo ?? part.automations.tempos ?? [];
      const existing = tempos.find(
        (tempo) =>
          (tempo.measure ?? 0) === selection.measure &&
          (tempo.position ?? 0) === 0,
      );
      if (existing?.bpm === command.bpm && existing.type === 4 && !existing.dotted) continue;
      const next = tempos.filter(
        (tempo) =>
          (tempo.measure ?? 0) !== selection.measure ||
          (tempo.position ?? 0) !== 0,
      );
      const updated = {
        ...existing,
        measure: selection.measure,
        position: 0,
        bpm: command.bpm,
        type: 4,
      };
      delete updated.dotted;
      next.push(updated);
      next.sort(
        (a, b) =>
          (a.measure ?? 0) - (b.measure ?? 0) ||
          (a.position ?? 0) - (b.position ?? 0),
      );
      part.automations.tempo = next;
      if (part.automations.tempos) part.automations.tempos = copy(next);
      touch(document, impact, part, selection.measure);
    }
    impact.layout = "score";
    return after;
  }
  if (command.type === "replaceVoice" || command.type === "addVoiceContent") {
    const voiceIndex = command.type === "addVoiceContent" ? initial.measure.voices.length : selection.voice;
    if (voiceIndex >= 4 || voiceIndex < 0 || (command.type === "replaceVoice" && !initial.measure.voices[voiceIndex])) throw new Error("声部位置无效或超过四声部限制");
    const beats = copy(command.beats);
    const expected = fraction(...signatureAt(initial.part, selection.measure));
    let used: Fraction = [0, 1];
    for (const beat of beats) {
      if (!denominators.includes(beat.type) || compare(beat.duration, notatedDuration(beat)) !== 0) throw new Error("节拍时值与记谱不一致");
      used = add(used, beatDuration(beat));
      const lanes = new Set<number>();
      for (const note of beat.notes) {
        if (note.rest) continue;
        if (!integer(note.fret!, 0, noteInputMaximum(initial.part))) throw new Error("音符超出音域");
        if (!integer(note.string ?? 0, 0, initial.part.strings - 1)) throw new Error("弦编号无效");
        if (typeof note.velocity === "number" && !integer(note.velocity, 1, 127)) throw new Error("力度须为 1–127");
        const lane = initial.part.instrumentId === 1024 || isPitchedPart(initial.part) ? note.fret! : note.string ?? 0;
        if (lanes.has(lane)) throw new Error("同一和弦不能重复使用同一弦或鼓件");
        lanes.add(lane);
      }
    }
    if (compare(used, expected) !== 0) throw new Error("声部总时值必须与当前拍号一致");
    openMeasure(initial.measure);
    const old = initial.measure.voices[voiceIndex];
    initial.measure.voices[voiceIndex] = { ...old, beats };
    delete initial.measure.voices[voiceIndex].rest;
    initial.ids.voices[voiceIndex] = { id: initial.ids.voices[voiceIndex]?.id ?? entityId(document), beats: beats.map((beat) => identifyBeat(document, beat)) };
    after.voice = voiceIndex;
    after.beat = 0;
    impact.structureChanged = true;
    return after;
  }
  const { part, voice, beat, beatIds } = ensureBeat(
    document,
    selection,
    impact,
  );
  const noteIndex = selectedNoteIndex(part, selection);
  const note = noteIndex >= 0 ? beat.notes[noteIndex] : undefined;
  if (command.type === "chord") {
    const value = command.value.trim();
    if (value.length > 64 || /[\r\n]/u.test(value)) throw new Error("和弦标记无效");
    const previous = beat.chord?.name ?? (typeof beat.chord?.text === "string" ? beat.chord.text : beat.chord?.text.text);
    if (value === previous) return after;
    if (value) beat.chord = { text: value };
    else delete beat.chord;
    impact.playback = false;
    return after;
  }
  if (command.type === "velocity") {
    if (!note || !integer(command.velocity, 1, 127)) throw new Error("力度需要有效音符和 1–127 数值");
    note.velocity = command.velocity;
  } else if (command.type === "fret") {
    const percussion = part.instrumentId === 1024;
    if (
      !integer(
        command.fret,
        0,
        noteInputMaximum(part),
      )
    )
      throw new Error("品位或 MIDI 音高超出音轨范围");
    openMeasure(initial.measure);
    if (voice.rest) {
      for (const other of voice.beats) other.rest = true;
      delete voice.rest;
    }
    if (beat.rest) {
      beat.notes = [];
      beatIds.notes = [];
      delete beat.deadSlapped;
    }
    const lane = percussion ? drumString(command.fret, true) : selection.string;
    const existingIndex = percussion
      ? beat.notes.findIndex(
          (candidate) =>
            !candidate.rest && drumString(candidate.fret!, true) === lane,
        )
      : beat.rest ? -1 : noteIndex;
    const existing = beat.notes[existingIndex];
    const previousPitch = existing?.fret;
    if (isPitchedPart(part) && beat.notes.some((note, index) => index !== existingIndex && !note.rest && note.fret === command.fret))
      throw new Error("同一和弦不能重复使用同一音高");
    if (existing?.fret === command.fret && !existing.dead && !beat.rest)
      return after;
    if (existing) {
      existing.fret = command.fret;
      delete existing.tie;
      delete existing.dead;
    } else {
      if (beat.notes.filter(sounding).length >= 32) throw new Error("每个和弦最多支持 32 个音符");
      // Remove rest placeholders, preserving IDs of all sounding chord members.
      for (let index = beat.notes.length - 1; index >= 0; index--)
        if (beat.notes[index].rest) {
          beat.notes.splice(index, 1);
          beatIds.notes.splice(index, 1);
        }
      beat.notes.push({
        fret: command.fret,
        string: percussion ? 0 : selection.string,
      });
      beatIds.notes.push(entityId(document));
      if (isPitchedPart(part)) after.note = beat.notes.length - 1;
    }
    delete beat.rest;
    after.string = lane;
    carryTiedPitch(
      document,
      part,
      { ...selection, string: lane },
      command.fret,
      impact,
      isPitchedPart(part) ? previousPitch ?? command.fret : lane,
    );
    reconcileRelationships(document, impact);
  } else if (command.type === "duration") {
    if (!denominators.includes(command.denominator))
      throw new Error("音符时值无效");
    if (beat.type !== command.denominator) {
      beat.type = command.denominator;
      beat.duration = notatedDuration(beat);
    }
  } else throw new Error("不支持的曲谱操作");
  return after;
}

function percussionLane(part: RawPart, note: RawNote): number {
  return part.instrumentId === 1024
    ? drumString(note.fret!, true)
    : isPitchedPart(part) ? note.fret ?? 60 : (note.string ?? 0);
}
