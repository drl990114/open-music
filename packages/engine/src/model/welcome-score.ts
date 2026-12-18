import type { RawBeat, RawMeasure, RawNote, RawPart, SongDocument } from './score.ts';
import { WELCOME_SCORE_METADATA, WELCOME_SCORE_TIMING } from './welcome-score-info.ts';
export { WELCOME_SCORE_ID, WELCOME_SCORE_TITLE, WELCOME_SCORE_TITLES } from './welcome-score-info.ts';

export const WELCOME_SCORE_ARRANGEMENT = {
  arrangementModel: 'GPT-6.3 Astra',
  authorship: 'OpenMusic 原创器乐曲。贝斯动机、旋律、和声与乐队分谱独立创作。',
  ...WELCOME_SCORE_TIMING, key: 'F# minor',
  character: '贝斯先弹两次低 F♯，借 E 的切分反弹上行。吉他从弱拍唱出三音动机，副歌在 A 大调展开，尾声落到 F♯ 大三和弦。',
  sections: [
    { measure: 0, name: '破风 · Bass riff' }, { measure: 4, name: '应答 · Band hook' },
    { measure: 8, name: '夜路 · Verse' }, { measure: 16, name: '蓄势 · Lift' },
    { measure: 20, name: '天际 · Chorus' }, { measure: 28, name: '微光 · Bridge' },
    { measure: 32, name: '追逐 · Bass break' }, { measure: 36, name: '越岭 · Guitar solo' },
    { measure: 44, name: '破晓 · Final chorus' }, { measure: 52, name: '回响 · Tag' },
    { measure: 56, name: '向阳 · Coda' },
  ],
} as const;

type Pulse = 0.5 | 1 | 1.5 | 2 | 3 | 4 | 6 | 8; // eighth notes
const guitarTuning = [64, 59, 55, 50, 45, 40];
const bassTuning = [43, 38, 33, 28];

// The two guitarists voice each chord differently. The clean part picks
// strings 1–4, the rhythm part takes a fifth from the low E or A string.
type Shape = { name: string; clean: number[]; power: RawNote[] };
function shape(name: string, clean: number[], string: 4 | 5, fret: number): Shape {
  return { name, clean, power: [
    { string: string - 2, fret: fret + 2 }, { string: string - 1, fret: fret + 2 }, { string, fret },
  ] };
}
const Fsm = shape('F#m7', [0, 2, 2, 4], 5, 2);
const A = shape('A', [0, 2, 2, 2], 4, 0);
const ACs = { ...A, name: 'A/C#' };
const AE = { ...A, name: 'A/E' };
const Bm = shape('Bm7', [2, 3, 2, 4], 4, 2);
const BDs = shape('B7/D#', [2, 0, 2, 1], 4, 2);
const Csm = shape('C#m7', [4, 5, 4, 6], 4, 4);
const Cs7 = shape('C#7', [4, 6, 4, 6], 4, 4);
const D = shape('Dmaj7', [2, 2, 2, 0], 4, 5);
const D9 = shape('Dadd9', [0, 3, 2, 4], 4, 5);
const Dm = shape('Dm6', [1, 0, 2, 0], 4, 5);
const E = shape('E', [0, 0, 1, 2], 5, 0);
const EGs = { ...E, name: 'E/G#' };
const Esus = shape('Esus4', [0, 0, 2, 2], 5, 0);
const Fs = shape('F#', [2, 2, 3, 4], 5, 2);

type BassHit = readonly [pitch: number | null, length: Pulse, accent?: 'kick' | 'tie' | 'soft'];
type BassLine = readonly BassHit[];
type GuitarNote = readonly [pitch: number | null, length: Pulse, effect?: 'ring' | 'tie' | 'hammer' | 'slide' | 'bend'];
type Melody = readonly GuitarNote[];
type Bar = readonly [chord: Shape, bass: BassLine, lead: Melody];
const k = (pitch: number, length: Pulse = 1): BassHit => [pitch, length, 'kick'];
const space: Melody = [[null, 8]];

// F#–F#–E spans the snare on two and the downstroke of three. Only
// the last beat changes the direction of the second bar.
const riff: BassLine = [k(30, 2), [30, 1], k(28, 2), k(30), [33, 1], [35, 1]];
const reply: BassLine = [k(30, 2), [30, 1], k(28, 2), k(30), [33, 2]];
const run = (root: number, fifth: number, approach: number): BassLine =>
  [k(root, 2), [root, 1, 'soft'], k(root), k(fifth, 2), [root, 1], [approach, 1]];
const pulse = (root: number, next: number): BassLine =>
  [k(root, 2), [root, 1], k(root, 2), [root, 1, 'soft'], [root, 1], k(next)];
const eighths = (root: number, fifth: number, next: number): BassLine =>
  [k(root), [root, 1], [root, 1, 'soft'], k(root), k(fifth), [root, 1], [root, 1, 'soft'], k(next)];
const call: Melody = [[null, 1], [73, 2], [76, 1], [78, 3, 'ring'], [76, 1]];
const answer: Melody = [[73, 2], [69, 1], [71, 2], [68, 1], [69, 2]];

// The refrain broadens into A major over a descending A–G#–F#–E bass.
// The second pass goes higher while the rhythm section doubles its strokes.
function refrain(last: boolean): Bar[] {
  const drive = last ? eighths : run;
  return [
    [A, drive(33, 40, 33), [[81, 4, 'ring'], [80, 1], [78, 1], [76, 2]]],
    [EGs, pulse(32, 30), [[76, 2, 'tie'], [71, 1], [73, 1], [76, 3, 'ring'], [73, 1]]],
    [Fsm, [[30, 2, 'tie'], [30, 1], k(37), k(30, 2), [33, 1], [30, 1]], call],
    [{ ...Csm, name: 'C#m7/E' }, drive(28, 35, 37), last
      ? [[80, 3], [83, 1], [81, 2], [80, 1], [76, 1]]
      : [[73, 3], [71, 1], [68, 2], [null, 2]]],
    [D9, drive(38, 45, 38), [[null, 1], [69, 1], [73, 1], [74, 3, 'ring'], [73, 1], [69, 1]]],
    [ACs, run(37, 40, 37), last
      ? [[76, 2], [81, 3, 'ring'], [80, 1], [78, 1], [76, 1]]
      : [[76, 3], [73, 1], [69, 3], [null, 1]]],
    [Bm, drive(35, 42, 33), [[71, 2], [73, 1], [74, 1], [78, 2, 'ring'], [76, 1], [74, 1]]],
    [E, [k(28, 2), [35, 1], k(40), k(28, 4)], last
      ? [[71, 1], [74, 1], [76, 2], [80, 3], [76, 1]]
      : [[71, 2], [74, 1], [76, 1], [76, 4]]],
  ];
}

const music: readonly Bar[] = [
  // 1–8. Bass and kick first, then the two guitars answer across the bar.
  [Fsm, riff, space], [Fsm, reply, space],
  [Fsm, riff, call], [Fsm, reply, answer],
  [D, run(38, 45, 38), call],
  [ACs, run(37, 40, 37), [[73, 2], [69, 1], [71, 2], [73, 1], [76, 2, 'ring']]],
  [Bm, run(35, 42, 35), [[74, 2], [73, 1], [71, 2], [69, 1], [66, 2]]],
  [Cs7, [k(37, 2), [37, 1], k(32), k(37, 2), [35, 1], [32, 1]], [[68, 3], [65, 1], [61, 2], [null, 2]]],
  // 9–16. Lower the call an octave. Keep the eighth-note motion behind
  // the longer, almost vocal lines, leaving the tail of each answer open.
  [Fsm, run(30, 37, 30), [[null, 1], [61, 2], [64, 1], [66, 3], [64, 1]]],
  [AE, pulse(28, 38), [[61, 3], [59, 1], [57, 2], [null, 2]]],
  [D, [[38, 3, 'tie'], [45, 1], k(38, 2), [37, 1], [33, 1]], [[null, 2], [57, 1], [61, 1], [64, 2], [62, 2]]],
  [Bm, [k(35, 2), [35, 1, 'soft'], k(35), k(42, 2), [null, 1], [28, 1]], [[59, 4, 'ring'], [null, 2], [61, 1], [64, 1]]],
  [{ ...Fsm, name: 'F#m7/A' }, run(33, 37, 33), [[66, 3], [69, 1], [68, 2], [66, 1], [64, 1]]],
  [EGs, run(32, 35, 37), [[64, 3, 'tie'], [59, 1], [64, 2], [null, 2]]],
  [D9, run(38, 45, 38), [[null, 1], [62, 1], [66, 2], [69, 3, 'ring'], [68, 1]]],
  [Cs7, [k(37, 2), [37, 1], k(32), k(37, 2), [null, 1], [37, 1]], [[68, 1, 'tie'], [65, 2], [61, 1], [null, 4]]],
  // 17–20. Rising melody against an increasingly insistent low pedal.
  [Bm, run(35, 42, 37), [[59, 2], [62, 1], [66, 2], [69, 1], [66, 2]]],
  [D, eighths(38, 45, 37), [[62, 2], [66, 1], [69, 2], [73, 1], [69, 2]]],
  [Esus, eighths(28, 35, 28), [[71, 3], [73, 1], [76, 2], [78, 2]]],
  [E, [k(28), [28, 1], [28, 1], k(35), k(40, 2), [35, 1], [32, 1]], [[80, 3, 'ring'], [76, 1], [null, 2], [73, 1], [76, 1]]],
  ...refrain(false),
  // 29–32. E stays in the air over Dmaj7. The clean guitar's top note
  // descends F#–F–E while the backbeat carries through the change.
  [D, [k(38, 3), [45, 1], k(38, 2), [45, 2]], [[76, 2, 'tie'], [null, 4], [73, 1], [74, 1]]],
  [Dm, [k(38, 3), [45, 1], k(38, 4)], [[77, 3, 'ring'], [76, 1], [74, 2], [null, 2]]],
  [ACs, [k(37, 3), [40, 1], k(33, 3), [35, 1]], [[null, 1], [73, 1], [76, 2], [69, 3, 'ring'], [68, 1]]],
  [Cs7, run(37, 44, 28), [[68, 2, 'tie'], [65, 1], [61, 3], [null, 2]]],
  // 33–36. The returning bass figure climbs out of the bottom register.
  [Fsm, riff, space],
  [Fsm, [k(30, 2), [30, 1], k(28, 2), k(33), [35, 1], [37, 1]], space],
  [D, [k(38, 2), [42, 1], k(45, 2), k(49), [47, 1], [45, 1]], space],
  [E, [k(40, 2), [35, 1], k(32), k(28, 2), [32, 1], [28, 1]], [[null, 6], [73, 1, 'slide'], [76, 1]]],
  // 37–44. The solo starts by lengthening the last note of the opening call.
  [Fsm, run(30, 37, 30), [[78, 4, 'ring'], [76, 1], [73, 1], [69, 1], [73, 1]]],
  [AE, run(28, 33, 37), [[76, 1.5, 'hammer'], [73, 0.5], [71, 1], [69, 1], [64, 2], [null, 1], [69, 1]]],
  [BDs, run(39, 42, 39), [[71, 1], [75, 1], [78, 2], [81, 1], [78, 1], [75, 2]]],
  [D, run(38, 45, 37), [[74, 3, 'ring'], [73, 1], [69, 2], [null, 2]]],
  [Bm, eighths(35, 42, 35), [[null, 1], [66, 1], [69, 0.5, 'hammer'], [71, 0.5, 'hammer'], [69, 1], [74, 2], [71, 1], [69, 1]]],
  [Csm, eighths(37, 44, 37), [[68, 1], [71, 1], [73, 1], [76, 1], [80, 2], [78, 1, 'hammer'], [76, 1]]],
  [D, run(38, 45, 37), [[76, 3, 'bend'], [null, 1], [78, 1], [76, 1], [74, 1], [73, 1]]],
  [E, run(28, 35, 32), [[71, 2], [68, 1], [71, 1], [76, 2], [78, 1], [80, 1]]],
  ...refrain(true),
  // 53–60. Bring the borrowed chord back in full voice. The last
  // minor riff resolves to major when the clean guitar lifts A to A#.
  [D9, eighths(38, 45, 38), [[81, 4, 'ring'], [78, 2], [76, 1], [74, 1]]],
  [Dm, run(38, 45, 37), [[77, 3], [76, 1], [74, 3, 'ring'], [71, 1]]],
  [AE, run(28, 33, 35), [[73, 3], [76, 1], [81, 2], [80, 1], [76, 1]]],
  [Cs7, run(37, 44, 28), [[77, 3, 'ring'], [73, 1], [68, 2], [null, 2]]],
  [Fsm, riff, call], [Fsm, reply, answer],
  [Esus, [k(28, 2), [35, 1], k(40), k(28, 2), [35, 1], [28, 1]], [[71, 2], [69, 1], [68, 1], [64, 2], [null, 2]]],
  [Fs, [k(30, 8)], [[66, 8, 'ring']]],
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
function fretted(pitch: number, tuning: readonly number[], center = 0): RawNote {
  const choices = tuning.map((open, string) => ({ fret: pitch - open, string })).filter(note => note.fret >= 0 && note.fret <= 24);
  choices.sort((a, b) => Math.abs(a.fret - center) - Math.abs(b.fret - center) || a.string - b.string);
  if (!choices.length) throw new Error(`Welcome score pitch ${pitch} is outside its instrument range`);
  return choices[0];
}

const chorus = (m: number) => m >= 20 && m < 28 || m >= 44 && m < 56;
const bridge = (m: number) => m >= 28 && m < 32;
const verse = (m: number) => m >= 8 && m < 16;
const solo = (m: number) => m >= 36 && m < 44;

function bassBar([, line]: Bar, m: number): RawBeat[] {
  return line.map(([pitch, length, accent]) => {
    if (pitch === null) return rest(length);
    const note = fretted(pitch, bassTuning);
    if (accent === 'tie') note.tie = true;
    const strong = bridge(m) ? 93 : 111;
    const level = accent === 'kick' ? (length > 1 ? strong : strong - 12)
      : accent === 'soft' || bridge(m) ? 64 : 81;
    return beat([note], length, level);
  });
}

function leadBar([, , melody]: Bar, m: number): RawBeat[] {
  const level = verse(m) || bridge(m) ? 72 : chorus(m) || solo(m) ? 94 : 85;
  return melody.map(([pitch, length, effect]) => {
    if (pitch === null) return rest(length);
    const note = fretted(pitch, guitarTuning, verse(m) ? 6 : 10);
    if (effect === 'tie') note.tie = true;
    if (effect === 'ring') note.vibrato = true;
    if (effect === 'hammer') note.hp = true;
    if (effect === 'slide') note.slide = 'legato';
    if (effect === 'bend') note.bend = { tone: 200, points: [
      { position: 0, tone: 0 }, { position: 24, tone: 200 }, { position: 60, tone: 200 },
    ] };
    return beat([note], length, level + (length >= 3 ? 8 : length <= 1 ? -10 : 0));
  });
}

function rhythmBar([shape]: Bar, m: number): RawBeat[] {
  const open = (length: Pulse, level = 84) => beat(shape.power, length, level);
  const down = (length: Pulse = 1) => beat(shape.power.slice(1).map(n => ({ ...n, palmMute: true })), length, 68);
  if (m < 2 || m === 32 || m === 33) return [rest()];
  if (m === 59) return [open(8)];
  if (m === 58) return [open(3), open(1), open(2), rest(2)];
  if (m < 4 || m === 56 || m === 57) return [open(3), open(1, 67), open(2), rest(2)];
  if (m === 7 || m === 19 || m === 35 || m === 43 || m === 55) return [open(3), down(), open(2), down(), down()];
  if (verse(m)) {
    if (m < 12) return [rest()];
    return [down(), down(), rest(1), down(), down(2), rest(2)];
  }
  if (bridge(m)) return m === 28 ? [open(4, 63), rest(4)] : [rest()];
  if (m === 34) return [rest(3), open(2), rest(1), down(), down()];
  if (m >= 16 && m < 19) return [down(), down(), down(), open(1), down(), down(), open(2)];
  if (m === 27) return [open(3), open(1), open(4, 68)];
  if (solo(m)) return m % 2
    ? [open(3), down(), open(2), down(), down()]
    : [open(2), down(), down(), open(3), down()];
  const accent = m >= 44 ? 94 : 82;
  return m % 2
    ? [open(3, accent), open(2), down(), open(1), open(1, 66)]
    : [open(2, accent), down(), open(1), open(2, accent), down(), down()];
}

function cleanGuitar([shape]: Bar, m: number): RawMeasure['voices'] {
  const chord = shape.clean.map((fret, string) => ({ string, fret }));
  const pick = (string: number, length: Pulse = 1, level = 66) => beat([chord[string]], length, level);
  const top = (length: Pulse, level = 75) => beat(chord.slice(0, 3), length, level);
  const single = (...beats: RawBeat[]) => [{ beats }];
  if (m < 4 || m === 32 || m === 33 || m === 56 || m === 57) return single(rest());
  if (m === 59) return single(beat(chord, 8, 87));
  if (m === 27) return single(rest(4), pick(3), pick(2), pick(1), pick(0));
  if (bridge(m)) return single(top(3), pick(1), pick(3, 2, 76), pick(2), pick(0));
  if (verse(m)) {
    // Keep the fourth string ringing under the picked figure, even in MIDI.
    const high = m % 2
      ? [rest(1), pick(1), pick(0, 2, 77), pick(1), pick(2), pick(1, 2)]
      : [rest(1), pick(2), pick(1), pick(0, 2, 75), pick(1), pick(2), pick(1)];
    return [{ beats: high }, { beats: [pick(3, 6, 75), rest(2)] }];
  }
  if (m >= 16 && m < 20 || m === 34 || m === 35) {
    return single(pick(3, 1, 79), pick(1), pick(2), pick(1), pick(0, 1, 80), pick(1), pick(2), pick(1));
  }
  if (m >= 52) return single(top(4, 85), pick(3), pick(2), pick(1), pick(0));
  if (chorus(m)) return single(rest(2), top(3, 73), rest(1), beat(chord.slice(0, 2), 2, 64));
  return m % 2 ? single(rest(4), top(3), rest(1)) : single(rest(2), top(4, 65), rest(2));
}

// Fills replace the cymbal line. The snare stays on two and four, including
// during the quiet change in bar 29, where it moves to the rim.
type Stroke = readonly [eighth: number, key: number, velocity: number];
const fills: Partial<Record<number, Stroke[]>> = {
  3: [[6, 38, 111], [7, 45, 97]],
  7: [[5, 50, 84], [6, 38, 110], [7, 45, 95], [7.5, 43, 101]],
  15: [[6, 38, 105], [7, 47, 74], [7.5, 45, 94]],
  19: [[4, 38, 105], [5, 50, 83], [5.5, 47, 86], [6, 38, 109], [7, 45, 102], [7.5, 43, 111]],
  23: [[6, 38, 104], [7, 45, 90]],
  27: [[6, 38, 83], [7, 43, 77]],
  31: [[5, 47, 79], [6, 38, 97], [7, 45, 93]],
  35: [[6, 38, 108], [6.5, 38, 72], [7, 47, 90], [7.5, 45, 101]],
  39: [[6, 38, 108], [7, 47, 97]],
  43: [[5, 50, 81], [5.5, 47, 90], [6, 38, 111], [7, 45, 99], [7.5, 43, 113]],
  51: [[6, 38, 108], [7, 45, 80], [7.5, 43, 105]],
  55: [[6, 38, 107], [7, 43, 97]],
  58: [[5, 50, 83], [6, 38, 110], [6.5, 47, 86], [7, 45, 95], [7.5, 43, 111]],
};

function drumBar([, line]: Bar, m: number): RawMeasure['voices'] {
  const hit = (key: number, level: number, length: Pulse = 1) => beat([{ fret: key, string: 0 }], length, level);
  if (m === 59) return [{ beats: [hit(49, 95, 8)] }, { beats: [hit(36, 111, 8)] }];

  // Keep the accents locked to the riff without doubling every bass note.
  const kicks = new Set<number>();
  let onset = 0;
  for (const [, length, accent] of line) {
    if (accent === 'kick') kicks.add(onset);
    onset += length;
  }
  const fill = fills[m] ?? [];
  const start = fill[0]?.[0] ?? 8;
  const crash = [2, 4, 16, 20, 24, 36, 40, 44, 48, 52, 56].includes(m);
  const upper: RawBeat[] = [];
  const lower: RawBeat[] = [];
  for (let i = 0; i < 8; i++) {
    if (i >= start) {
      const strokes = fill.filter(([at]) => Math.floor(at) === i);
      for (const [, key, level] of strokes) upper.push(hit(key, level, strokes.length === 2 ? 0.5 : 1));
    } else if (i === 0 && crash) upper.push(hit(49, m >= 44 ? 93 : 81));
    else {
      const ride = chorus(m) || solo(m);
      const open = i === 7 && [1, 5, 11, 17, 18, 33, 34, 38, 46, 54].includes(m);
      const level = bridge(m) ? 61 : verse(m) ? 72 : m >= 44 ? 91 : 80;
      upper.push(hit(open ? 46 : ride ? 51 : 42, i % 2 ? level - 16 : level));
    }
    if (kicks.has(i)) lower.push(hit(36, bridge(m) ? 89 : i % 2 ? 95 : 111));
    else if ((i === 2 || i === 6) && i < start) {
      lower.push(bridge(m) ? hit(37, 71) : hit(38, verse(m) && i === 2 ? 95 : 111));
    } else lower.push(rest(1));
  }
  return [{ beats: upper }, { beats: lower }];
}

const singleVoice = (arrange: (bar: Bar, measure: number) => RawBeat[]) =>
  (bar: Bar, measure: number) => [{ beats: arrange(bar, measure) }];

/** Fresh editable source document; no files, clocks, model calls or shared mutable state. */
export function createWelcomeScore(): SongDocument {
  const specifications = [
    { name: '拨片贝斯 · Pick bass', instrumentId: 34, channel: 0, volume: 106, pan: 64, tuning: bassTuning, clef: 'F4', arrange: singleVoice(bassBar) },
    { name: '主音吉他 · Lead guitar', instrumentId: 30, channel: 1, volume: 70, pan: 68, tuning: guitarTuning, clef: 'G2', arrange: singleVoice(leadBar) },
    { name: '失真吉他 · Rhythm guitar', instrumentId: 30, channel: 2, volume: 62, pan: 36, tuning: guitarTuning, clef: 'G2', arrange: singleVoice(rhythmBar) },
    { name: '鼓组 · Acoustic drums', instrumentId: 1024, channel: 9, volume: 97, pan: 64, tuning: [] as number[], clef: 'Neutral', arrange: drumBar },
    { name: '清音吉他 · Clean guitar', instrumentId: 27, channel: 3, volume: 76, pan: 90, tuning: guitarTuning, clef: 'G2', arrange: cleanGuitar },
  ];
  const parts: RawPart[] = specifications.map((specification, partId) => ({
    partId, name: specification.name, instrumentId: specification.instrumentId,
    strings: specification.instrumentId === 1024 ? 6 : specification.tuning.length,
    tuning: [...specification.tuning], frets: 24,
    midiChannel: specification.channel, midiVolume: specification.volume, volume: specification.volume,
    balance: specification.pan, clef: specification.clef,
    automations: { tempo: [{ measure: 0, position: 0, bpm: WELCOME_SCORE_ARRANGEMENT.tempo, type: 4 }] },
    measures: music.map((bar, measure): RawMeasure => {
      const voices = specification.arrange(bar, measure);
      if (partId === 2) voices[0].beats[0].text = { text: bar[0].name };
      const section = WELCOME_SCORE_ARRANGEMENT.sections.find(section => section.measure === measure);
      return {
        signature: [4, 4],
        ...(measure === 0 ? { keySignature: { accidentalCount: 3, mode: 'minor' } } : {}),
        ...(section ? { marker: { text: section.name } } : {}),
        ...(measure === music.length - 1 ? { doubleBarline: true } : {}),
        voices,
      };
    }),
  }));
  return { ...WELCOME_SCORE_METADATA, defaultTrack: 0, source: 'file', parts };
}
