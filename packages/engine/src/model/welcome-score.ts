import type { RawBeat, RawMeasure, RawNote, RawPart, SongDocument } from './score.ts';
import { WELCOME_SCORE_METADATA } from './welcome-score-info.ts';
export { WELCOME_SCORE_ID, WELCOME_SCORE_TITLE, WELCOME_SCORE_TITLES } from './welcome-score-info.ts';

export const WELCOME_SCORE_ARRANGEMENT = {
  authorship: 'OpenMusic 原创示范；旋律、贝斯 riff 与段落独立编写，只采用通用摇滚编制与演奏语汇，未引用其他歌曲。',
  tempo: 136, key: 'E minor', measures: 48, durationSeconds: 48 * 4 * 60 / 136,
  character: '拨片贝斯和底鼓从第一拍落在一起。主歌以八度动机和吉他的短和弦问答，副歌把重音展开为 3+3+2，贝斯间奏再回到开头的动机。',
  sections: [
    { measure: 0, name: '脉冲 · Bass intro' }, { measure: 4, name: '启程 · Theme' },
    { measure: 12, name: '攀升 · Build' }, { measure: 16, name: '破晓 · Chorus' },
    { measure: 24, name: '远望 · Quiet bridge' }, { measure: 28, name: '心跳 · Bass break' },
    { measure: 32, name: '飞驰 · Guitar solo' }, { measure: 36, name: '迎光 · Final chorus' },
    { measure: 44, name: '落定 · Coda' },
  ],
} as const;

// One pulse is an eighth note. Half pulses place pickups on the sixteenth grid.
type Pulse = 0.5 | 1 | 1.5 | 2 | 3 | 4 | 6 | 8;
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
  [[null, 8]], [[null, 8]], [[null, 4], [67, 2], [64, 2]], [[66, 3], [69, 1], [null, 4]],
  [[64, 2], [67, 1], [71, 1], [69, 2], [67, 1], [64, 1]],
  [[64, 3], [67, 1], [72, 2], [null, 2]],
  [[71, 2], [74, 2], [71, 1], [69, 1], [67, 2]],
  [[69, 3], [66, 1], [64, 2], [null, 2]],
  [[64, 1], [67, 1], [71, 2], [74, 1], [71, 1], [69, 2]],
  [[72, 3], [71, 1], [67, 2], [null, 2]],
  [[69, 2], [72, 1], [71, 1], [69, 2], [67, 2]],
  [[66, 2], [63, 2], [71, 2], [null, 2]],
  [[67, 4], [72, 2], [null, 2]],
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
  [[76, 2], [71, 1], [67, 1], [null, 1], [71, 1], [79, 2]],
  [[79, 1], [76, 1], [72, 2], [null, 1], [76, 1], [79, 1], [81, 1]],
  [[78, 3], [74, 1], [69, 1], [74, 1], [78, 1], [81, 1]],
  [[78, 1], [75, 1], [71, 2], [63, 2], [null, 2]],
  [[76, 3], [79, 1], [78, 2], [74, 1], [71, 1]],
  [[74, 2], [79, 1], [83, 1], [81, 2], [79, 2]],
  [[78, 3], [76, 1], [74, 2], [69, 2]],
  [[76, 2], [79, 2], [76, 1], [72, 1], [null, 2]],
  [[76, 2], [79, 1], [83, 1], [81, 2], [79, 1], [76, 1]],
  [[79, 2], [78, 1], [74, 1], [71, 2], [74, 2]],
  [[81, 3], [79, 1], [76, 2], [72, 2]],
  [[75, 2], [78, 2], [75, 1], [71, 1], [null, 2]],
  [[76, 2], [71, 1], [67, 1], [64, 2], [null, 2]],
  [[67, 2], [72, 2], [67, 4]],
  [[66, 2], [63, 2], [59, 2], [null, 2]], [[64, 8]],
];

function beat(notes: RawNote[], pulses: Pulse, velocity = 78): RawBeat {
  const dotted = pulses === 1.5 || pulses === 3 || pulses === 6;
  return {
    type: (dotted ? 12 : 8) / pulses,
    duration: Number.isInteger(pulses) ? [pulses, 8] : [pulses * 2, 16],
    ...(dotted ? { dots: 1 } : {}),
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
const stopTime = (measure: number) => measure === 23 || measure === 43;
// The pickup is already sounding when the answering bar arrives.
const tiedBassDownbeat = (measure: number) => [3, 5, 7, 9, 11, 33].includes(measure);
const verseKicks: readonly (readonly number[])[] = [
  [0, 3, 4], [0, 3, 4], [0, 4, 7], [0, 4, 6],
];
const sectionKicks: Partial<Record<number, readonly number[]>> = {
  12: [0, 4], 13: [0, 3, 4, 7], 14: [0, 3, 4, 7], 15: [0, 4],
  24: [], 25: [], 26: [0], 27: [0],
  28: [0, 4], 29: [0, 4], 30: [0, 4], 31: [0, 4],
  32: [0, 4], 33: [0, 4], 34: [0, 3, 4, 7], 35: [0, 4, 7],
  44: [0, 4], 45: [0, 4], 46: [0], 47: [0],
};
function kickPulses(measure: number): readonly number[] {
  if (stopTime(measure)) return [0, 3, 4];
  if (chorus(measure)) return [0, 3, 6];
  const kicks = sectionKicks[measure] ?? verseKicks[measure % 4];
  return tiedBassDownbeat(measure) ? kicks.filter(pulse => pulse !== 0) : kicks;
}

// Each transition has its own bass line. A pulse is an eighth note.
const bassTransitions: Partial<Record<number, MelodyBar>> = {
  // Build: stretch the first C, answer an octave up, then drive eighths against the fill.
  12: [[36, 3], [43, 1], [48, 2], [43, 1], [40, 1]],
  13: [[38, 2], [45, 1], [50, 1], [38, 2], [45, 1], [50, 1]],
  14: [[28, 1], [28, 1], [40, 1], [38, 1], [35, 1], [31, 1], [28, 1], [35, 1]],
  15: [[35, 2], [42, 1], [39, 1], [47, 2], [null, 2]],
  // Bridge: roots on each downbeat; the last two eighths lead back to E.
  24: [[36, 4], [null, 2], [43, 2]],
  25: [[31, 6], [null, 2]],
  26: [[33, 4], [40, 2], [36, 2]],
  27: [[35, 4], [null, 2], [42, 1], [30, 1]],
  // Bass feature: recall the opening in bar 29, climb through E minor in bar 30,
  // turn around the top C in bar 31 and let the guitar answer the B7.
  29: [[28, 1], [35, 1], [38, 1], [40, 1], [43, 1], [40, 1], [38, 1], [35, 1]],
  30: [[36, 2], [40, 1], [43, 1], [48, 1], [47, 1], [43, 1], [38, 1]],
  31: [[35, 2], [42, 1], [39, 1], [35, 3], [30, 1]],
  // Support the first two solo phrases on the roots, then add a shorter answer.
  32: [[28, 3], [35, 1], [28, 3], [36, 1]],
  33: [[36, 3], [43, 1], [36, 3], [40, 1]],
  34: [[38, 2], [50, 1], [45, 1], [38, 2], [42, 1], [33, 1]],
  35: [[35, 2], [39, 1], [42, 1], [47, 2], [42, 1], [35, 1]],
  // Coda: recall the descending hook, then double the length of the anchors.
  44: [[28, 2], [40, 1], [38, 1], [35, 3], [31, 1]],
  45: [[36, 4], [43, 2], [40, 2]],
  46: [[35, 4], [42, 2], [null, 2]],
  47: [[28, 8]],
};

function bassBar(harmony: Harmony, measure: number): RawBeat[] {
  const { bass: root, third, fifth, seventh } = harmony;
  const octave = root + 12;
  const next = progression[measure + 1] ?? harmony;
  const pickup = tiedBassDownbeat(measure + 1) ? next.bass : harmony.name === 'C' ? 38 : root + 5;
  let phrase = bassTransitions[measure];
  if (stopTime(measure)) phrase = [[root, 3], [fifth, 1], [root, 2], [null, 2]];
  else if (chorus(measure)) {
    // The kick outlines 3+3+2 against the backbeat.
    if (measure >= 40) phrase = [[root, 3], [octave, 2], [fifth, 1], [root, 1], [third, 1]];
    else phrase = measure % 2
      ? [[root, 2], [third, 1], [octave, 2], [fifth, 1], [root, 2]]
      : [[root, 2], [octave, 1], [fifth, 3], [root, 1], [third, 1]];
  } else if (!phrase) {
    const verse: readonly MelodyBar[] = [
      [[root, 2], [octave, 1], [seventh, 1], [fifth, 2], [third, 1], [pickup, 1]],
      [[root, 2], [third, 1], [fifth, 1], [octave, 2], [third, 1], [fifth, 1]],
      [[root, 2], [octave, 1], [fifth, 1], [root, 2], [third, 1], [pickup, 1]],
      [[root, 3], [fifth, 1], [octave, 2], [third, 1], [fifth, 1]],
    ];
    phrase = verse[measure % 4];
  }
  const kicks = kickPulses(measure);
  const level = bridge(measure) ? 76 : finale(measure) ? 111 : bassBreak(measure) ? 106
    : chorus(measure) ? 104 : measure >= 45 ? 93 : measure >= 32 ? 97 : 100;
  let position = 0;
  return phrase.map(([pitch, length]) => {
    const tied = position === 0 && tiedBassDownbeat(measure);
    const accent = (position === 0 && !tied) || kicks.includes(position);
    position += length;
    if (pitch === null) return rest(length);
    const note = fretted(pitch, bassTuning);
    if (tied) note.tie = true;
    return beat([note], length, accent ? level : level - 15);
  });
}
function leadBar(_harmony: Harmony, measure: number): RawBeat[] {
  const velocity = finale(measure) ? 102 : bridge(measure) ? 60 : measure < 4 ? 71
    : measure >= 32 && measure < 36 ? 96 : chorus(measure) ? 92 : measure >= 44 ? 84 : 81;
  let onset = 0;
  return lead[measure].map(([pitch, pulses]) => {
    const accent = onset === 0 ? 3 : onset === 4 ? 1 : onset % 2 === 0 ? 0 : -5;
    onset += pulses;
    return pitch === null ? rest(pulses) : beat([fretted(pitch, guitarTuning)], pulses, velocity + accent);
  });
}
function rhythmBar(harmony: Harmony, measure: number): RawBeat[] {
  const chord = harmony.guitar.flatMap((fret, string) => fret === null ? [] : [{ fret, string }]);
  const strike = (pulses: Pulse, velocity: number, clipped = false) =>
    beat(clipped ? chord.map(note => ({ ...note, staccato: true })) : chord, pulses, velocity);
  if ([0, 1, 24, 25, 28, 29].includes(measure)) return [rest()];
  if (measure === 2) return [rest(1), strike(1, 66, true), rest(6)];
  if (measure === 3) return [rest(1), strike(1, 70, true), rest(3), strike(1, 75, true), rest(2)];
  if (measure < 12) return measure % 2
    ? [rest(1), strike(1, 76, true), rest(3), strike(1, 79, true), rest(2)]
    : [rest(1), strike(1, 78, true), rest(3), strike(0.5, 72, true), rest(1.5), strike(1, 65, true)];
  // Open the chord lengths in the build, then cut on four for the drum fill.
  if (measure === 12) return [strike(4, 78), rest(4)];
  if (measure === 13) return [strike(3, 80), rest(2), strike(1, 74, true), rest(2)];
  if (measure === 14) return [strike(3, 84), strike(1, 74, true), rest(1), strike(1, 82, true), rest(2)];
  if (measure === 15 || measure === 31) return [strike(3, 86), rest(1), strike(2, 83), rest(2)];
  if (stopTime(measure)) return [strike(2, 89), rest(1), strike(1, 81, true), strike(2, 88), rest(2)];
  if (chorus(measure)) {
    const accent = finale(measure) ? 93 : 85;
    return measure % 2
      ? [rest(1), strike(2, 79), rest(1), strike(2, accent), strike(1, 76, true), rest(1)]
      : [strike(3, accent), strike(2, accent - 3), rest(1), strike(1, accent, true), rest(1)];
  }
  if (measure === 26 || measure === 30) return [rest(4), strike(2, 65), rest(2)];
  if (measure === 27) return [strike(4, 70), rest(4)];
  if (measure >= 32 && measure < 36) return measure % 2
    ? [rest(1), strike(3, 76), rest(1), strike(1, 70, true), rest(2)]
    : [strike(3, 79), rest(1), rest(4)];
  if (measure === 44) return [strike(3, 88), rest(1), strike(2, 82), rest(2)];
  if (measure === 45) return [strike(4, 83), rest(4)];
  if (measure === 46) return [strike(2, 81), rest(6)];
  return [strike(8, 88)];
}
function organBar(harmony: Harmony, measure: number): RawBeat[] {
  const chord = pitches(harmony.organ);
  if (measure === 47) return [beat(chord, 8, 58)];
  if (bridge(measure)) {
    if (measure === 24) return [beat(chord, 6, 53), rest(2)];
    if (measure === 25) return [beat(chord, 4, 52), rest(4)];
    if (measure === 26) return [rest(2), beat(chord, 4, 54), rest(2)];
    return [beat(chord, 4, 56), rest(4)];
  }
  if (bassBreak(measure) || measure < 3 || measure >= 32 && measure < 36 || measure === 46) return [rest()];
  if (chorus(measure) && measure % 2 === 0) return [rest(2), beat(chord, 4, finale(measure) ? 60 : 53), rest(2)];
  if ([3, 7, 11, 13, 45].includes(measure)) return [rest(6), beat(chord, 2, 51)];
  return [rest()];
}
// Drum fills take over the cymbal hand at the end of a phrase. Each pitch is a
// different stroke on the GM kit, and the spaces are part of the fill.
type KitStroke = readonly [pulse: number, pitch: number, velocity: number];
const drumFills: Partial<Record<number, readonly KitStroke[]>> = {
  3: [[6.5, 38, 56], [7, 45, 80]],
  11: [[6, 38, 98], [7, 47, 82], [7.5, 45, 91]],
  15: [[5, 50, 75], [5.5, 47, 84], [6, 38, 99], [7, 43, 92]],
  31: [[6, 37, 75], [7, 38, 84]],
  35: [[5.5, 50, 82], [6, 38, 98], [6.5, 47, 87], [7, 45, 95], [7.5, 43, 101]],
};

function drumBar(_harmony: Harmony, measure: number): RawBeat[] {
  const hit = (pitch: number, velocity: number): RawNote => ({ fret: pitch, string: 0, velocity });
  const stroke = (length: Pulse, ...notes: RawNote[]) =>
    notes.length ? beat(notes, length, Math.max(...notes.map(note => Number(note.velocity)))) : rest(length);

  if (measure === 24) return [rest()];
  if (measure === 25) return [stroke(2, hit(42, 38)), rest(2), stroke(2, hit(37, 49)), rest(2)];
  if (measure === 26) return [stroke(2, hit(36, 64), hit(42, 43)), rest(2), stroke(2, hit(37, 53)), rest(2)];
  if (measure === 27) return [stroke(4, hit(36, 71)), rest(2), stroke(1, hit(45, 66)), stroke(1, hit(38, 79))];
  if (measure === 46) return [stroke(4, hit(36, 93), hit(49, 69)), stroke(1, hit(47, 79)), stroke(1, hit(45, 73)), rest(2)];
  if (measure === 47) return [stroke(8, hit(36, 100), hit(49, 83))];

  const feature = bassBreak(measure);
  const finalChorus = finale(measure);
  const kickLevel = finalChorus ? 115 : feature || measure < 2 ? 94 : 102;
  const snareLevel = finalChorus ? 113 : feature ? 68 : measure < 2 ? 86 : 98;
  const kick = kickPulses(measure);
  const fill = drumFills[measure] ?? [];
  const fillStart = fill[0]?.[0] ?? 8;
  const crash = [4, 16, 32, 36, 40, 44].includes(measure);
  const quarters = feature || [12, 32, 33, 44, 45].includes(measure);
  const ride = chorus(measure) || measure >= 32 && measure < 36;
  const ghostPulse = [5, 9, 13, 21, 37, 41].includes(measure) ? 1.5
    : [4, 8, 18, 34, 38].includes(measure) ? 5.5 : -1;
  const notesAt = (pulse: number): RawNote[] => {
    const notes: RawNote[] = [];
    const fillHit = fill.find(([position]) => position === pulse);
    if (fillHit) notes.push(hit(fillHit[1], fillHit[2]));
    if (kick.includes(pulse)) notes.push(hit(36, kickLevel - (pulse % 1 ? 15 : pulse === 0 || pulse === 4 ? 0 : 6)));
    if (pulse === ghostPulse) notes.push({ ...hit(38, finalChorus ? 54 : 45), ghost: true });
    if (pulse % 1 || pulse >= fillStart) return notes;

    if (pulse === 0 && crash) notes.push(hit(49, finalChorus ? 92 : 78));
    else if (!quarters || pulse % 2 === 0) {
      const open = pulse === 7 && [2, 6, 10, 13, 14].includes(measure);
      const cymbal = ride ? 51 : open ? 46 : 42;
      const strong = finalChorus ? 77 : feature ? 54 : 66;
      notes.push(hit(cymbal, pulse % 2 ? strong - 20 : strong));
    }
    const backbeat = measure === 45 ? pulse === 4 : pulse === 2 || pulse === 6;
    if (backbeat) notes.push(hit(feature || measure === 45 ? 37 : 38, snareLevel - (measure === 45 ? 18 : 0)));
    return notes;
  };
  const beats: RawBeat[] = [];
  const length = stopTime(measure) ? 6 : 8;
  for (let pulse = 0; pulse < length; pulse++) {
    const down = notesAt(pulse);
    const pickup = notesAt(pulse + 0.5);
    if (pickup.length) beats.push(stroke(0.5, ...down), stroke(0.5, ...pickup));
    else beats.push(stroke(1, ...down));
  }
  if (stopTime(measure)) beats.push(rest(2));
  return beats;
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
  return { ...WELCOME_SCORE_METADATA, defaultTrack: 0, source: 'file', parts };
}
