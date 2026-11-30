import type { SongDocument } from "@local-score/engine/model";
export function scoreFixture(): SongDocument {
  return {
    title: "Original export study", artist: "OpenMusic", songId: 0, revisionId: 0, defaultTrack: 3, source: "file",
    parts: [{ partId: 3, name: "Bass", instrumentId: 33, strings: 4, tuning: [43, 38, 33, 28], frets: 24, volume: 100,
      automations: { tempo: [{ measure: 0, position: 0, bpm: 120, type: 4 }] },
      measures: [0, 1].map((index) => ({ signature: [4, 4], voices: [{ beats: [0, 1, 2, 3].map((fret) => ({ type: 4, duration: [1, 4], notes: [{ fret: fret + index, string: 0 }] })) }] })) }],
  };
}
