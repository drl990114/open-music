import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { passageDynamics, ScoreDocumentSession } from '@local-score/engine/document';
import { compilePerformance } from '@local-score/engine/independent/performance';
import type { SongDocument } from '@local-score/engine/model';
import { exportScore, renderScoreWav } from '@local-score/score-tools/exporter';
import { importGuitarPro } from '@local-score/importers/guitar-pro';
import { BasicMIDI } from 'spessasynth_core';
import { scoreFixture } from './score-fixture';

function adjust(session: ScoreDocumentSession, start: number, end: number, steps: number) {
  return session.applyTransaction([{
    selection: { ...session.selection, measure: start },
    command: { type: 'shiftDynamics', endMeasure: end, steps },
  }]);
}

const attacks = (song: SongDocument) => compilePerformance(song).events.filter(event => event.type === 'note');
const midiVelocities = (song: SongDocument) =>
  BasicMIDI.fromArrayBuffer(new Uint8Array(exportScore(song, { format: 'mid' }).bytes).buffer).getNoteTimes()
    .flat().sort((a, b) => a.start - b.start || a.midiNote - b.midiNote).map(note => note.velocity);

describe('relative passage dynamics', () => {
  it('keeps a fixed-velocity dead slap next to a true rest after GP export and import', async () => {
    const song = scoreFixture();
    const beats = song.parts[0].measures[0].voices[0].beats;
    beats[0].deadSlapped = true;
    beats[0].notes = [];
    beats[1].rest = true;
    beats[1].deadSlapped = true;
    const loaded = await importGuitarPro(exportScore(song, { format: 'gp' }).bytes);
    expect(loaded.parts[0].measures[0].voices[0].beats[0].deadSlapped).toBe(true);
    expect(attacks(loaded).map(note => note.tick)).toEqual([0, 0, 0, 0, 1920, 2880, 3840, 4800, 5760, 6720]);
  });

  it('stops propagating a fret edit at a hidden tie and leaves the source intact', () => {
    const song = scoreFixture();
    const beats = song.parts[0].measures[0].voices[0].beats;
    for (const beat of beats.slice(1)) beat.notes = [{ string: 0, fret: 0, tie: true }];
    beats[1].rest = true;
    const session = new ScoreDocumentSession(song, 1);
    session.applyTransaction([{ selection: session.selection, command: { type: 'fret', fret: 7 } }]);
    expect(session.song.parts[0].measures[0].voices[0].beats.map(beat => beat.notes[0].fret)).toEqual([7, 0, 0, 0]);
    expect(session.song.parts[0].measures[0].voices[0].beats[1]).toEqual(beats[1]);
  });

  it.each(['measure', 'voice', 'beat'])('keeps %s rests silent through playback, MIDI and note entry', level => {
    const song = scoreFixture();
    const part = song.parts[0];
    const bar = part.measures[0];
    const voice = bar.voices[0];
    voice.beats[0].notes.push({ string: 2, fret: 5 });
    if (level === 'measure') {
      bar.voices.push(structuredClone(voice));
      bar.rest = true;
    } else if (level === 'voice') voice.rest = true;
    else voice.beats.forEach(beat => { beat.rest = true; });
    const original = structuredClone(song);
    expect(passageDynamics(part, 0, 0)).toBeUndefined();
    expect(attacks(song).map(event => event.tick)).toEqual([3840, 4800, 5760, 6720]);
    expect(midiVelocities(song)).toHaveLength(4);
    const session = new ScoreDocumentSession(song, 1);
    expect(session.applyTransaction([{ selection: session.selection, command: { type: 'fret', fret: 0 } }])).toBe(true);
    expect(attacks(session.song).map(event => event.tick)).toEqual([0, 3840, 4800, 5760, 6720]);
    expect(midiVelocities(session.song)).toHaveLength(5);
    expect(passageDynamics(session.song.parts[0], 0, 0)?.count).toBe(1);
    expect(song).toEqual(original);
  });

  it('replaces one voice in a resting measure without bringing back hidden notes in other voices', () => {
    const song = scoreFixture();
    const bar = song.parts[0].measures[0];
    bar.rest = true;
    bar.voices.push(structuredClone(bar.voices[0]));
    const session = new ScoreDocumentSession(song, 1);
    session.applyTransaction([{ selection: session.selection, command: {
      type: 'replaceVoice', beats: structuredClone(song.parts[0].measures[1].voices[0].beats),
    } }]);
    expect(passageDynamics(session.song.parts[0], 0, 0)?.count).toBe(4);
    expect(attacks(session.song)).toHaveLength(8);
    expect(midiVelocities(session.song)).toHaveLength(8);
  });

  it.each([0, 1])('plays the whole dead slap once in voice %i and skips its fixed dynamic', index => {
    const song = scoreFixture();
    const part = song.parts[0];
    const bar = part.measures[0];
    const voice = bar.voices[0];
    if (index) bar.voices.push(structuredClone(voice));
    const beats = bar.voices[index].beats;
    beats[0].deadSlapped = true;
    beats[0].notes = [];
    if (index) {
      for (const beat of beats.slice(1)) beat.notes = [];
      voice.beats[0].rest = true;
    } else beats[2].notes[0].string = 1;
    const played = attacks(song);
    expect(played.filter(note => note.tick === 0)).toHaveLength(part.strings);
    expect(midiVelocities(song)).toHaveLength(played.length);
    beats[0].notes = [{ string: 0, fret: 4 }, { string: 1, fret: 2 }];
    beats[0].downStroke = 24;
    expect(passageDynamics(part, 0, 0)?.count).toBe(3);
    const session = new ScoreDocumentSession(song, 1);
    expect(adjust(session, 0, 0, -1)).toBe(true);
    expect(session.song.parts[0].measures[0].voices[index].beats[0]).toEqual(beats[0]);
    expect(attacks(session.song).filter(note => note.tick === 0)).toHaveLength(part.strings);
  });

  it('previews the actual range and number of changed attacks without touching the document', () => {
    const song = scoreFixture();
    const part = song.parts[0]!;
    const beats = part.measures[1]!.voices[0]!.beats;
    beats[0]!.velocity = 'ppp';
    beats[1]!.notes[0]!.velocity = 127;
    beats[2]!.notes.push({ string: 1, fret: 3, velocity: 'mp' });
    const saved = structuredClone(song);
    const preview = passageDynamics(part, 1, 1)!;
    expect(preview).toMatchObject({ count: 5, range: 'ppp–fff' });
    expect(preview.target(-2)).toEqual({ range: 'ppp–f', changed: 4 });
    expect(preview.target(1)).toEqual({ range: 'pp–fff', changed: 4 });
    const before = attacks(song);
    for (const step of [-2, -1, 1, 2]) {
      const session = new ScoreDocumentSession(song, 1);
      expect(adjust(session, 1, 1, step)).toBe(true);
      expect(passageDynamics(session.song.parts[0]!, 1, 1)?.range).toBe(preview.target(step).range);
      const edited = attacks(session.song);
      expect(edited.filter((note, i) => note.velocity !== before[i]!.velocity)).toHaveLength(preview.target(step).changed);
    }
    expect(song).toEqual(saved);
  });

  it('skips rest measures, silent voices, tied notes and empty ranges in dynamics previews', () => {
    const part = scoreFixture().parts[0]!;
    part.measures[0]!.rest = true;
    const voice = part.measures[1]!.voices[0]!;
    part.measures[1]!.voices.push({ ...structuredClone(voice), rest: true });
    voice.beats[0]!.rest = true;
    voice.beats[1]!.notes[0]!.rest = true;
    voice.beats[2]!.notes[0]!.tie = true;
    voice.beats[3]!.velocity = 'fff';
    const preview = passageDynamics(part, 0, 1)!;
    expect(preview).toMatchObject({ count: 1, range: 'fff' });
    expect(preview.target(2)).toEqual({ range: 'fff', changed: 0 });
    expect(preview.target(-1)).toEqual({ range: 'ff', changed: 1 });
    expect(passageDynamics(part, 0, 0)).toBeUndefined();
    expect(passageDynamics(part, 1, 0)).toBeUndefined();
    expect(passageDynamics(part, 0, 2)).toBeUndefined();
  });

  it('renders quieter PCM only from the first downbeat of the selected measure with the bundled bass', async () => {
    const soundfont = new Uint8Array(await readFile(new URL('../public/soundfont/freepats/Finger_Bass_YR.sf2', import.meta.url)));
    const sampleRate = 22050;
    const render = (song: SongDocument) => renderScoreWav(song, {
      soundfont, sampleRate, tailSeconds: 0, gain: 0.1,
      trackSoundfonts: { 3: { bytes: soundfont, gain: 0.1, bank: 0, program: 0 } },
    });
    const song = scoreFixture();
    const session = new ScoreDocumentSession(song, 1);
    expect(adjust(session, 1, 1, -1)).toBe(true);
    const original = (await render(song)).bytes;
    const quieter = (await render(session.song)).bytes;
    const boundary = 44 + 2 * sampleRate * 4;
    expect(original.length).toBe(quieter.length);
    expect(Buffer.compare(original.subarray(44, boundary), quieter.subarray(44, boundary))).toBe(0);
    function rmsAfter(bytes: Uint8Array) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let energy = 0;
      for (let i = boundary; i < view.byteLength; i += 2) energy += (view.getInt16(i, true) / 32768) ** 2;
      return Math.sqrt(energy * 2 / (view.byteLength - boundary));
    }
    expect(rmsAfter(quieter)).toBeGreaterThan(0.0001);
    expect(rmsAfter(quieter)).toBeLessThan(rmsAfter(original));
  });

  it.each([0, 1024])('moves velocity without changing pitches or onset order for instrument %i', instrumentId => {
    const song = scoreFixture();
    const part = song.parts[0];
    Object.assign(part, { instrumentId, tuning: [0], strings: 1, frets: 127 });
    for (const measure of part.measures) for (const beat of measure.voices[0].beats) {
      beat.notes = (instrumentId === 1024 ? [36, 42] : [48, 60]).map((fret, index) =>
        ({ fret, string: 0, velocity: index ? 'mf' : 'mp' }));
    }
    const session = new ScoreDocumentSession(song, 1);
    const before = attacks(song);
    expect(before).toHaveLength(16);
    expect(passageDynamics(part, 0, 0)?.target(2)).toEqual({ range: 'f–ff', changed: 8 });
    expect(adjust(session, 0, 0, 2)).toBe(true);
    expect(attacks(session.song)).toEqual(before.map(event => event.tick < 3840
      ? { ...event, velocity: event.velocity + 32 } : event));
  });

  it('handles a phrase with more than 256 attacks in one nonstructural transaction', () => {
    const song = scoreFixture();
    const part = song.parts[0];
    part.measures = Array.from({ length: 100 }, () => structuredClone(part.measures[0]));
    const session = new ScoreDocumentSession(song, 1);
    expect(adjust(session, 10, 89, 1)).toBe(true);
    expect(session.revision).toBe(1);
    expect(session.lastChange?.changedMeasureIds).toHaveLength(80);
    expect(session.song.parts[0].measures.flatMap(bar => bar.voices[0].beats).filter(beat => beat.velocity === 'ff')).toHaveLength(320);
  });

  it('keeps the same defaults and single-note markings in playback, MIDI and a reopened GP score', async () => {
    const song = scoreFixture();
    const beats = song.parts[0].measures[1].voices[0].beats;
    beats[1].notes[0].velocity = 95;
    beats[2].notes[0].velocity = 'ff';
    beats[3].velocity = 'mp';
    const session = new ScoreDocumentSession(song, 1);
    expect(adjust(session, 1, 1, -1)).toBe(true);
    for (const doc of [song, session.song]) {
      const expected = attacks(doc).map(note => note.velocity);
      const midi = midiVelocities(doc);
      const exported = exportScore(doc, { format: 'gp' });
      const loaded = await importGuitarPro(exported.bytes);
      const gp = attacks(loaded).map(note => note.velocity);
      expect({ midi, gp }).toEqual({ midi: expected, gp: expected });
      expect(exported.warnings).toEqual([]);
    }
  });

  it('preserves independent chord dynamics in MIDI and reports the beat-level limit of GP export once', () => {
    const song = scoreFixture();
    for (const beat of song.parts[0].measures[1].voices[0].beats) {
      beat.notes = [{ string: 1, fret: 0, velocity: 'p' }, { string: 0, fret: 0, velocity: 'ff' }];
    }
    const session = new ScoreDocumentSession(song, 1);
    expect(adjust(session, 1, 1, -1)).toBe(true);
    expect(midiVelocities(session.song).slice(4)).toEqual([31, 95, 31, 95, 31, 95, 31, 95]);
    const exported = exportScore(session.song, { format: 'gp' });
    expect(exported.warnings.filter(message => message.includes('力度'))).toHaveLength(1);
    expect(exportScore(session.song, { format: 'json' }).warnings).toEqual([]);
  });

  it('shifts inherited, marked and numeric attacks in one selected bar without moving notes or flattening accents', () => {
    const song = scoreFixture();
    const bass = song.parts[0];
    const beats = bass.measures[1].voices[0].beats;
    beats[1].velocity = 'mp';
    beats[2].notes[0].velocity = 88;
    beats[3].notes[0].velocity = 'ff';
    song.parts.push({ ...structuredClone(bass), partId: 19, name: 'Second' });
    const session = new ScoreDocumentSession(song, 1);
    const original = session.song;
    const identity = session.identitySnapshot;
    const before = attacks(original);
    expect(adjust(session, 1, 1, -1)).toBe(true);
    expect(session.revision).toBe(1);
    expect(session.identitySnapshot).toBe(identity);
    expect(session.song.parts[1]).toBe(original.parts[1]);
    expect(session.song.parts[0].measures[0]).toBe(original.parts[0].measures[0]);
    expect(session.lastChange).toMatchObject({
      changedPartIds: [3], changedMeasureIds: [identity.entities[3].measures[1].id], fromMeasure: 1,
      layout: 'measures', structureChanged: false, playback: true,
    });
    const edited = session.song.parts[0].measures[1].voices[0].beats;
    expect(edited[0].velocity).toBe('mf');
    expect(edited[1].velocity).toBe('p');
    expect(edited[2].notes[0].velocity).toBe(72);
    expect(edited[3].notes[0].velocity).toBe('f');
    expect(attacks(session.song)).toEqual(before.map(event => event.partId === 3 && event.tick >= 3840
      ? { ...event, velocity: event.velocity - 16 } : event));
    expect(original).toEqual(song);
  });

  it('adjusts all voices and chord tones but leaves rests, tie destinations and clipped values alone', () => {
    const song = scoreFixture();
    const part = song.parts[0];
    const bar = part.measures[0];
    const beats = bar.voices[0].beats;
    beats[0].notes = [{ string: 0, fret: 4, velocity: 1 }, { string: 1, fret: 4, velocity: 127 }];
    beats[1].notes = [{ string: 0, fret: 4, tie: true, velocity: 45 }];
    beats[2].rest = true;
    beats[3].notes = [{ rest: true }];
    bar.voices.push(structuredClone(part.measures[1].voices[0]));
    const session = new ScoreDocumentSession(song, 1);
    expect(adjust(session, 0, 1, 1)).toBe(true);
    const edited = session.song.parts[0].measures[0];
    expect(edited.voices[0].beats[0].notes[0].velocity).toBe(31);
    expect(edited.voices[0].beats[0].notes[1].velocity).toBe(127);
    expect(edited.voices[0].beats.slice(1)).toEqual(beats.slice(1));
    expect(edited.voices[1].beats.every(beat => beat.velocity === 'ff')).toBe(true);
    expect(session.song.parts[0].measures[1].voices[0].beats.every(beat => beat.velocity === 'ff')).toBe(true);
  });

  it('does not create empty revisions or manufacture beats, including at the dynamic limits', () => {
    const song = scoreFixture();
    song.parts[0].measures[0].voices = [];
    const beats = song.parts[0].measures[1].voices[0].beats;
    for (const beat of beats) beat.velocity = 'ppp';
    const session = new ScoreDocumentSession(song, 1);
    expect(adjust(session, 0, 1, -1)).toBe(false);
    expect(session.song).toEqual(song);
    expect(session.revision).toBe(0);
    expect(adjust(session, 0, 1, 2)).toBe(true);
    expect(session.lastChange?.changedMeasureIds).toEqual([session.identitySnapshot.entities[3].measures[1].id]);
    expect(session.lastChange?.fromMeasure).toBe(1);
    expect(session.song.parts[0].measures[0].voices).toEqual([]);
  });

  it.each([[1, 0, 1], [0, 2, -1], [0, 1.5, -1], [0, 1, 0], [0, 1, 0.5], [0, 1, 8]])(
    'rejects invalid selection or shift (%i, %i, %i) atomically', (start, end, steps) => {
      const session = new ScoreDocumentSession(scoreFixture(), 1);
      const original = session.song;
      expect(() => adjust(session, start, end, steps)).toThrow();
      expect(session.song).toBe(original);
      expect(session.revision).toBe(0);
    },
  );
});
