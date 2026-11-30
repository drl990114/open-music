import type { RawBeat, RawMeasure, SongDocument } from "../model/score.ts";
import type {
  BeatIdentity,
  DocumentIdentity,
  MeasureIdentity,
  ScoreDocument,
} from "./types.ts";

export function entityId(document: ScoreDocument): string {
  return `${document.namespace}:${document.nextId++}`;
}
export function identifyBeat(
  document: ScoreDocument,
  beat: RawBeat,
): BeatIdentity {
  return {
    id: entityId(document),
    notes: beat.notes.map(() => entityId(document)),
  };
}
export function identifyMeasure(
  document: ScoreDocument,
  measure: RawMeasure,
): MeasureIdentity {
  return {
    id: entityId(document),
    voices: measure.voices.map((voice) => ({
      id: entityId(document),
      beats: voice.beats.map((beat) => identifyBeat(document, beat)),
    })),
  };
}
export function createDocument(
  song: SongDocument,
  namespace: string,
): ScoreDocument {
  const document: ScoreDocument = {
    version: 1,
    song,
    entities: {},
    nextId: 0,
    namespace,
  };
  for (const part of song.parts)
    document.entities[part.partId] = {
      id: entityId(document),
      measures: part.measures.map((measure) =>
        identifyMeasure(document, measure),
      ),
    };
  return document;
}

export function validateIdentity(
  identity: DocumentIdentity,
  song: SongDocument,
): void {
  const invalid = () => {
    throw new Error("编辑草稿的实体标识无效");
  };
  if (
    identity?.version !== 1 ||
    typeof identity.namespace !== "string" ||
    !identity.namespace ||
    !Number.isSafeInteger(identity.nextId) ||
    identity.nextId < 0 ||
    !identity.entities ||
    Object.keys(identity.entities).length !== song.parts.length
  )
    invalid();
  const seen = new Set<string>();
  const check = (id: string) => {
    if (typeof id !== "string" || !id || seen.has(id)) invalid();
    const prefix = identity.namespace + ":";
    const index = id.startsWith(prefix) ? Number(id.slice(prefix.length)) : NaN;
    if (!Number.isSafeInteger(index) || index < 0 || index >= identity.nextId)
      invalid();
    seen.add(id);
  };
  for (const part of song.parts) {
    const p = identity.entities[part.partId];
    if (
      !p ||
      !Array.isArray(p.measures) ||
      p.measures.length !== part.measures.length
    )
      invalid();
    check(p.id);
    part.measures.forEach((measure, m) => {
      const row = p.measures[m];
      if (
        !row ||
        !Array.isArray(row.voices) ||
        row.voices.length !== measure.voices.length
      )
        invalid();
      check(row.id);
      measure.voices.forEach((voice, v) => {
        const lane = row.voices[v];
        if (
          !lane ||
          !Array.isArray(lane.beats) ||
          lane.beats.length !== voice.beats.length
        )
          invalid();
        check(lane.id);
        voice.beats.forEach((beat, b) => {
          const item = lane.beats[b];
          if (
            !item ||
            !Array.isArray(item.notes) ||
            item.notes.length !== beat.notes.length
          )
            invalid();
          check(item.id);
          item.notes.forEach(check);
        });
      });
    });
  }
}
