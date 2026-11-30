import {
  enablePatches,
  freeze,
  produceWithPatches,
  type Patch,
} from "immer";
import type { RawBeat, SongDocument } from "../model/score.ts";
import {
  applyCommand,
  impactAt,
  reconcileRelationships,
  validateDocument,
} from "./commands.ts";
import { createDocument, validateIdentity } from "./identity.ts";
import { clampSelection, selectedNoteIndex, signatureAt } from "./selection.ts";
import { add, beatDuration, compare, fraction } from "./rational.ts";
import type {
  ChangeSet,
  DocumentIdentity,
  EditCommand,
  EditImpact,
  DocumentState,
  ScoreDocument,
  ScoreSelection,
  SelectionIds,
} from "./types.ts";

enablePatches();
let namespaceSequence = 0;
/** Immutable score documents and atomic AI transactions. No renderer or audio dependency. */
export class ScoreDocumentSession {
  selection: ScoreSelection;
  revision = 0;
  structureRevision = 0;
  lastChange: ChangeSet | undefined;
  private value: ScoreDocument;
  private identityCache: DocumentIdentity | undefined;

  constructor(
    song: SongDocument,
    readonly id: number,
    recovery?: { identity?: DocumentIdentity; selection?: ScoreSelection },
  ) {
    validateDocument(song);
    if (recovery?.identity) validateIdentity(recovery.identity, song);
    const snapshot = structuredClone(song);
    this.value = freeze(
      recovery?.identity
        ? { ...structuredClone(recovery.identity), song: snapshot }
        : createDocument(snapshot, `score-${id}-${++namespaceSequence}`),
      true,
    );
    this.selection = clampSelection(
      song,
      recovery?.selection ?? {
        partId: song.defaultTrack,
        measure: 0,
        voice: 0,
        beat: 0,
        string: 0,
      },
    );
  }
  get song(): SongDocument {
    return this.value.song;
  }
  get document(): ScoreDocument {
    return this.value;
  }
  get identitySnapshot(): DocumentIdentity {
    const value = this.value;
    if (
      this.identityCache?.entities !== value.entities ||
      this.identityCache.nextId !== value.nextId ||
      this.identityCache.namespace !== value.namespace
    )
      this.identityCache = freeze(
        {
          version: 1,
          entities: value.entities,
          nextId: value.nextId,
          namespace: value.namespace,
        },
        true,
      );
    return this.identityCache;
  }
  get state(): DocumentState {
    return {
      session: this.id,
      revision: this.revision,
      structureRevision: this.structureRevision,
      selection: { ...this.selection },
      selectionIds: this.getSelectionIds(),
    };
  }
  getSelectionIds(selection = this.selection): SelectionIds | undefined {
    const part = this.value.entities[selection.partId],
      measure = part?.measures[selection.measure];
    const voice = measure?.voices[selection.voice],
      beat = voice?.beats[selection.beat];
    if (!part || !measure || !voice || !beat) return undefined;
    const rawPart = this.song.parts.find(
      (candidate) => candidate.partId === selection.partId,
    )!;
    const note = selectedNoteIndex(rawPart, selection);
    return {
      partId: part.id,
      measureId: measure.id,
      voiceId: voice.id,
      beatId: beat.id,
      noteId: note < 0 ? undefined : beat.notes[note],
    };
  }
  getEntityId(
    entity: keyof SelectionIds,
    selection = this.selection,
  ): string | undefined {
    return this.getSelectionIds(selection)?.[entity];
  }
  select(selection: ScoreSelection): void {
    this.selection = clampSelection(this.song, selection);
  }
  private change(impact: EditImpact, patches: Patch[]): void {
    if (impact.structureChanged) this.structureRevision++;
    this.lastChange = freeze(
      {
        baseRevision: this.revision,
        revision: this.revision + 1,
        changedPartIds: [...impact.parts],
        changedMeasureIds: [...impact.measures],
        fromMeasure: impact.fromMeasure,
        structureChanged: impact.structureChanged,
        metadataChanged: impact.metadataChanged,
        layout: impact.layout,
        playback: impact.playback,
        documentPatches: patches
          .filter((patch) => patch.path[0] === "song")
          .map((patch) => ({ ...patch, path: patch.path.slice(1) })),
      },
      true,
    );
    this.revision++;
  }
  /** Apply a reviewed AI proposal atomically. The host stores candidate/history snapshots. */
  applyTransaction(entries: readonly { selection: ScoreSelection; command: EditCommand }[]): boolean {
    if (!entries.length) return false;
    if (entries.length > 256) throw new Error("一次编辑最多 256 个操作");
    const before = { ...this.selection };
    const impact = impactAt(before);
    impact.fromMeasure = Number.MAX_SAFE_INTEGER;
    impact.playback = false;
    impact.layout = "none";
    let after = before;
    const [next, forward] = produceWithPatches(this.value, (draft) => {
      for (const entry of entries) {
        const selection = clampSelection(draft.song, entry.selection);
        if ((Object.keys(selection) as (keyof ScoreSelection)[]).some((key) => selection[key] !== entry.selection[key])) throw new Error("编辑目标已失效");
        const nextImpact = impactAt(selection);
        after = applyCommand(draft, selection, entry.command, nextImpact);
        for (const id of nextImpact.parts) impact.parts.add(id);
        for (const id of nextImpact.measures) impact.measures.add(id);
        for (const [partId, positions] of nextImpact.positions) {
          const combined = impact.positions.get(partId) ?? new Set<number>();
          for (const position of positions) combined.add(position);
          impact.positions.set(partId, combined);
        }
        impact.fromMeasure = Math.min(impact.fromMeasure, nextImpact.fromMeasure);
        impact.playback ||= nextImpact.playback;
        impact.metadataChanged ||= nextImpact.metadataChanged;
        impact.structureChanged ||= nextImpact.structureChanged;
        if (nextImpact.layout === "score" || (nextImpact.layout === "measures" && impact.layout === "none")) impact.layout = nextImpact.layout;
      }
      if (impact.structureChanged) reconcileRelationships(draft, impact);
      for (const entry of entries) {
        if (entry.command.type !== "duration") continue;
        const part = draft.song.parts.find((item) => item.partId === entry.selection.partId)!;
        const voice = part.measures[entry.selection.measure].voices[entry.selection.voice];
        const duration = voice.beats.reduce((total, beat) => add(total, beatDuration(beat)), [0, 1] as [number, number]);
        if (compare(duration, fraction(...signatureAt(part, entry.selection.measure))) !== 0) throw new Error("编辑后的声部时值与当前拍号不一致");
      }
      validateDocument(draft.song);
    });
    if (!forward.length) return false;
    if (impact.fromMeasure === Number.MAX_SAFE_INTEGER) impact.fromMeasure = 0;
    after = clampSelection(next.song, after);
    this.value = next;
    this.selection = after;
    this.change(impact, forward);
    return true;
  }

}

export const durationValue = (beat: RawBeat): number =>
  beat.graceNote ? 0 : beat.duration[0] / beat.duration[1];
