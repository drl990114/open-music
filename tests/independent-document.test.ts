import { describe, expect, it } from "vitest";
import { applyPatches } from "immer";
import { ScoreDocumentSession, selectedBeat, type EditCommand, type ScoreSelection } from "../packages/engine/src/document";
import type { RawBeat, SongDocument } from "../packages/engine/src/model/score";

const quarter = (fret = 0, string = 0): RawBeat => ({
  type: 4,
  duration: [1, 4],
  notes: [{ fret, string }],
});
function score(): SongDocument {
  return {
    title: "Independent study",
    artist: "Local author",
    source: "file",
    songId: 0,
    revisionId: 0,
    defaultTrack: 17,
    parts: [17, 42].map((partId) => ({
      partId,
      name: `Track ${partId}`,
      instrumentId: 27,
      strings: 6,
      frets: 24,
      tuning: [64, 59, 55, 50, 45, 40],
      automations: {
        tempo: [
          { measure: 0, position: 0, bpm: 120, type: 4 },
          { measure: 2, position: 0, bpm: 90, type: 4 },
        ],
      },
      measures: Array.from({ length: 3 }, (_, measure) => ({
        ...(measure === 0 ? { signature: [4, 4] as [number, number] } : {}),
        voices: [{ beats: [quarter(), quarter(2), quarter(4), quarter(5)] }],
      })),
    })),
  };
}

const make = () => new ScoreDocumentSession(score(), 1);
const transact = (session: ScoreDocumentSession, command: EditCommand, selection: ScoreSelection = session.selection) => session.applyTransaction([{ selection, command }]);
const beat = (session: ScoreDocumentSession) => selectedBeat(session.song, session.selection)!;

describe("immutable score document transactions", () => {
  it("preserves extensions, source snapshots, structural sharing and stable note identities", () => {
    const input = score();
    Object.assign(input, { extension: { source: "keep" } });
    Object.assign(input.parts[0].measures[0].voices[0].beats[0].notes[0], { extension: { metadata: [7] } });
    const before = structuredClone(input), session = new ScoreDocumentSession(input, 1), original = session.song;
    const ids = session.getSelectionIds();
    expect(transact(session, { type: "fret", fret: 7 })).toBe(true);
    expect(input).toEqual(before);
    expect(session.song.parts[1]).toBe(original.parts[1]);
    expect(session.song.parts[0].measures[1]).toBe(original.parts[0].measures[1]);
    expect(beat(session).notes[0]).toMatchObject({ fret: 7, extension: { metadata: [7] } });
    expect(session.getSelectionIds()).toEqual(ids);
    expect(Object.isFrozen(beat(session).notes[0])).toBe(true);
    expect(() => { session.song.title = "mutation"; }).toThrow();
    expect(original).toEqual(before);
  });

  it("emits exact document patches and selected source-measure invalidation", () => {
    const session = make(), original = session.song, measureId = session.getSelectionIds()!.measureId;
    transact(session, { type: "fret", fret: 12 });
    expect(session.lastChange).toMatchObject({ baseRevision: 0, revision: 1, changedPartIds: [17], changedMeasureIds: [measureId], fromMeasure: 0, layout: "measures", playback: true });
    expect(applyPatches(original, [...session.lastChange!.documentPatches])).toEqual(session.song);
    expect(session.state).toMatchObject({ revision: 1 });
    for (const flag of ["active", "canUndo", "canRedo", "dirty"]) expect(flag in session.state).toBe(false);
  });

  it("publishes all operations together and rolls back validation failures without changing IDs", () => {
    const session = make(), original = session.song, identity = session.identitySnapshot;
    expect(() => session.applyTransaction([
      { selection: session.selection, command: { type: "fret", fret: 12 } },
      { selection: { ...session.selection, beat: 1 }, command: { type: "fret", fret: 1000 } },
    ])).toThrow("超出");
    expect(session.song).toBe(original); expect(session.identitySnapshot).toBe(identity); expect(session.revision).toBe(0); expect(session.lastChange).toBeUndefined();
    session.applyTransaction([
      { selection: session.selection, command: { type: "fret", fret: 8 } },
      { selection: { ...session.selection, beat: 1 }, command: { type: "velocity", velocity: 100 } },
    ]);
    expect(session.revision).toBe(1);
    expect(session.song.parts[0].measures[0].voices[0].beats[0].notes[0].fret).toBe(8);
    expect(session.song.parts[0].measures[0].voices[0].beats[1].notes[0].velocity).toBe(100);
  });

  it("rejects stale or out-of-range transaction addresses and excessive batches atomically", () => {
    const session = make(), original = session.song;
    for (const selection of [{ ...session.selection, measure: 9 }, { ...session.selection, partId: 999 }, { ...session.selection, beat: -1 }])
      expect(() => transact(session, { type: "velocity", velocity: 20 }, selection)).toThrow("失效");
    expect(() => session.applyTransaction(Array.from({ length: 257 }, () => ({ selection: session.selection, command: { type: "fret" as const, fret: 3 } })))).toThrow("256");
    expect(session.song).toBe(original); expect(session.revision).toBe(0);
  });

  it("keeps no-op batches and selection changes free from document revisions", () => {
    const session = make(), original = session.song;
    expect(session.applyTransaction([])).toBe(false);
    expect(transact(session, { type: "text", field: "title", value: original.title })).toBe(false);
    session.select({ ...session.selection, beat: 1 });
    expect(session.selection.beat).toBe(1); expect(session.song).toBe(original); expect(session.revision).toBe(0);
    for (const method of ["apply", "copy", "move", "undo", "redo"]) expect(method in session).toBe(false);
  });

  it("replaces voice content with fresh note IDs while retaining the voice identity", () => {
    const session = make(), identity = session.identitySnapshot;
    const oldVoice = identity.entities[17].measures[0].voices[0];
    transact(session, { type: "replaceVoice", beats: [quarter(3), quarter(5), quarter(7), quarter(9)] });
    const voice = session.identitySnapshot.entities[17].measures[0].voices[0];
    expect(voice.id).toBe(oldVoice.id);
    expect(voice.beats.flatMap(beat => beat.notes).every(id => !oldVoice.beats.flatMap(beat => beat.notes).includes(id))).toBe(true);
    expect(session.identitySnapshot.nextId).toBeGreaterThan(identity.nextId);
    expect(session.lastChange?.structureChanged).toBe(true);
    expect(session.identitySnapshot.entities[42]).toBe(identity.entities[42]);
  });

  it("requires complete valid musical durations in replacement and duration transactions", () => {
    const session = make(), original = session.song;
    expect(() => transact(session, { type: "replaceVoice", beats: [quarter()] })).toThrow("总时值");
    expect(() => transact(session, { type: "duration", denominator: 8 })).toThrow("时值");
    expect(session.song).toBe(original); expect(session.revision).toBe(0);
    const song = score();
    song.parts[0].measures[0].voices[0].beats = [{ ...quarter(), type: 2, duration: [1, 2] }, quarter(2), quarter(4)];
    const balanced = new ScoreDocumentSession(song, 1);
    balanced.applyTransaction([
      { selection: balanced.selection, command: { type: "duration", denominator: 4 } },
      { selection: { ...balanced.selection, beat: 1 }, command: { type: "duration", denominator: 2 } },
    ]);
    expect(balanced.revision).toBe(1);
  });

  it("keeps metadata changes out of audio/layout invalidation", () => {
    const session = make();
    transact(session, { type: "text", field: "title", value: "New title" });
    expect(session.lastChange).toMatchObject({ metadataChanged: true, layout: "none", playback: false, changedPartIds: [] });
    transact(session, { type: "text", field: "track", value: "Lead" });
    expect(session.lastChange).toMatchObject({ layout: "none", playback: false, changedPartIds: [17] });
    expect(session.song.parts[0].name).toBe("Lead");
  });

  it("hydrates stable document identities and rejects incompatible recovery before loading", () => {
    const session = make(), selection = { ...session.selection, beat: 2 };
    const loaded = new ScoreDocumentSession(session.song, 2, { identity: session.identitySnapshot, selection });
    expect(loaded.identitySnapshot).toEqual(session.identitySnapshot); expect(loaded.selection).toEqual(selection);
    const broken = structuredClone(session.identitySnapshot); delete broken.entities[17];
    expect(() => new ScoreDocumentSession(session.song, 3, { identity: broken })).toThrow();
  });
});
