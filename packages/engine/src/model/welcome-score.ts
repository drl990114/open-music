import type { RawBeat, RawMeasure, RawNote, RawPart, SongDocument } from './score.ts';
import { WELCOME_SCORE_METADATA } from './welcome-score-info.ts';
export { WELCOME_SCORE_ID, WELCOME_SCORE_TITLE, WELCOME_SCORE_TITLES } from './welcome-score-info.ts';

export const WELCOME_SCORE_ARRANGEMENT = {
  arrangementModel: 'GPT-6.3 Astra',
  authorship: 'OpenMusic 原创示范；旋律、贝斯 riff 与段落独立编写，只采用通用摇滚编制与演奏语汇，未引用其他歌曲。',
  tempo: 136, key: 'E minor', measures: 48, durationSeconds: 48 * 4 * 60 / 136,
  character: '拨片贝斯与底鼓从第一拍起步，副歌重音分成 3+3+2。风琴在桥段接过旋律，贝斯爬升后由吉他接句。尾段将主歌动机升高八度。',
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

type Articulation = Pick<RawNote, 'hp' | 'vibrato' | 'tie' | 'bend' | 'slide'>;
type LeadBar = readonly (readonly [number | null, Pulse, Articulation?])[];
const vibrato = { vibrato: true };
const legato = { hp: true };
const sustain = { tie: true };
const slide = { slide: 'legato' };
const bendToB = { bend: { tone: 200, points: [
  { position: 0, tone: 0 }, { position: 60, tone: 200 },
] } };
// Hammer onto G just before beat two. The last chorus brings back the
// same rhythm an octave up, in seventeenth position.
const theme = (transpose: 0 | 12): LeadBar => [
  [64 + transpose, 1.5, legato], [67 + transpose, 0.5], [71 + transpose, 2, legato],
  [69 + transpose, 2], [67 + transpose, 1], [64 + transpose, 1],
];
const chorusCall: LeadBar = [[76, 3, vibrato], [79, 1, legato], [78, 2], [74, 2]];
const lead: readonly LeadBar[] = [
  [[null, 8]], [[null, 8]], [[null, 4], [67, 1.5, legato], [64, 0.5], [null, 2]],
  [[66, 3, vibrato], [69, 1], [null, 3], [62, 1]],
  // Two statements of the theme. Carry G over the C–G change instead of
  // picking the same note again on the bar line.
  theme(0),
  [[null, 1], [64, 1], [67, 1], [72, 2], [71, 1], [67, 2]],
  [[67, 1, sustain], [71, 1], [74, 3, vibrato], [71, 1], [69, 1], [67, 1]],
  [[69, 3], [66, 1, legato], [64, 2], [null, 2]],
  [[null, 1], [64, 1, legato], [67, 1], [71, 2], [74, 1], [71, 1], [69, 1]],
  [[72, 3, vibrato], [71, 1], [67, 1], [64, 1], [null, 2]],
  [[69, 1.5], [71, 0.5], [72, 2], [71, 1], [69, 1], [67, 2]],
  [[66, 3], [63, 1], [59, 2], [null, 2]],
  // An ascending answer ends on the leading tone. Leave beat four to the kit.
  [[null, 2], [67, 1], [71, 1], [72, 3], [67, 1]],
  [[69, 2], [74, 3, vibrato], [69, 1], [66, 1], [69, 1]],
  [[71, 2], [76, 1.5, legato], [79, 0.5], [78, 1], [76, 1], [71, 2]],
  [[75, 3, vibrato], [78, 1], [75, 2], [null, 2]],
  // Stretch the D over the next downbeat. The first chorus stays below the
  // high B, leaving the top of the register for the solo and final return.
  chorusCall,
  [[74, 1, sustain], [71, 1], [74, 1], [79, 3, vibrato], [null, 1], [76, 1]],
  [[78, 3], [76, 1], [74, 2], [69, 2]],
  [[null, 1], [72, 1], [74, 1], [76, 3, vibrato], [null, 2]],
  [[71, 1], [76, 2], [79, 3], [78, 1, legato], [76, 1]],
  [[74, 3], [71, 1], [null, 1], [74, 1], [79, 2]],
  [[81, 3, vibrato], [79, 1], [76, 2], [72, 2]],
  [[75, 3], [71, 1], [66, 2], [null, 2]],
  // Let the organ sing the descending answer before the guitar rejoins.
  [[null, 8]], [[null, 4], [67, 1.5], [69, 0.5], [71, 2]],
  [[72, 3, vibrato], [71, 1], [69, 2], [null, 2]], [[66, 3], [63, 1], [null, 4]],
  [[null, 8]], [[null, 8]], [[null, 8]], [[null, 6], [71, 1, slide], [74, 1]],
  // The solo answers the bass climb, then bends A up to B over the dominant.
  [[76, 3, vibrato], [71, 1], [null, 1], [76, 1, legato], [79, 1], [78, 1]],
  [[76, 2], [72, 1], [71, 0.5], [72, 0.5], [null, 1], [76, 1], [79, 1], [81, 1]],
  [[78, 3, vibrato], [76, 1], [74, 1], [76, 0.5, legato], [78, 0.5], [81, 2]],
  [[81, 3, bendToB], [78, 0.5], [75, 0.5], [71, 2], [null, 1], [75, 1]],
  chorusCall,
  [[74, 1, sustain], [79, 2], [81, 1], [83, 2, vibrato], [81, 1], [79, 1]],
  [[78, 2, legato], [76, 1], [74, 3, vibrato], [69, 1], [74, 1]],
  [[76, 3], [79, 1], [76, 1], [72, 1], [null, 2]],
  theme(12),
  [[null, 1], [79, 1], [83, 3, vibrato], [81, 1], [79, 1], [74, 1]],
  [[76, 1], [79, 1], [81, 3, vibrato], [79, 1], [76, 1], [72, 1]],
  [[75, 3], [78, 1], [75, 1], [71, 1], [null, 2]],
  // Release the high register one phrase at a time.
  [[76, 3, vibrato], [71, 1], [67, 2], [null, 2]],
  [[null, 1], [64, 1], [67, 1], [72, 3], [71, 1], [67, 1]],
  [[66, 3], [63, 1], [59, 2], [null, 2]], [[64, 8, vibrato]],
];

function beat(notes: RawNote[], pulses: Pulse, velocity = 78): RawBeat {
  const dotted = pulses === 1.5 || pulses === 3 || pulses === 6;
  return {
    type: (dotted ? 12 : 8) / pulses,
    duration: Number.isInteger(pulses) ? [pulses, 8] : [pulses * 2, 16],
    ...(dotted ? { dots: 1 } : {}),
    velocity: velocity >= 103 ? 'ff' : velocity >= 87 ? 'f' : velocity >= 71 ? 'mf' : velocity >= 55 ? 'mp' : velocity >= 39 ? 'p' : 'pp',
    ...(notes.length ? {} : { rest: true }),
    notes: notes.length ? notes.map(note => ({ ...note, velocity: note.velocity ?? velocity })) : [{ rest: true }],
  };
}
const rest = (pulses: Pulse = 8) => beat([], pulses);
const pitches = (values: readonly number[]) => values.map(fret => ({ fret, string: 0 }));
function fretted(pitch: number, tuning: readonly number[], center = 0): RawNote {
  const choices = tuning.map((open, string) => ({ fret: pitch - open, string })).filter(note => note.fret >= 0 && note.fret <= 24);
  choices.sort((a, b) => Math.abs(a.fret - center) - Math.abs(b.fret - center) || a.string - b.string);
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
  // Octave call and a sixteenth-note turn back towards C.
  0: [[28, 2], [40, 1], [38, 1], [35, 2], [31, 1], [33, 1]],
  1: [[28, 1.5], [31, 0.5], [35, 1], [38, 1], [40, 1.5], [38, 0.5], [31, 1], [35, 1]],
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
  28: [[28, 2], [40, 1], [38, 1], [35, 1.5], [31, 0.5], [35, 1], [38, 1]],
  29: [[28, 1], [35, 1], [38, 0.5], [40, 0.5], [43, 1], [47, 1.5], [43, 0.5], [40, 1], [35, 1]],
  30: [[36, 1.5], [40, 0.5], [43, 1], [47, 1], [48, 1], [47, 0.5], [45, 0.5], [43, 1], [40, 1]],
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
  const level = bridge(measure) ? 74 : finale(measure) ? 111 : bassBreak(measure) ? 106
    : chorus(measure) ? 104 : measure >= 45 ? 93 : measure >= 32 ? 97 : 100;
  let position = 0;
  return phrase.map(([pitch, length]) => {
    const tied = position === 0 && tiedBassDownbeat(measure);
    const accent = (position === 0 && !tied) || kicks.includes(position);
    position += length;
    if (pitch === null) return rest(length);
    const note = fretted(pitch, bassTuning);
    if (tied) note.tie = true;
    return beat([note], length, accent ? level : length === 0.5 ? level - 31 : level - 15);
  });
}
function leadBar(_harmony: Harmony, measure: number): RawBeat[] {
  const velocity = finale(measure) ? 107 : bridge(measure) ? 63 : measure < 4 ? 74
    : measure >= 32 && measure < 36 ? 98 : chorus(measure) ? 93 : measure >= 44 ? 85 : 82;
  // Keep connected notes on one string, within reach in each position.
  const high = (measure >= 14 && measure < 24) || (measure >= 31 && measure <= 44);
  const center = measure === 40 ? 18 : high ? 14 : 6;
  let onset = 0;
  return lead[measure].map(([pitch, pulses, technique]) => {
    const accent = pulses < 1 ? -19 : pulses >= 3 ? 6 : onset === 0 ? 4 : onset % 2 === 0 ? 0 : -9;
    onset += pulses;
    if (pitch === null) return rest(pulses);
    const note = fretted(pitch, guitarTuning, center);
    if (technique) Object.assign(note, structuredClone(technique));
    return beat([note], pulses, velocity + accent);
  });
}
function rhythmBar(harmony: Harmony, measure: number): RawBeat[] {
  const chord = harmony.guitar.flatMap((fret, string) => fret === null ? [] : [{ fret, string }]);
  const strike = (pulses: Pulse, velocity: number, clipped = false) =>
    beat(clipped ? chord.map(note => ({ ...note, staccato: true })) : chord, pulses, velocity);
  if ([0, 1, 24, 25, 28, 29].includes(measure)) return [rest()];
  // Answer in pairs of strings. Play the inner voice alone in the spaces
  // between the lead phrases; save the full distorted voicing for the build.
  const upper = (length: Pulse, velocity: number) => beat(chord.slice(0, 2), length, velocity);
  const inner = (length: Pulse) => beat([chord[1]], length, 60);
  if (measure === 2) return [rest(1), upper(2, 60), rest(1), rest(4)];
  if (measure === 3) return [rest(1), inner(1), rest(3), upper(1, 72), rest(2)];
  if (measure < 12) {
    if (measure === 7 || measure === 11) return [rest(1), upper(2, 71), rest(1), rest(4)];
    if (measure % 2) return [rest(1), inner(1), rest(3), upper(2, 72), rest(1)];
    return [rest(1), upper(1, 76), rest(3), inner(1), rest(1), upper(1, 61)];
  }
  // Open the chord lengths in the build, then cut on four for the drum fill.
  if (measure === 12) return [strike(3, 78), rest(1), inner(1), upper(2, 69), rest(1)];
  if (measure === 13) return [strike(3, 80), rest(2), strike(1, 74, true), rest(2)];
  if (measure === 14) return [strike(3, 84), strike(1, 74, true), rest(1), strike(1, 82, true), rest(2)];
  if (measure === 15) return [strike(3, 86), rest(1), strike(2, 83), rest(2)];
  if (measure === 31) return [rest(1), inner(1), rest(2), strike(2, 79), rest(2)];
  // Split the B7 between the guitar (D♯ and B) and organ (the seventh).
  // The last, shorter response leaves the snare and bass on their own.
  if (stopTime(measure)) return [beat([chord[0], chord[2]], 3, 80), rest(1), inner(1), rest(3)];
  if (chorus(measure)) {
    const accent = finale(measure) ? 93 : 85;
    if (measure === 19 || measure === 39) return [strike(3, accent), rest(1), inner(1), upper(3, 74)];
    return measure % 2
      ? [rest(1), upper(2, 79), rest(1), strike(2, accent), rest(1), inner(1)]
      : [strike(3, accent), upper(2, accent - 8), rest(1), strike(1, accent, true), rest(1)];
  }
  if (measure === 26 || measure === 30) return [rest(4), upper(2, 60), rest(2)];
  if (measure === 27) return [rest(4), inner(2), rest(2)];
  if (measure >= 32 && measure < 36) return measure % 2
    ? [rest(1), strike(3, 76), rest(1), strike(1, 70, true), rest(2)]
    : [strike(3, 79), rest(1), rest(4)];
  if (measure === 44) return [strike(3, 82), rest(1), upper(2, 76), rest(2)];
  if (measure === 45) return [inner(2), upper(2, 68), rest(4)];
  if (measure === 46) return [beat([chord[0], chord[2]], 2, 72), rest(6)];
  return [beat(chord.slice(1), 8, 65)];
}
function organBar(harmony: Harmony, measure: number): RawBeat[] {
  const chord = pitches(harmony.organ);
  if (measure === 47) return [beat(chord, 8, 79)];
  if (stopTime(measure)) return [beat(chord, 3, 73), rest(1), beat(chord, 2, 65), rest(2)];
  if (bridge(measure)) {
    // Over the bass C, the upper voice descends B–A–G. The lead takes
    // over on beat three of the following bar.
    if (measure === 24) return [
      beat(pitches([64, 67, 71]), 4, 93), beat(pitches([60, 64, 69]), 2, 81), beat(chord, 2, 78),
    ];
    if (measure === 25) return [beat(chord, 3, 87), beat(pitches([62, 69]), 1, 78), rest(4)];
    if (measure === 26) return [rest(2), beat(chord, 4, 76), rest(2)];
    return [beat(chord, 4, 78), beat(pitches([63, 66]), 2, 69), rest(2)];
  }
  if (bassBreak(measure) || measure < 3 || measure >= 32 && measure < 36 || measure === 46) return [rest()];
  if (chorus(measure) && measure % 2 === 0) return [rest(2), beat(chord, 4, finale(measure) ? 72 : 60), rest(2)];
  if (measure === 19 || measure === 39) return [rest(4), beat(pitches([64, 67, 71]), 2, 63), beat(pitches([64, 67, 69]), 2, 62)];
  if (measure === 45) return [beat(pitches([64, 67, 71]), 4, 69), beat(pitches([64, 67, 69]), 2, 60), beat(chord, 2, 56)];
  if ([3, 7, 11, 13].includes(measure)) return [rest(6), beat(chord, 2, 62)];
  return [rest()];
}
// Drum fills take over the cymbal hand at the end of a phrase. Each pitch is a
// different stroke on the GM kit, and the spaces are part of the fill.
type KitStroke = readonly [pulse: number, pitch: number, velocity: number];
const drumFills: Partial<Record<number, readonly KitStroke[]>> = {
  3: [[6.5, 38, 56], [7, 45, 80]],
  11: [[6, 38, 98], [7, 47, 82], [7.5, 45, 91]],
  15: [[5, 50, 75], [5.5, 47, 84], [6, 38, 99], [7, 43, 92]],
  19: [[6, 38, 99], [7, 47, 72], [7.5, 45, 84]],
  31: [[6, 37, 75], [7, 38, 84]],
  35: [[5.5, 50, 82], [6, 38, 98], [6.5, 47, 87], [7, 45, 95], [7.5, 43, 101]],
  39: [[6, 38, 110], [6.5, 50, 75], [7, 47, 87], [7.5, 43, 105]],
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
      const strong = finalChorus ? 77 : feature ? 56 : 69;
      notes.push(hit(cymbal, pulse % 2 ? strong - 21 : pulse === 0 || pulse === 4 ? strong + 7 : strong));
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
    { name: '拨片贝斯 · Pick bass', instrumentId: 34, channel: 0, volume: 106, pan: 64, tuning: bassTuning, clef: 'F4', arrange: bassBar },
    { name: '主音吉他 · Overdriven lead', instrumentId: 29, channel: 1, volume: 99, pan: 71, tuning: guitarTuning, clef: 'G2', arrange: leadBar },
    { name: '节奏吉他 · Rhythm guitar', instrumentId: 30, channel: 2, volume: 51, pan: 38, tuning: guitarTuning, clef: 'G2', arrange: rhythmBar },
    { name: '鼓组 · Acoustic drums', instrumentId: 1024, channel: 9, volume: 98, pan: 64, tuning: [] as number[], clef: 'Neutral', arrange: drumBar },
    { name: '风琴回应 · Organ answer', instrumentId: 16, channel: 3, volume: 102, pan: 84, tuning: [0], clef: 'G2', arrange: organBar },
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
