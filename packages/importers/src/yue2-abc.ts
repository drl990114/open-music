import type { Fraction, KeySignature, RawBeat, RawMeasure, RawPart, SongDocument } from '@local-score/engine/model';
import { validateSong } from './json.ts';
import { invalidYue2Abc as invalid } from './yue2-abc-diagnostics.ts';

// YuE2's two monophonic voices use letter-wide accidentals and measure-counted Z rests.
// Format reference: github.com/multimodal-art-projection/YuE/blob/main/skills/yue2-music/references/abc-editing.md
const voiceNames = ['Vocal', 'Ins'] as const;
type VoiceName = typeof voiceNames[number];
const majorKeys = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const minorKeys = ['Abm', 'Ebm', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm', 'Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'A#m'];
const natural: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const alterations: Record<string, number> = { '^^': 2, '^': 1, '=': 0, '_': -1, '__': -2 };
const chordPattern = /^[A-G](?:bb|##|b|#)?(?:m\(maj7\)|7sus4|m7b5|dim7|maj7|sus[24]|dim|aug|m[67]?|[67])?(?:\/[A-G](?:bb|##|b|#)?)?$/u;
export const MAX_YUE2_ABC_BYTES = 1024 * 1024;
const whole = 1024; // All native durations are exact on this grid.

interface Voice {
  measures: RawMeasure[];
  meter: Fraction;
  key: string;
  keyChanges: { measure: number; offset: number; key: string }[];
  tie?: { written: number; pitch: number };
}

function meterOf(value: string, line: number): Fraction {
  const match = /^(\d+)\/(\d+)$/u.exec(value);
  if (!match) return invalid(line, '无效的拍号');
  const n = Number(match[1]), d = Number(match[2]);
  if (!Number.isSafeInteger(n) || n < 1 || n / d > 32 || !powerOfTwo(d)) return invalid(line, '无效的拍号');
  return [n, d];
}

function powerOfTwo(n: number) { return n >= 1 && n <= whole && (n & (n - 1)) === 0; }

function signatureOf(key: string, line: number): KeySignature {
  const minor = key.endsWith('m');
  const index = (minor ? minorKeys : majorKeys).indexOf(key);
  if (index < 0) return invalid(line, '不支持的调号');
  return { accidentalCount: index - 7, mode: minor ? 'minor' : 'major' };
}

const noteValues = Array.from({ length: 11 }, (_, i) => 2 ** i).flatMap(denominator =>
  [0, 1].map(dots => ({
    ticks: (whole / denominator) * (dots ? 1.5 : 1),
    duration: (dots ? [3, 2 * denominator] : [1, denominator]) as Fraction,
    type: Math.min(256, denominator), dots, ...(denominator > 256 ? { tuplet: denominator / 256 } : {}),
  })),
).filter(v => Number.isInteger(v.ticks)).sort((a, b) => b.ticks - a.ticks);

function appendBeats(beats: RawBeat[], ticks: number, pitch: number | undefined, tie: boolean, chord?: string, keyLabel?: string) {
  // A long note spanning several written beats has a single audible attack.
  while (ticks > 0) {
    const value = noteValues.find(v => v.ticks <= ticks)!;
    beats.push({
      type: value.type, duration: [...value.duration], ...(value.dots ? { dots: value.dots } : {}),
      ...(value.tuplet ? { tuplet: value.tuplet } : {}),
      ...(pitch === undefined ? { rest: true, notes: [{ rest: true }] } : { notes: [{ string: 0, fret: pitch, ...(tie ? { tie: true } : {}) }] }),
      ...(chord ? { chord: { text: chord } } : {}), ...(keyLabel ? { text: { text: 'K:' + keyLabel } } : {}),
    });
    ticks -= value.ticks;
    tie = true;
    chord = keyLabel = undefined;
  }
}

function changeKey(voice: Voice, key: string, offset: number, line: number) {
  const signature = signatureOf(key, line);
  voice.key = key;
  voice.keyChanges.push({ measure: voice.measures.length, offset, key });
  return signature;
}

function appendBar(voice: Voice, name: VoiceName, body: string, unit: number, line: number) {
  if (voice.measures.length >= 3000) invalid(line, '曲谱超过小节数上限');
  const length = whole * voice.meter[0] / voice.meter[1];
  const beats: RawBeat[] = [];
  const initialKey = signatureOf(voice.key, line);
  const measure: RawMeasure = { signature: [...voice.meter], keySignature: initialKey, voices: [{ beats }] };
  const tokens = /\s+|"([^"]+)"|\[K:([^\]]+)\]|(\^\^?|__?|=)?([A-Ga-gz])([,']*)(\d*)(-?)/gyu;
  const accidentals = new Map<string, number>();
  let keyCount = initialKey.accidentalCount;
  let offset = 0, cursor = 0;
  let chord: string | undefined, keyLabel: string | undefined;
  while (cursor < body.length) {
    const token = tokens.exec(body);
    if (!token) invalid(line, '不支持的记谱符号');
    cursor = tokens.lastIndex;
    if (!token[0].trim()) continue;
    if (offset >= length) invalid(line, '小节时值与拍号不符');
    if (token[1]) {
      if (name !== 'Vocal' || chord || !chordPattern.test(token[1])) invalid(line, '无效的和弦标记');
      chord = token[1];
      continue;
    }
    if (token[2]) {
      const signature = changeKey(voice, token[2].trim(), offset, line);
      keyCount = signature.accidentalCount;
      if (!offset) measure.keySignature = signature;
      else keyLabel = voice.key;
      accidentals.clear();
      continue;
    }
    const [, , , accidental, note, octave, multiplier, outgoing] = token;
    const ticks = unit * (multiplier ? Number(multiplier) : 1);
    if (!Number.isSafeInteger(ticks) || ticks < 1 || ticks + offset > length) invalid(line, '小节时值与拍号不符');
    let pitch: number | undefined;
    const continued = !!voice.tie;
    if (note === 'z') {
      if (accidental || octave || outgoing || continued) invalid(line, '无效的休止或延音');
    } else {
      if (octave.includes(',') && octave.includes("'")) invalid(line, '无效的音高');
      const letter = note.toUpperCase();
      const written = 60 + natural[letter] + (note === letter ? 0 : 12) + (octave.startsWith(',') ? -12 : 12) * octave.length;
      if (accidental) accidentals.set(letter, alterations[accidental]);
      const alteredLetters = (keyCount < 0 ? 'BEADGCF' : 'FCGDAEB').slice(0, Math.abs(keyCount));
      pitch = written + (accidentals.get(letter) ?? (alteredLetters.includes(letter) ? Math.sign(keyCount) : 0));
      if (voice.tie) {
        if (!accidental && written === voice.tie.written) pitch = voice.tie.pitch;
        if (pitch !== voice.tie.pitch) invalid(line, '无效的休止或延音');
      }
      if (pitch < 0 || pitch > 127) invalid(line, '无效的音高');
      voice.tie = outgoing ? { written, pitch } : undefined;
    }
    appendBeats(beats, ticks, pitch, continued, chord, keyLabel);
    chord = keyLabel = undefined;
    offset += ticks;
  }
  if (offset !== length || chord || keyLabel) invalid(line, '小节时值与拍号不符');
  voice.measures.push(measure);
}

export function importYue2Abc(bytes: Uint8Array, fallbackTitle: string): SongDocument {
  if (bytes.byteLength > MAX_YUE2_ABC_BYTES) invalid(1, '曲谱文件过大');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return invalid(1, '文件需要使用 UTF-8 编码'); }
  const lines = text.split(/\r\n?|\n/u);
  let title = '', bpm = 0, unit = 0, tune = false;
  let meter: Fraction | undefined;
  let voices: Record<VoiceName, Voice> | undefined, name: VoiceName | undefined;
  let section: string | undefined;
  let pendingBarLine: number | undefined;
  const sections = new Map<number, string>();
  for (let i = 0; i < lines.length; i++) {
    const value = lines[i].trim(), line = i + 1;
    if (!value) continue;
    if (value.startsWith('% ')) {
      if (voices) { section = value.slice(2).trim(); pendingBarLine = line; }
      continue;
    }
    const field = /^([A-Za-z]):\s*(.*)$/u.exec(value);
    if (field) {
      const [, tag, data] = field;
      if (voices) pendingBarLine = line;
      if (tag === 'V') {
        const id = data.split(/\s+/u, 1)[0];
        if (id !== 'Vocal' && id !== 'Ins') invalid(line, '需要 Vocal 和 Ins 两个旋律声部');
        if (voices) name = id;
      } else if (!voices) {
        if (tag === 'X' && !tune) tune = /^\d+$/u.test(data);
        else if (tag === 'T') title = data;
        else if (tag === 'M') meter = meterOf(data, line);
        else if (tag === 'L' && /^1\/\d+$/u.test(data) && powerOfTwo(Number(data.slice(2)))) unit = whole / Number(data.slice(2));
        else if (tag === 'Q' && /^1\/4\s*=\s*[1-9]\d*$/u.test(data)) bpm = Number(data.split('=')[1]);
        else if (tag === 'K') {
          if (!tune || !meter || !unit || !Number.isSafeInteger(bpm) || bpm <= 0) invalid(line, '曲谱头缺少有效的拍号、时值或速度');
          signatureOf(data, line);
          const newVoice = (): Voice => ({ measures: [], meter: meter!, key: data, keyChanges: [] });
          voices = { Vocal: newVoice(), Ins: newVoice() };
        } else invalid(line, '不支持的曲谱字段');
      } else if (tag === 'M' && name) voices[name].meter = meterOf(data, line);
      else if (tag === 'K' && name) changeKey(voices[name], data, 0, line);
      else invalid(line, '不支持的曲谱字段');
      continue;
    }
    if (!voices || !name || !value.endsWith('|')) invalid(line, '需要带小节线的双声部 YuE2 曲谱');
    pendingBarLine = undefined;
    const voice: Voice = voices[name];
    if (section) { sections.set(voice.measures.length, section); section = undefined; }
    for (const bar of value.slice(0, -1).split('|')) {
      const body = bar.trim();
      const rest = /^Z([2-4]?)$/u.exec(body);
      if (rest) {
        if (voice.tie) invalid(line, '无效的休止或延音');
        const [n, d] = voice.meter;
        for (let j = 0; j < Number(rest[1] || 1); j++) {
          if (voice.measures.length >= 3000) invalid(line, '曲谱超过小节数上限');
          const beats: RawBeat[] = [];
          appendBeats(beats, whole * n / d, undefined, false);
          voice.measures.push({ signature: [n, d], keySignature: signatureOf(voice.key, line), voices: [{ beats }] });
        }
      } else appendBar(voice, name, body, unit, line);
    }
  }
  if (pendingBarLine) invalid(pendingBarLine, '需要带小节线的双声部 YuE2 曲谱');
  if (!voices || !voices.Vocal.measures.length || voices.Vocal.measures.length !== voices.Ins.measures.length) invalid(lines.length, '两个声部的小节或调号不一致');
  const { Vocal, Ins } = voices;
  if (Vocal.tie || Ins.tie) invalid(lines.length, '无效的休止或延音');
  if (JSON.stringify(Vocal.keyChanges) !== JSON.stringify(Ins.keyChanges) || Vocal.measures.some((m, i) => m.signature![0] !== Ins.measures[i].signature![0] || m.signature![1] !== Ins.measures[i].signature![1])) invalid(lines.length, '两个声部的小节或调号不一致');
  for (const [i, marker] of sections) Vocal.measures[i].marker = { text: marker };
  const parts: RawPart[] = voiceNames.map((voice, partId) => ({
    name: voice, partId, instrumentId: partId === 0 ? 53 : 0, strings: 1, tuning: [0], frets: 127,
    measures: voices[voice].measures, automations: { tempo: [{ measure: 0, position: 0, type: 4, bpm }] },
  }));
  return validateSong({ title: title || fallbackTitle, artist: '', source: 'file', parts });
}
