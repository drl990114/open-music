import type { RawBeat, RawMeasure, RawNote, RawPart, SongDocument } from '@local-score/engine/model';
import { validateSong } from '@local-score/importers';

// Historical project identity stays stable; content hashes distinguish arrangements without duplicate projects.
export const WELCOME_SCORE_ID = 'open-horizon-v1';
export const WELCOME_SCORE_TITLE = '破晓脉冲 / Daybreak Drive';
export const WELCOME_SCORE_ARRANGEMENT = {
  authorship: 'OpenMusic 原创示范；旋律、贝斯 riff 与段落独立编写，只采用通用摇滚编制与演奏语汇，未引用其他歌曲。',
  tempo: 136, key: 'E minor', measures: 48, durationSeconds: 48 * 4 * 60 / 136,
  character: '拨片贝斯的两小节问答推动五人摇滚乐队；吉他错位回应，舒缓桥后留出贝斯独奏空间，主题强势回归并自然收束。',
  sections: [
    { measure: 0, name: '脉冲 · Bass intro' }, { measure: 4, name: '启程 · Theme' },
    { measure: 12, name: '攀升 · Build' }, { measure: 16, name: '破晓 · Chorus' },
    { measure: 24, name: '远望 · Quiet bridge' }, { measure: 28, name: '心跳 · Bass break' },
    { measure: 32, name: '飞驰 · Guitar solo' }, { measure: 36, name: '迎光 · Final chorus' },
    { measure: 44, name: '落定 · Coda' },
  ],
} as const;

type Pulse = 1 | 2 | 3 | 4 | 6 | 8;
type MelodyBar = readonly (readonly [number | null, Pulse])[];
interface Harmony { name: string; bass: number; third: number; fifth: number; seventh: number; organ: number[]; guitar: (number | null)[] }
const guitarTuning = [64, 59, 55, 50, 45, 40];
const bassTuning = [43, 38, 33, 28];
// Mid-register guitar inversions leave the bass's E1–D3 range unobstructed.
const harmonies: Record<string, Harmony> = {
  Em: { name: 'Em', bass: 28, third: 31, fifth: 35, seventh: 38, organ: [64, 67, 71], guitar: [null, 5, 4, 2, null, null] },
  C: { name: 'C', bass: 36, third: 40, fifth: 43, seventh: 35, organ: [60, 64, 67], guitar: [null, 1, 0, 2, null, null] },
  G: { name: 'G', bass: 31, third: 35, fifth: 38, seventh: 42, organ: [62, 67, 71], guitar: [null, 3, 4, 5, null, null] },
  D: { name: 'D', bass: 38, third: 42, fifth: 45, seventh: 36, organ: [62, 66, 69], guitar: [null, 3, 2, 4, null, null] },
  Am: { name: 'Am', bass: 33, third: 36, fifth: 40, seventh: 43, organ: [60, 64, 69], guitar: [null, 1, 2, 2, null, null] },
  B7: { name: 'B7', bass: 35, third: 39, fifth: 42, seventh: 33, organ: [63, 66, 69], guitar: [null, 0, 2, 1, null, null] },
};
const progression = [
  'Em', 'Em', 'C', 'D',
  'Em', 'C', 'G', 'D', 'Em', 'C', 'Am', 'B7',
  'C', 'D', 'Em', 'B7',
  'Em', 'G', 'D', 'C', 'Em', 'G', 'Am', 'B7',
  'C', 'G', 'Am', 'B7',
  'Em', 'Em', 'C', 'B7',
  'Em', 'C', 'D', 'B7',
  'Em', 'G', 'D', 'C', 'Em', 'G', 'Am', 'B7',
  'Em', 'C', 'B7', 'Em',
].map(name => harmonies[name]);

// Independently authored E–G–B ascent, A–G–E answer. The chorus stretches its
// opening, and the upper-register return remembers the theme without looping it.
const lead: readonly MelodyBar[] = [
  [[null, 8]], [[null, 8]], [[null, 4], [67, 2], [71, 2]], [[69, 2], [66, 2], [null, 2], [71, 2]],
  [[64, 2], [67, 1], [71, 1], [69, 2], [67, 1], [64, 1]],
  [[64, 3], [67, 1], [72, 2], [71, 1], [null, 1]],
  [[71, 2], [74, 2], [71, 1], [69, 1], [67, 2]],
  [[69, 3], [66, 1], [64, 2], [null, 2]],
  [[64, 1], [67, 1], [71, 2], [74, 1], [71, 1], [69, 2]],
  [[72, 3], [71, 1], [67, 2], [64, 2]],
  [[69, 2], [72, 1], [71, 1], [69, 2], [67, 2]],
  [[66, 2], [63, 2], [66, 2], [null, 1], [71, 1]],
  [[67, 2], [72, 2], [76, 2], [74, 2]],
  [[74, 3], [69, 1], [66, 2], [69, 2]],
  [[71, 2], [76, 2], [79, 1], [78, 1], [76, 2]],
  [[75, 2], [78, 2], [75, 1], [71, 1], [null, 2]],
  [[76, 3], [79, 1], [78, 2], [74, 1], [71, 1]],
  [[74, 2], [79, 2], [78, 1], [74, 1], [71, 2]],
  [[78, 3], [76, 1], [74, 2], [69, 2]],
  [[76, 2], [72, 1], [74, 1], [76, 2], [null, 2]],
  [[76, 2], [79, 1], [83, 1], [81, 2], [79, 1], [76, 1]],
  [[79, 3], [78, 1], [74, 2], [71, 2]],
  [[76, 2], [81, 2], [79, 1], [76, 1], [72, 2]],
  [[75, 2], [71, 2], [66, 2], [null, 2]],
  [[null, 8]], [[null, 4], [67, 2], [71, 2]],
  [[72, 4], [69, 2], [null, 2]], [[66, 3], [63, 1], [null, 2], [71, 2]],
  [[null, 8]], [[null, 8]], [[null, 8]], [[null, 6], [71, 2]],
  [[76, 1], [71, 1], [67, 1], [71, 1], [74, 1], [76, 1], [79, 2]],
  [[79, 1], [76, 1], [72, 2], [74, 1], [76, 1], [79, 1], [81, 1]],
  [[78, 2], [74, 1], [69, 1], [74, 1], [78, 1], [81, 1], [78, 1]],
  [[78, 1], [75, 1], [71, 1], [66, 1], [63, 2], [null, 1], [71, 1]],
  [[76, 3], [79, 1], [78, 2], [74, 1], [71, 1]],
  [[74, 2], [79, 1], [83, 1], [81, 2], [79, 2]],
  [[78, 3], [76, 1], [74, 2], [69, 2]],
  [[76, 2], [79, 2], [76, 1], [72, 1], [null, 2]],
  [[76, 2], [79, 1], [83, 1], [81, 2], [79, 1], [76, 1]],
  [[79, 2], [78, 1], [74, 1], [71, 2], [74, 2]],
  [[81, 3], [79, 1], [76, 2], [72, 2]],
  [[75, 2], [78, 2], [75, 1], [71, 1], [null, 2]],
  [[76, 2], [71, 1], [67, 1], [64, 2], [null, 2]],
  [[67, 2], [72, 2], [71, 2], [67, 2]],
  [[66, 2], [63, 2], [59, 2], [null, 2]], [[64, 8]],
];

function beat(notes: RawNote[], pulses: Pulse, velocity = 78): RawBeat {
  return {
    type: pulses === 3 ? 4 : pulses === 6 ? 2 : 8 / pulses, duration: [pulses, 8],
    ...(pulses === 3 || pulses === 6 ? { dots: 1 } : {}),
    velocity: velocity >= 104 ? 'ff' : velocity >= 88 ? 'f' : velocity >= 72 ? 'mf' : velocity >= 56 ? 'mp' : velocity >= 40 ? 'p' : 'pp',
    ...(notes.length ? {} : { rest: true }),
    notes: notes.length ? notes.map(note => ({ ...note, velocity: note.velocity ?? velocity })) : [{ rest: true }],
  };
}
const rest = (pulses: Pulse = 8) => beat([], pulses);
const pitches = (values: readonly number[]) => values.map(fret => ({ fret, string: 0 }));
function fretted(pitch: number, tuning: readonly number[]): RawNote {
  const choices = tuning.map((open, string) => ({ fret: pitch - open, string })).filter(note => note.fret >= 0 && note.fret <= 24);
  choices.sort((a, b) => a.fret - b.fret || a.string - b.string);
  if (!choices.length) throw new Error(`Welcome score pitch ${pitch} is outside its instrument range`);
  return choices[0];
}
const chorus = (measure: number) => measure >= 16 && measure < 24 || measure >= 36 && measure < 44;
const finale = (measure: number) => measure >= 36 && measure < 44;
const bridge = (measure: number) => measure >= 24 && measure < 28;
const bassBreak = (measure: number) => measure >= 28 && measure < 32;
const kickPulses = (measure: number) => measure % 2 ? [1, 3, 4, 7] : [0, 3, 4, 7];

function bassBar(harmony: Harmony, measure: number): RawBeat[] {
  const { bass: root, third, fifth, seventh } = harmony;
  const sound = (pitch: number, pulses: Pulse, velocity = 100) => beat([fretted(pitch, bassTuning)], pulses, velocity);
  if (measure === 47) return [sound(28, 8, 100)];
  if (measure === 46) return [sound(root, 4, 95), sound(fifth, 2, 83), rest(2)];
  if (measure === 24) return [sound(root, 4, 73), rest(2), sound(fifth, 2, 65)];
  if (measure === 25) return [sound(root, 6, 69), rest(2)];
  if (measure === 26) return [rest(2), sound(root, 2, 74), sound(fifth, 2, 70), sound(third, 2, 66)];
  if (measure === 27) return [sound(root, 4, 78), rest(2), sound(fifth, 1, 86), sound(35, 1, 91)];
  if (measure === 29) return [28, 35, 38, 40, 43, 40, 38, 35].map((pitch, index) => sound(pitch, 1, index % 2 ? 93 : 109));
  if (measure === 30) return [[36, 2], [43, 1], [40, 1], [38, 1], [36, 1], [35, 1], [33, 1]].map(([pitch, pulses]) => sound(pitch, pulses as Pulse, 106));
  const next = progression[Math.min(47, measure + 1)].bass;
  // Question: low attack, silence, octave leap and a descending response.
  // Answer: enter offbeat, leave another gap, then anticipate the next root.
  const phrase: MelodyBar = measure % 2
    ? [[null, 1], [root, 1], [null, 1], [fifth, 1], [root + 12, 2], [third, 1], [next, 1]]
    : [[root, 1], [null, 1], [root + 12, 1], [seventh, 1], [fifth, 2], [third, 1], [harmony.name === 'C' ? 38 : root + 5, 1]];
  const accents = kickPulses(measure);
  let onset = 0;
  return phrase.map(([pitch, pulses]) => {
    const strong = accents.includes(onset); onset += pulses;
    return pitch === null ? rest(pulses) : sound(pitch, pulses,
      (finale(measure) || bassBreak(measure) ? 111 : chorus(measure) ? 104 : 100) - (strong ? 0 : 15));
  });
}
function leadBar(_harmony: Harmony, measure: number): RawBeat[] {
  const velocity = finale(measure) ? 102 : bridge(measure) ? 60 : measure < 4 ? 71
    : measure >= 32 && measure < 36 ? 96 : chorus(measure) ? 92 : measure >= 44 ? 84 : 81;
  return lead[measure].map(([pitch, pulses], index) => pitch === null ? rest(pulses)
    : beat([fretted(pitch, guitarTuning)], pulses, velocity + [0, -5, 2, -3][index % 4]));
}
function rhythmBar(harmony: Harmony, measure: number): RawBeat[] {
  const chord = harmony.guitar.flatMap((fret, string) => fret === null ? [] : [{ fret, string }]);
  const strike = (pulses: Pulse, velocity: number) => beat(chord, pulses, velocity);
  if ([0, 1, 24, 25, 28, 29].includes(measure)) return [rest()];
  if (measure === 47) return [strike(8, 88)];
  if (measure === 46) return [strike(2, 81), rest(6)];
  if (measure === 2 || measure === 26 || measure === 30) return [rest(4), strike(2, 64), rest(2)];
  if (measure === 3 || measure === 27 || measure === 31) return [strike(2, 73), rest(2), strike(2, 78), rest(2)];
  if (measure === 23 || measure === 43) return [strike(2, 88), rest(2), strike(2, 76), rest(2)];
  if (measure >= 32 && measure < 36) return [strike(2, 77), rest(2), strike(2, 72), rest(2)];
  if (chorus(measure)) return [strike(2, finale(measure) ? 92 : 84), rest(1), strike(1, 71), rest(1), strike(1, 80), rest(1), strike(1, 73)];
  // Most main-section chord attacks fall into the bass riff's rests.
  return [rest(1), strike(1, 74), rest(3), strike(1, measure >= 12 ? 82 : 69), rest(1), strike(1, 76)];
}
function organBar(harmony: Harmony, measure: number): RawBeat[] {
  const chord = pitches(harmony.organ);
  if (measure === 47) return [beat(chord, 8, 58)];
  if (bridge(measure)) return measure === 27 ? [beat(chord, 4, 54), rest(2), beat(chord, 2, 61)]
    : [beat(chord, 6, 53), rest(2)];
  if (bassBreak(measure) || measure < 3 || measure >= 32 && measure < 36 || measure === 46) return [rest()];
  if (chorus(measure) && measure % 2 === 0) return [beat(chord, 4, finale(measure) ? 60 : 53), rest(4)];
  if ([3, 7, 11, 15, 45].includes(measure)) return [rest(6), beat(chord, 2, 51)];
  return [rest()];
}
function drumBar(_harmony: Harmony, measure: number): RawBeat[] {
  const hit = (pitch: number, velocity: number): RawNote => ({ fret: pitch, string: 0, velocity });
  if (measure === 0 || measure === 24) return [rest()];
  if (measure === 47) return [beat([hit(36, 106), hit(49, 81)], 8)];
  if (measure === 25) return [beat([hit(42, 44)], 2), rest(2), beat([hit(37, 55), hit(42, 40)], 2), rest(2)];
  if (measure === 26) return [rest(2), beat([hit(36, 75), hit(42, 52)], 2), beat([hit(37, 62)], 2), rest(2)];
  if (measure === 27) return [beat([hit(36, 79)], 4), rest(2), beat([hit(45, 74)], 1), beat([hit(38, 88)], 1)];
  if (measure === 46) return [beat([hit(36, 93), hit(49, 65)], 2), rest(2), beat([hit(45, 76)], 1), beat([hit(47, 82)], 1), beat([hit(38, 88)], 1), rest(1)];
  const fill = [3, 11, 15, 23, 31, 35, 43].includes(measure);
  return Array.from({ length: 8 }, (_, pulse) => {
    const notes: RawNote[] = [];
    const restrained = measure === 1 || bassBreak(measure);
    if (!restrained || pulse % 2 === 0)
      notes.push(hit(chorus(measure) ? 51 : 42, pulse % 2 ? 48 : finale(measure) ? 76 : restrained ? 48 : 65));
    if (kickPulses(measure).includes(pulse)) notes.push(hit(36, finale(measure) ? 111 : restrained ? 88 : 102));
    if (pulse === 2 || pulse === 6) notes.push(hit(restrained ? 37 : 38, finale(measure) ? 109 : restrained ? 64 : 94));
    if (fill && pulse >= 6) notes.push(hit(pulse === 6 ? 47 : 45, 87 + (pulse - 6) * 8));
    if (pulse === 0 && [4, 12, 16, 20, 32, 36, 40, 44].includes(measure)) notes.push(hit(49, finale(measure) ? 91 : 78));
    return notes.length ? beat(notes, 1) : rest(1);
  });
}

/** Fresh editable source document; no files, clocks, model calls or shared mutable state. */
export function createWelcomeScore(): SongDocument {
  const specifications = [
    { name: '拨片贝斯 · Pick bass', instrumentId: 34, channel: 0, volume: 108, pan: 64, tuning: bassTuning, clef: 'F4', arrange: bassBar },
    { name: '主音吉他 · Overdriven lead', instrumentId: 29, channel: 1, volume: 88, pan: 74, tuning: guitarTuning, clef: 'G2', arrange: leadBar },
    { name: '节奏吉他 · Rhythm guitar', instrumentId: 30, channel: 2, volume: 72, pan: 43, tuning: guitarTuning, clef: 'G2', arrange: rhythmBar },
    { name: '鼓组 · Acoustic drums', instrumentId: 1024, channel: 9, volume: 86, pan: 64, tuning: [] as number[], clef: 'Neutral', arrange: drumBar },
    { name: '风琴回应 · Organ answer', instrumentId: 16, channel: 3, volume: 42, pan: 86, tuning: [0], clef: 'G2', arrange: organBar },
  ];
  const parts: RawPart[] = specifications.map((specification, partId) => ({
    partId, name: specification.name, instrumentId: specification.instrumentId,
    strings: specification.instrumentId === 1024 ? 6 : specification.tuning.length,
    tuning: [...specification.tuning], frets: specification.tuning.length === 1 ? 127 : 24,
    midiChannel: specification.channel, midiVolume: specification.volume, volume: specification.volume,
    balance: specification.pan, clef: specification.clef,
    automations: { tempo: [{ measure: 0, position: 0, bpm: WELCOME_SCORE_ARRANGEMENT.tempo, type: 4 }] },
    measures: progression.map((harmony, measure): RawMeasure => {
      const beats = specification.arrange(harmony, measure);
      if (partId === 2) beats[0].text = { text: harmony.name };
      const section = WELCOME_SCORE_ARRANGEMENT.sections.find(section => section.measure === measure);
      return {
        signature: [4, 4],
        ...(measure === 0 ? { keySignature: { accidentalCount: 1, mode: 'minor' } } : {}),
        ...(section ? { marker: { text: section.name } } : {}),
        ...(measure === 47 ? { doubleBarline: true } : {}),
        voices: [{ beats }],
      };
    }),
  }));
  return validateSong({ title: WELCOME_SCORE_TITLE, artist: 'OpenMusic · Original demo', songId: 0, revisionId: 0, defaultTrack: 0, source: 'file', parts });
}
