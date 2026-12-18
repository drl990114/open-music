import { describe, expect, it } from "vitest";
import { model } from "@coderline/alphatab";
import {
  projectSong,
  selectionKey,
} from "../packages/engine/src/independent/projection.ts";
import type { SongDocument } from "../packages/engine/src/model/score.ts";

export function projectionFixture(): SongDocument {
  return {
    title: "Independent exercise",
    artist: "",
    songId: 1,
    revisionId: 1,
    defaultTrack: 10,
    source: "file",
    parts: [
      {
        partId: 10,
        name: "Guitar",
        instrumentId: 25,
        strings: 6,
        tuning: [64, 59, 55, 50, 45, 40],
        automations: { tempo: [{ measure: 0, position: 0, bpm: 90, type: 4 }] },
        measures: [
          {
            signature: [4, 4],
            voices: [
              {
                beats: [
                  {
                    type: 4,
                    duration: [1, 4],
                    notes: [{ fret: 3, string: 0 }],
                  },
                  {
                    type: 4,
                    duration: [1, 4],
                    notes: [{ fret: 5, string: 0 }],
                  },
                  {
                    type: 2,
                    duration: [1, 2],
                    notes: [{ rest: true }],
                    rest: true,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}
describe("independent alphaTab projection", () => {
  it("omits the band's key signature on a drum staff only in the rendered score", () => {
    const song = projectionFixture();
    const part = song.parts[0];
    part.instrumentId = 1024;
    part.measures[0].keySignature = { accidentalCount: 3, mode: "minor" };
    const display = projectSong(song, { forDisplay: true }).score.tracks[0].staves[0];
    expect(display.bars[0].keySignature).toBe(0);
    expect(display.bars[0].clef).toBe(model.Clef.Neutral);
    expect(display.displayTranspositionPitch).toBe(0);
    expect(projectSong(song).score.tracks[0].staves[0].bars[0].keySignature).toBe(3);
  });

  it("uses written pitch for fretted guitar and bass without changing playback or exports", () => {
    const song = projectionFixture();
    const part = song.parts[0];
    const staff = (forDisplay: boolean) =>
      projectSong(song, { forDisplay }).score.tracks[0].staves[0];
    expect(staff(true).bars[0].clef).toBe(model.Clef.G2);
    expect(staff(true).displayTranspositionPitch).toBe(-12);
    Object.assign(part, { instrumentId: 34, strings: 4, tuning: [43, 38, 33, 28] });
    const before = structuredClone(song);
    const bar = staff(true).bars[0];
    expect(bar.clef).toBe(model.Clef.F4);
    const note = bar.voices[0].beats[0].notes[0];
    expect([note.displayValue, note.realValue, note.string, note.fret]).toEqual([58, 46, 4, 3]);
    const original = projectSong(song).score.tracks[0].staves[0];
    expect(original.displayTranspositionPitch).toBe(0);
    expect(original.bars[0].voices[0].beats[0].notes[0].realValue).toBe(note.realValue);
    expect(song).toEqual(before);
    part.clef = "G2";
    part.transpose = { octave: 1, chromatic: 0 };
    expect(staff(true).bars[0].clef).toBe(model.Clef.G2);
    expect(staff(true).displayTranspositionPitch).toBe(0);
  });

  it.each(["snapshot", "legacy-external"])(
    "preserves centered legacy playback for %s balance values",
    (source) => {
      const song = projectionFixture();
      song.source = source;
      // These sources do not store MIDI CC10 values. The legacy player left
      // their channels centered, including the common normalized value 0.
      for (const balance of [0, undefined, -1, 1, 64, 127]) {
        song.parts[0].balance = balance;
        const before = structuredClone(song);
        expect(projectSong(song).score.tracks[0].playbackInfo.balance).toBe(8);
        expect(song).toEqual(before);
      }
    },
  );

  it.each([
    [undefined, 8],
    [0, 0],
    [64, 8],
    [127, 16],
    [-20, 0],
    [200, 16],
    [NaN, 8],
    [Infinity, 8],
    [-Infinity, 8],
  ])("preserves imported MIDI balance %s safely as %s", (balance, expected) => {
    const song = projectionFixture();
    song.parts[0].balance = balance;
    expect(projectSong(song).score.tracks[0].playbackInfo.balance).toBe(expected);
    expect(song.parts[0].balance).toBe(balance);
  });

  it("preserves immutable source data and maps stable beat/note addresses", () => {
    const song = projectionFixture(),
      before = structuredClone(song);
    const projection = projectSong(song),
      again = projectSong(song);
    expect(song).toEqual(before);
    const selection = { partId: 10, measure: 0, voice: 0, beat: 0, string: 0 };
    const beat = projection.beatBySource.get(selectionKey(selection))!;
    expect(beat.notes[0].realValue).toBe(67);
    expect(projection.sourceByNote.get(beat.notes[0].id)).toEqual(selection);
    expect(again.beatBySource.get(selectionKey(selection))!.id).toBe(beat.id);
    expect(projection.score.tempo).toBe(90);
  });
  it("retains rational duration and notation spelling for tuplets and dots", () => {
    const song = projectionFixture();
    song.parts[0].measures[0].voices[0].beats = [
      {
        type: 8,
        tuplet: 3,
        duration: [1, 12],
        notes: [{ fret: 1, string: 0 }],
      },
      { type: 4, dots: 1, duration: [3, 8], notes: [{ fret: 2, string: 0 }] },
    ];
    const beats =
      projectSong(song).score.tracks[0].staves[0].bars[0].voices[0].beats;
    expect(beats[0].displayDuration).toBe(320);
    expect([beats[0].tupletNumerator, beats[0].tupletDenominator]).toEqual([
      3, 2,
    ]);
    expect(beats[1].displayDuration).toBe(1440);
    expect(beats[1].dots).toBe(1);
  });
  it("chains ties and hammer/pull notes and carries technique data", () => {
    const song = projectionFixture(),
      beats = song.parts[0].measures[0].voices[0].beats;
    beats[0].notes[0] = {
      fret: 3,
      string: 0,
      hp: true,
      palmMute: true,
      bend: {
        tone: 200,
        points: [
          { position: 0, tone: 0 },
          { position: 60, tone: 200 },
        ],
      },
    };
    beats[1].notes[0] = {
      fret: 5,
      string: 0,
      ghost: true,
      vibrato: true,
      harmonic: "natural",
      harmonicFret: 12,
    };
    beats[2].rest = false;
    beats[2].notes = [{ fret: 5, string: 0, tie: true }];
    const notes = projectSong(
      song,
    ).score.tracks[0].staves[0].bars[0].voices[0].beats.map(
      (beat) => beat.notes[0],
    );
    expect(notes[0].hammerPullDestination).toBe(notes[1]);
    expect(notes[0].bendPoints!.at(-1)!.value).toBe(4);
    expect(notes[0].isPalmMute).toBe(true);
    expect(notes[1].harmonicType).toBe(model.HarmonicType.Natural);
    expect(notes[2].tieOrigin).toBe(notes[1]);
  });
  it("supports empty editable voices without mutating or dropping source addresses", () => {
    const song = projectionFixture();
    song.parts[0].measures[0].voices = [{ beats: [] }, { beats: [] }];
    const projection = projectSong(song);
    expect(projection.beatBySource.size).toBe(2);
    expect(projection.score.tracks[0].staves[0].bars[0].voices).toHaveLength(2);
    expect(song.parts[0].measures[0].voices[0].beats).toEqual([]);
  });
  it("pads variable voice counts only inside the projection and preserves cross-bar ties", () => {
    const song = projectionFixture(),
      part = song.parts[0];
    part.measures.push({
      signature: [4, 4],
      voices: [
        { beats: [] },
        {
          beats: [
            { type: 1, duration: [1, 1], notes: [{ fret: 7, string: 1 }] },
          ],
        },
      ],
    });
    part.measures.push({
      signature: [4, 4],
      voices: [
        { beats: [] },
        {
          beats: [
            {
              type: 1,
              duration: [1, 1],
              notes: [{ fret: 7, string: 1, tie: true }],
            },
          ],
        },
      ],
    });
    const before = structuredClone(song),
      projection = projectSong(song);
    const bars = projection.score.tracks[0].staves[0].bars;
    expect(bars.map((bar) => bar.voices.length)).toEqual([2, 2, 2]);
    expect(projection.beatBySource.has("10/0/1/0")).toBe(false);
    expect(bars[2].voices[1].beats[0].notes[0].tieOrigin).toBe(
      bars[1].voices[1].beats[0].notes[0],
    );
    expect(song).toEqual(before);
  });
  it("keeps repetitions, changes of signature, tempo and percussion lanes", () => {
    const song = projectionFixture(),
      part = song.parts[0];
    part.instrumentId = 1024;
    part.measures[0].repeatStart = true;
    part.measures.push({
      signature: [7, 8],
      repeat: 2,
      alternateEnding: [1, 2],
      voices: [
        {
          beats: [
            {
              type: 4,
              duration: [1, 4],
              notes: [
                { fret: 36, string: 0 },
                { fret: 42, string: 0 },
              ],
            },
          ],
        },
      ],
    });
    part.automations!.tempo!.push({
      measure: 1,
      position: 0.5,
      bpm: 160,
      type: 8,
    });
    const projection = projectSong(song),
      bar = projection.score.masterBars[1];
    expect(bar.timeSignatureNumerator).toBe(7);
    expect(bar.repeatCount).toBe(2);
    expect(bar.alternateEndings).toBe(3);
    expect(bar.tempoAutomations[0].value).toBe(80);
    const notes =
      projection.score.tracks[0].staves[0].bars[1].voices[0].beats[0].notes;
    expect(
      notes.map((note) => projection.sourceByNote.get(note.id)!.string),
    ).toEqual([4.5, 0.5]);
  });
  it("reports meaningful unmapped fields rather than silently claiming support", () => {
    const song = projectionFixture();
    song.parts[0].capoPartial = { fret: 2, strings: [0, 1] };
    song.parts[0].measures[0].voices[0].beats[0].notes[0].slide = "unknown";
    song.parts[0].measures[0].voices[0].beats[1].notes[0].pickScrape =
      "unknown";
    const projected = projectSong(song);
    expect(
      projected.score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0]
        .realValue,
    ).toBe(69);
    expect(
      projected.diagnostics
        .filter((d) => d.severity === "error")
        .map((d) => d.code),
    ).toEqual(["slide", "pick-scrape"]);
  });
  it.each([
    ["up", model.SlideOutType.PickSlideUp],
    ["down", model.SlideOutType.PickSlideDown],
  ] as const)(
    "maps %s pick slides without guessing unknown directions",
    (pickScrape, expected) => {
      const song = projectionFixture();
      song.parts[0].measures[0].voices[0].beats[0].notes[0].pickScrape =
        pickScrape;
      const projection = projectSong(song);
      expect(
        projection.score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0]
          .slideOutType,
      ).toBe(expected);
      expect(projection.diagnostics).toEqual([]);
    },
  );
  it.each([
    ["below", model.SlideInType.IntoFromBelow, model.SlideOutType.None],
    ["above", model.SlideInType.IntoFromAbove, model.SlideOutType.None],
    ["upwards", model.SlideInType.None, model.SlideOutType.OutUp],
    ["downwards", model.SlideInType.None, model.SlideOutType.OutDown],
    ["shift", model.SlideInType.None, model.SlideOutType.Shift],
    ["legato", model.SlideInType.None, model.SlideOutType.Legato],
  ] as const)(
    "preserves the direction and incoming/outgoing semantics of %s slides",
    (slide, incoming, outgoing) => {
      const song = projectionFixture();
      song.parts[0].measures[0].voices[0].beats[0].notes[0].slide = slide;
      const projection = projectSong(song);
      const note =
        projection.score.tracks[0].staves[0].bars[0].voices[0].beats[0]
          .notes[0];
      expect([note.slideInType, note.slideOutType]).toEqual([
        incoming,
        outgoing,
      ]);
      expect(
        projection.diagnostics.filter(
          (diagnostic) => diagnostic.code === "slide",
        ),
      ).toEqual([]);
      expect(projection.sourceByNote.get(note.id)).toEqual({
        partId: 10,
        measure: 0,
        voice: 0,
        beat: 0,
        string: 0,
      });
      expect(song.parts[0].measures[0].voices[0].beats[0].notes[0].slide).toBe(
        slide,
      );
    },
  );
});
