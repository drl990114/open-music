import { describe, expect, it } from "vitest";
import { ScoreDocumentSession } from "@local-score/engine/document";
import { createScoreSnapshot, createEditContext, createEditProposal, applyEditProposal, AiEditOperationsSchema } from "@local-score/score-tools/edits";
import { scoreFixture } from "./score-fixture";
import { compilePerformance } from "@local-score/engine/independent/performance";

describe("reviewed score editing", () => {
  it("changes only the title without reporting the selected measure as edited", () => {
    const base = createScoreSnapshot(scoreFixture(), 7);
    const result = applyEditProposal(base, createEditProposal({ snapshot: base, operations: {
      operations: [{ type: "setTitle", value: "Renamed score" }],
    } }));
    expect(result.snapshot.song.title).toBe("Renamed score");
    expect(result.snapshot.song.parts).toEqual(base.song.parts);
    expect(result.snapshot.editorRevision).toBe(8);
    expect(result.changeSet).toMatchObject({
      changedPartIds: [], changedMeasureIds: [], metadataChanged: true,
      layout: "none", playback: false,
    });
  });
  it("renames a track without reporting any of its measures as edited", () => {
    const base = createScoreSnapshot(scoreFixture());
    const part = base.song.parts[0];
    const result = applyEditProposal(base, createEditProposal({ snapshot: base, operations: {
      operations: [{ type: "setTrackName", partId: base.identity.entities[part.partId].id, value: "Renamed track" }],
    } }));
    expect(result.snapshot.song.parts[0].name).toBe("Renamed track");
    expect(result.snapshot.song.parts[0].measures).toEqual(part.measures);
    expect(result.changeSet).toMatchObject({
      changedPartIds: [part.partId], changedMeasureIds: [], metadataChanged: true,
      layout: "none", playback: false,
    });
  });
  it.each([false, true])("reports only the actual measure when mixing a title and note edit (title first: %s)", titleFirst => {
    const base = createScoreSnapshot(scoreFixture());
    const measures = base.identity.entities[3].measures;
    const title = { type: "setTitle" as const, value: "Renamed score" };
    const note = { type: "setFret" as const, noteId: measures[1].voices[0].beats[0].notes[0], fret: 7 };
    const result = applyEditProposal(base, createEditProposal({ snapshot: base, operations: {
      operations: titleFirst ? [title, note] : [note, title],
    } }));
    expect(result.snapshot.song.title).toBe("Renamed score");
    expect(result.snapshot.song.parts[0].measures[0]).toEqual(base.song.parts[0].measures[0]);
    expect(result.snapshot.song.parts[0].measures[1].voices[0].beats[0].notes[0].fret).toBe(7);
    expect(result.changeSet).toMatchObject({
      changedMeasureIds: [measures[1].id], metadataChanged: true,
      layout: "measures", playback: true,
    });
  });
  it("does not create a revision or undo entry for an unchanged title", () => {
    const session = new ScoreDocumentSession(scoreFixture(), 1);
    expect(session.applyTransaction([{ selection: session.selection, command: {
      type: "text", field: "title", value: session.song.title,
    } }])).toBe(false);
    expect(session.revision).toBe(0);
    expect(session.lastChange).toBeUndefined();
  });
  it("applies multiple stable-ID operations as one revision and leaves its base untouched", () => {
    const base = createScoreSnapshot(scoreFixture(), 7);
    const ids = base.identity.entities[3];
    const proposal = createEditProposal({ snapshot: base, operations: { operations: [
      { type: "setFret", noteId: ids.measures[0].voices[0].beats[0].notes[0], fret: 7 },
      { type: "setTitle", value: "Current edited score" },
    ] } });
    const result = applyEditProposal(base, proposal);
    expect(result.snapshot.editorRevision).toBe(8);
    expect(result.snapshot.song.title).toBe("Current edited score");
    expect(result.snapshot.song.parts[0].measures[0].voices[0].beats[0].notes[0].fret).toBe(7);
    expect(base.song.title).toBe("Original export study");
    expect(result.snapshot.identity).toEqual(base.identity);
    expect(result.changeSet?.playback).toBe(true);
    expect(result.changeSet?.layout).toBe("measures");
    expect(result.changeSet?.changedMeasureIds).toContain(ids.measures[0].id);
  });
  it("rejects stale revisions, changed documents, foreign IDs and operations outside the chosen measure", () => {
    const base = createScoreSnapshot(scoreFixture());
    const ids = base.identity.entities[3];
    const proposal = createEditProposal({ snapshot: base, scope: { measureIds: [ids.measures[0].id] }, operations: { operations: [{ type: "setFret", noteId: ids.measures[1].voices[0].beats[0].notes[0], fret: 9 }] } });
    expect(() => applyEditProposal(base, proposal)).toThrow("超出");
    expect(() => applyEditProposal({ ...base, editorRevision: 1 }, proposal)).toThrow("变化");
    expect(() => applyEditProposal({ ...base, song: { ...base.song, title: "Changed" } }, proposal)).toThrow("变化");
    expect(() => createEditContext(base, { measureIds: ["foreign"] })).toThrow("限定小节");
    expect(() => AiEditOperationsSchema.parse({ operations: [{ type: "eval", code: "fetch('secret')" }] })).toThrow();
  });
  it("rejects a tied-note propagation that would escape the selected range", () => {
    const song = scoreFixture();
    song.parts[0].measures[0].voices[0].beats[3].notes[0].fret = 3;
    song.parts[0].measures[1].voices[0].beats[0].notes[0] = { fret: 3, string: 0, tie: true };
    const base = createScoreSnapshot(song);
    const identity = base.identity.entities[3];
    const proposal = createEditProposal({ snapshot: base, scope: { measureIds: [identity.measures[0].id] }, operations: { operations: [{ type: "setFret", noteId: identity.measures[0].voices[0].beats[3].notes[0], fret: 5 }] } });
    expect(() => applyEditProposal(base, proposal)).toThrow("超出");
    expect(base.song.parts[0].measures[1].voices[0].beats[0].notes[0].fret).toBe(3);
  });
  it("commits a transaction once and rolls back every operation on failure", () => {
    const session = new ScoreDocumentSession(scoreFixture(), 1);
    const selection = session.selection;
    session.applyTransaction([{ selection, command: { type: "fret", fret: 6 } }, { selection, command: { type: "text", field: "title", value: "New" } }]);
    expect(session.revision).toBe(1);
    const current = session.song;
    expect(() => session.applyTransaction([{ selection, command: { type: "text", field: "title", value: "Partial" } }, { selection, command: { type: "fret", fret: 99 } }])).toThrow();
    expect(session.song).toBe(current);
  });
  it("applies softer dynamics to actual performance events", () => {
    const base = createScoreSnapshot(scoreFixture());
    const noteId = base.identity.entities[3].measures[0].voices[0].beats[0].notes[0];
    const changed = applyEditProposal(base, createEditProposal({ snapshot: base, operations: { operations: [{ type: "setVelocity", noteId, velocity: 35 }] } }));
    const before = compilePerformance(base.song).events.find((event) => event.type === "note");
    const after = compilePerformance(changed.snapshot.song).events.find((event) => event.type === "note");
    expect(before?.type).toBe("note"); expect(after?.type).toBe("note");
    if (before?.type === "note" && after?.type === "note") expect(after.velocity).toBeLessThan(before.velocity);
  });
  it("replaces a selected voice, preserves metadata and other measures, and can add an arrangement voice", () => {
    const song = scoreFixture();
    Object.assign(song.parts[0].measures[0], { privateMetadata: { keep: true } });
    Object.assign(song.parts[0].measures[0].voices[0], { voiceLabel: "Preserved" });
    const base = createScoreSnapshot(song);
    const measure = base.identity.entities[3].measures[0];
    const replacement = AiEditOperationsSchema.parse({ operations: [{ type: "replaceVoice", voiceId: measure.voices[0].id, beats: [{ type: 1, duration: [1, 1], notes: [{ fret: 5, string: 0, velocity: 50 }] }] }] });
    const result = applyEditProposal(base, createEditProposal({ snapshot: base, scope: { measureIds: [measure.id] }, operations: replacement }));
    expect(result.snapshot.song.parts[0].measures[0]).toMatchObject({ privateMetadata: { keep: true }, voices: [{ voiceLabel: "Preserved" }] });
    expect(result.snapshot.song.parts[0].measures[1]).toEqual(base.song.parts[0].measures[1]);
    expect(result.snapshot.identity!.entities[3].measures[0].voices[0].id).toBe(measure.voices[0].id);
    expect(result.snapshot.identity!.entities[3].measures[0].voices[0].beats[0].id).not.toBe(measure.voices[0].beats[0].id);
    const added = applyEditProposal(result.snapshot, createEditProposal({ snapshot: result.snapshot, scope: { measureIds: [measure.id] }, operations: AiEditOperationsSchema.parse({ operations: [{ type: "addVoice", measureId: measure.id, beats: [{ type: 1, duration: [1, 1], notes: [{ fret: 3, string: 1 }] }] }] }) }));
    expect(added.snapshot.song.parts[0].measures[0].voices).toHaveLength(2);
    expect(added.snapshot.song.parts[0].measures[1].voices).toHaveLength(1);
  });
  it("includes adjacent read-only context and rejects incomplete timing and replaced-ID reuse", () => {
    const base = createScoreSnapshot(scoreFixture());
    const measure = base.identity.entities[3].measures[0];
    const scope = { measureIds: [measure.id] };
    const context = createEditContext(base, scope);
    expect(context.parts[0].measures.map((item) => item.readOnly)).toEqual([false, true]);
    expect(context.overview[0].measures).toBe(2);
    const invalid = createEditProposal({ snapshot: base, scope, operations: { operations: [{ type: "setDuration", beatId: measure.voices[0].beats[0].id, denominator: 8 }] } });
    expect(() => applyEditProposal(base, invalid)).toThrow("时值");
    const replace = { type: "replaceVoice", voiceId: measure.voices[0].id, beats: [{ type: 1, duration: [1, 1], notes: [{ fret: 5, string: 0 }] }] };
    expect(() => applyEditProposal(base, createEditProposal({ snapshot: base, operations: AiEditOperationsSchema.parse({ operations: [replace, { type: "setFret", noteId: measure.voices[0].beats[0].notes[0], fret: 6 }] }) }))).toThrow("旧音符");
  });
  it("reconciles cross-bar ties after the complete replacement transaction", () => {
    const base = createScoreSnapshot(scoreFixture());
    const measures = base.identity.entities[3].measures;
    const operations = AiEditOperationsSchema.parse({ operations: measures.map((measure, index) => ({ type: "replaceVoice", voiceId: measure.voices[0].id, beats: [{ type: 1, duration: [1, 1], notes: [{ fret: 6, string: 0, ...(index ? { tie: true } : {}) }] }] })) });
    const result = applyEditProposal(base, createEditProposal({ snapshot: base, operations }));
    expect(result.snapshot.song.parts[0].measures[1].voices[0].beats[0].notes[0].tie).toBe(true);
    expect(result.snapshot.editorRevision).toBe(1);
  });
});
