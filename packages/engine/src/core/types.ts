import type { Patch } from "immer";
import type { RawBeat, SongDocument } from "../model/score.ts";

/** Addresses always refer to written music, before repeat expansion. */
export interface ScoreSelection {
  partId: number;
  measure: number;
  voice: number;
  beat: number;
  string: number;
  /** Source notes-array index for non-stringed instruments. Omit for legacy first-note selection. */
  note?: number;
}
/** Operations for local edits and reviewed AI proposals. */
export type EditCommand =
  | { type: "shiftDynamics"; endMeasure: number; steps: number }
  | { type: "fret"; fret: number }
  | { type: "velocity"; velocity: number }
  | { type: "chord"; value: string }
  | { type: "replaceVoice"; beats: RawBeat[] }
  | { type: "addVoiceContent"; beats: RawBeat[] }
  | { type: "duration"; denominator: number }
  | { type: "tempo"; bpm: number }
  | { type: "text"; field: "title" | "track"; value: string };
export interface DocumentState {
  session: number;
  revision: number;
  structureRevision: number;
  selection: ScoreSelection;
  selectionIds?: SelectionIds;
}
export interface SelectionIds {
  partId: string;
  measureId: string;
  voiceId: string;
  beatId: string;
  noteId?: string;
}
export interface BeatIdentity {
  id: string;
  notes: string[];
}
export interface VoiceIdentity {
  id: string;
  beats: BeatIdentity[];
}
export interface MeasureIdentity {
  id: string;
  voices: VoiceIdentity[];
}
export interface PartIdentity {
  id: string;
  measures: MeasureIdentity[];
}
export interface DocumentIdentity {
  version: 1;
  entities: Record<number, PartIdentity>;
  nextId: number;
  namespace: string;
}
export interface ScoreDocument extends DocumentIdentity {
  song: SongDocument;
}
export interface ChangeSet {
  baseRevision: number;
  revision: number;
  changedPartIds: readonly number[];
  changedMeasureIds: readonly string[];
  /** Earliest written bar that needs dependent layout/timeline reconsideration. */
  fromMeasure: number;
  structureChanged: boolean;
  metadataChanged: boolean;
  layout: "none" | "measures" | "score";
  playback: boolean;
  /** Paths are relative to SongDocument, never to the private identity topology. */
  documentPatches: readonly Patch[];
}
export interface EditImpact {
  parts: Set<number>;
  measures: Set<string>;
  positions: Map<number, Set<number>>;
  fromMeasure: number;
  structureChanged: boolean;
  metadataChanged: boolean;
  layout: ChangeSet["layout"];
  playback: boolean;
}
