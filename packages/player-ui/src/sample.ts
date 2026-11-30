import type {
  RawBeat,
  RawMeasure,
  RawPart,
  SongDocument,
} from '@local-score/engine/model';
const beat = (
  fret: number,
  string = 1,
  extras: Record<string, unknown> = {},
): RawBeat => ({
  type: 4,
  duration: [1, 4],
  notes: [
    {
      fret,
      string,
      ...extras,
    },
  ],
});
const measure = (
  beats: RawBeat[],
  signature: [number, number] = [4, 4],
): RawMeasure => ({
  signature,
  voices: [
    {
      beats,
    },
  ],
});
export function createDemo(): SongDocument {
  const guitar: RawPart = {
    partId: 0,
    name: '练习旋律 · Clean guitar',
    instrumentId: 27,
    instrument: 'Electric Guitar (clean)',
    strings: 6,
    tuning: [64, 59, 55, 50, 45, 40],
    midiVolume: 100,
    balance: 64,
    frets: 24,
    automations: {
      tempo: [
        {
          measure: 0,
          position: 0,
          bpm: 120,
          type: 4,
        },
        {
          measure: 2,
          position: 0,
          bpm: 96,
          type: 4,
        },
      ],
    },
    measures: [
      {
        ...measure([
          beat(0),
          beat(2, 1, {
            hp: true,
          }),
          beat(3),
          beat(5),
        ]),
        marker: {
          text: 'Local study',
          width: 72,
        },
        repeatStart: true,
      },
      measure([
        beat(7, 1, {
          bend: {
            tone: 100,
            points: [
              {
                position: 0,
                tone: 0,
              },
              {
                position: 30,
                tone: 100,
              },
              {
                position: 60,
                tone: 0,
              },
            ],
          },
        }),
        beat(5),
        beat(3),
        beat(2),
      ]),
      {
        ...measure([beat(3), beat(2), beat(0)], [3, 4]),
        voices: [
          {
            beats: [beat(3), beat(2), beat(0)],
          },
          {
            beats: [beat(0, 5), beat(2, 4), beat(2, 3)],
          },
        ],
      },
      {
        ...measure(
          [
            beat(0, 1, {
              tie: true,
            }),
            {
              type: 2,
              duration: [1, 2],
              notes: [
                {
                  fret: 0,
                  string: 1,
                },
              ],
            },
          ],
          [3, 4],
        ),
        repeat: 2,
      },
    ],
  };
  const drums: RawPart = {
    partId: 1,
    name: '节拍 · Drums',
    instrumentId: 1024,
    instrument: 'Drums',
    strings: 6,
    midiVolume: 100,
    balance: 64,
    automations: structuredClone(guitar.automations),
    measures: guitar.measures.map((m, index) => ({
      signature: m.signature,
      repeat: m.repeat,
      repeatStart: m.repeatStart,
      voices: [
        {
          beats: Array.from(
            {
              length: index < 2 ? 4 : 3,
            },
            (_, i) => beat(i % 2 ? 38 : 36, 0),
          ),
        },
      ],
    })),
  };
  return {
    title: '四小节练习',
    artist: '本地样例',
    songId: 0,
    revisionId: 0,
    defaultTrack: 0,
    parts: [guitar, drums],
    source: 'file',
  };
}
export function createBlankScore(): SongDocument {
  return {
    title: 'Untitled', artist: '', songId: 0, revisionId: 0, defaultTrack: 0, source: 'file',
    parts: [{ partId: 0, name: 'Guitar', instrumentId: 27, strings: 6, tuning: [64, 59, 55, 50, 45, 40], frets: 24,
      automations: { tempo: [{ measure: 0, position: 0, bpm: 120, type: 4 }] },
      measures: [{ signature: [4, 4], voices: [{ beats: [{ type: 1, duration: [1, 1], rest: true, notes: [{ rest: true }] }] }] }] }],
  };
}
