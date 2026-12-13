import { describe, expect, it } from "vitest";
import { ScoreDocumentSession, quarterNoteBpm } from "../packages/engine/src/document.ts";
import { projectSong } from "../packages/engine/src/independent/projection.ts";
import { compilePerformance } from "../packages/engine/src/independent/performance.ts";
import { hitTestNotation } from "../packages/engine/src/independent/notation.ts";
import { compileAlphaTex } from "../packages/music-generation/src/exporter.ts";
import { createScoreSnapshot, createEditProposal, applyEditProposal } from "../packages/score-tools/src/edits.ts";
import { exportScore } from "../packages/score-tools/src/exporter.ts";
import { importGuitarPro } from "../packages/importers/src/guitar-pro.ts";
import { scoreFixture } from "./score-fixture.ts";
import type { SongDocument } from "../packages/engine/src/model/score.ts";

const piano = () => compileAlphaTex('\\title "Piano study" \\track "Piano" { instrument 0 } \\staff { score } \\ts 4 4 (C4 E4 G4).1').song;
const notes = (song: SongDocument, measure = 0) => song.parts[0].measures[measure].voices[0].beats[0].notes;

describe("non-stringed score editing", () => {
  it("supports legacy piano chord pitch ranges through atomic document transactions", () => {
    const song = piano(); song.parts[0].frets = 36;
    const session = new ScoreDocumentSession(song, 1);
    const identities = session.identitySnapshot.entities[0].measures[0].voices[0].beats[0].notes;
    session.applyTransaction([{ selection: { ...session.selection, note: 2 }, command: { type: "fret", fret: 127 } }]);
    expect(notes(session.song).map(note => note.fret)).toEqual([60, 64, 127]);
    expect(session.identitySnapshot.entities[0].measures[0].voices[0].beats[0].notes).toEqual(identities);
    expect(() => session.applyTransaction([{ selection: { ...session.selection, note: 2 }, command: { type: "fret", fret: 128 } }])).toThrow("超出");
  });

  it("uses the requested stable note ID for AI pitch and velocity edits within a piano chord", () => {
    const snapshot = createScoreSnapshot(piano());
    const ids = snapshot.identity.entities[0].measures[0].voices[0].beats[0].notes;
    const result = applyEditProposal(snapshot, createEditProposal({ snapshot, operations: { operations: [
      { type: "setVelocity", noteId: ids[2], velocity: 110 },
      { type: "setFret", noteId: ids[1], fret: 65 },
    ] } }));
    expect(notes(result.snapshot.song)).toEqual([{ fret: 60, string: 0 }, { fret: 65, string: 0 }, { fret: 67, string: 0, velocity: 110 }]);
    expect(result.snapshot.identity?.entities[0].measures[0].voices[0].beats[0].notes).toEqual(ids);
  });


  it("accepts pitched polyphonic voice proposals and rejects duplicate MIDI pitches", () => {
    const snapshot = createScoreSnapshot(piano());
    const measure = snapshot.identity.entities[0].measures[0];
    const beats = [{ type: 1 as const, duration: [1, 1] as [number, number], notes: [60, 64, 72].map((fret) => ({ fret, string: 0 })) }];
    const result = applyEditProposal(snapshot, createEditProposal({ snapshot, operations: { operations: [
      { type: "replaceVoice", voiceId: measure.voices[0].id, beats },
      { type: "addVoice", measureId: measure.id, beats },
    ] } }));
    expect(result.snapshot.song.parts[0].measures[0].voices).toHaveLength(2);
    expect(notes(result.snapshot.song).map((note) => note.fret)).toEqual([60, 64, 72]);
    const session = new ScoreDocumentSession(piano(), 1);
    expect(() => session.applyTransaction([{ selection: { ...session.selection, note: 2 }, command: { type: "fret", fret: 60 } }])).toThrow("同一音高");
  });

  it("keeps imported GP piano chords editable and gives every note its own notation hit address", async () => {
    const song = await importGuitarPro(exportScore(piano(), { format: "gp" }).bytes);
    expect(song.parts[0]).toMatchObject({ tuning: [0], frets: 127 });
    const projection = projectSong(song);
    expect(projection.score.tracks[0].staves[0].tuning).toEqual([]);
    const addresses = [...projection.sourceByNote.values()];
    expect(addresses.map((selection) => selection.note)).toEqual([0, 1, 2]);
    const geometry = {
      selection: { partId: 0, measure: 0, voice: 0, beat: 0, string: 0 },
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      staff: { x: 0, y: 0, width: 100, height: 100 }, x: 20,
      notes: addresses.map((selection, index) => ({ selection, bounds: { x: 20, y: index * 30, width: 10, height: 10 } })),
    };
    expect(hitTestNotation({ revision: 0, width: 100, height: 100, musicFontSize: 36, lineCount: 1, fragments: [], beats: [geometry], diagnostics: [] }, 25, 65)?.selection.note).toBe(2);
    const events = compilePerformance(song).events.filter((event) => event.type === "note");
    expect(events.map((event) => event.key)).toEqual([60, 64, 67]);
    expect(new Set(events.map((event) => event.channel)).size).toBe(3);
  });

  it("updates only a tied pitch across reordered piano chords", () => {
    const song = piano(); song.parts[0].measures.push(structuredClone(song.parts[0].measures[0]));
    notes(song, 1).reverse().forEach(note => { note.tie = true; });
    const session = new ScoreDocumentSession(song, 1);
    session.applyTransaction([{ selection: { ...session.selection, note: 0 }, command: { type: "fret", fret: 62 } }]);
    expect(notes(session.song, 1).map(note => [note.fret, note.tie])).toEqual([[67, true], [64, true], [62, true]]);
  });

  it.each([true, false])("performs held notes once when chord members shrink/reorder (legacy zero tuning: %s)", (legacyZeroTuning) => {
    const song = piano();
    if (!legacyZeroTuning) delete song.parts[0].tuning;
    song.parts[0].measures[0].voices[0].beats = [
      { type: 2, duration: [1, 2], notes: [60, 64, 67].map((fret) => ({ fret, string: 0 })) },
      { type: 2, duration: [1, 2], notes: [67, 64].map((fret) => ({ fret, string: 0, tie: true })) },
    ];
    const played = compilePerformance(song).events.filter((event) => event.type === "note");
    expect(played.map((event) => ({ pitch: event.key, start: event.tick, end: event.endTick }))).toEqual([
      { pitch: 60, start: 0, end: 1920 },
      { pitch: 64, start: 0, end: 3840 },
      { pitch: 67, start: 0, end: 3840 },
    ]);
  });
});

describe("complete transaction relationship repair", () => {
  it("repairs ties and hammer-ons at distant edited bars in every affected part, atomically", () => {
    const song = scoreFixture();
    const part = song.parts[0];
    part.measures = Array.from({ length: 13 }, (_, index) => ({ signature: [4, 4], voices: [{ beats: [{ type: 1, duration: [1, 1], notes: [{ fret: index === 10 || index === 11 ? 7 : 5, string: 0, ...(index === 9 ? { hp: true } : {}), ...(index === 11 ? { tie: true } : {}) }] }] }] }));
    song.parts.push({ ...structuredClone(part), partId: 8 });
    const session = new ScoreDocumentSession(song, 1);
    const rest = { type: "replaceVoice" as const, beats: [{ type: 1, duration: [1, 1] as [number, number], rest: true, notes: [{ rest: true }] }] };
    session.applyTransaction([3, 8].flatMap((partId) => [0, 10].map((measure) => ({ selection: { partId, measure, voice: 0, beat: 0, string: 0 }, command: rest }))));
    for (const part of session.song.parts) {
      expect(part.measures[9].voices[0].beats[0].notes[0].hp).toBeUndefined();
      expect(part.measures[11].voices[0].beats[0].notes[0].tie).toBeUndefined();
    }
    expect(notes(session.song, 11)[0].tie).toBeUndefined();
  });

  it("rejects a scoped AI proposal when distant relationship repairs would escape the reviewed scope", () => {
    const song = scoreFixture();
    const first = song.parts[0].measures[0];
    song.parts[0].measures = Array.from({ length: 12 }, () => structuredClone(first));
    notes(song, 11)[0].tie = true;
    notes(song, 11)[0].fret = 3;
    const snapshot = createScoreSnapshot(song);
    const ids = snapshot.identity.entities[3].measures;
    const proposal = createEditProposal({ snapshot, scope: { measureIds: [ids[0].id, ids[10].id] }, operations: { operations: [0, 10].map((index) => ({ type: "replaceVoice" as const, voiceId: ids[index].voices[0].id, beats: [{ type: 1, duration: [1, 1], rest: true, notes: [{ rest: true }] }] })) } });
    expect(() => applyEditProposal(snapshot, proposal)).toThrow("关联更新超出");
    expect(notes(snapshot.song, 11)[0].tie).toBe(true);
  });
});

describe("quarter-note tempo entry", () => {
  it.each([80, 120])("replaces a dotted tempo of %s without retaining its metronome unit", (bpm) => {
    const song = scoreFixture();
    song.parts[0].automations = { tempo: [{ measure: 0, position: 0, bpm, type: bpm === 120 ? 4 : 8, dotted: true }] };
    const session = new ScoreDocumentSession(song, 1);
    session.applyTransaction([{ selection: session.selection, command: { type: "tempo", bpm: 120 } }]);
    const tempo = session.song.parts[0].automations!.tempo![0];
    expect(tempo.dotted).toBeUndefined();
    expect(quarterNoteBpm(tempo)).toBe(120);
    expect(compilePerformance(session.song).tempos[0].bpm).toBe(120);
  });
});
