import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { BasicMIDI } from 'spessasynth_core';
import { createWelcomeScore, WELCOME_SCORE_ID, WELCOME_SCORE_TITLE, WELCOME_SCORE_ARRANGEMENT } from '../apps/desktop/src/backend/welcome-score';
import { isPitchedPart } from '@local-score/engine';
import { compilePerformance, tickToMilliseconds, type PerformancePlan } from '@local-score/engine/independent/performance';
import { AUDIO_EXPORT_DEFAULTS, exportScore } from '@local-score/score-tools/exporter';
import { importGuitarPro } from '@local-score/importers/guitar-pro';
import { createScoreSnapshot, createEditProposal, applyEditProposal } from '@local-score/score-tools/edits';
import type { RawNote, RawPart, SongDocument } from '@local-score/engine/model';
import websiteDemo from '../apps/website/src/lib/demo-audio.json';
import { exampleTitles } from '../apps/website/src/lib/works';

const soundingNotes = (song: SongDocument, partId: number, first: number, end: number) => song.parts[partId].measures.slice(first, end).flatMap(measure => measure.voices.flatMap(voice => voice.beats.flatMap(beat => beat.notes.filter(note => !beat.rest && !note.rest))));
const pitchOf = (part: RawPart, note: RawNote) => note.fret! + (part.instrumentId === 1024 ? 0 : part.tuning?.[note.string ?? 0] ?? 0);
const meanVelocity = (notes: { velocity: number }[]) =>
  notes.reduce((sum, note) => sum + note.velocity, 0) / notes.length;
function phrase(song: SongDocument, partId: number, measure: number) {
  const part = song.parts[partId];
  return part.measures[measure].voices[0].beats.map(beat => ({
    duration: beat.duration, pitches: beat.rest ? [] : beat.notes.filter(note => !note.rest).map(note => pitchOf(part, note)),
  }));
}
function playedBar(plan: PerformancePlan, partId: number, measure: number, key?: number) {
  const start = 3840 * measure;
  return plan.events.flatMap(event =>
    event.type === 'note' && event.partId === partId && (key === undefined || event.key === key) &&
    event.tick >= start && event.tick < start + 3840
      ? [{ eighth: (event.tick - start) / 480, length: (event.endTick - event.tick) / 480, pitch: event.key, velocity: event.velocity }]
      : []);
}
const onsets = (notes: ReturnType<typeof playedBar>) => [...new Set(notes.map(note => note.eighth))];
function performanceNotes(song: SongDocument) {
  const plan = compilePerformance(song);
  return plan.events.flatMap(event => event.type === 'note' ? [{
    partId: event.partId, pitch: event.key, velocity: event.velocity,
    start: tickToMilliseconds(plan.tempos, event.tick) / 1000,
    length: (tickToMilliseconds(plan.tempos, event.endTick) - tickToMilliseconds(plan.tempos, event.tick)) / 1000,
  }] : []).sort((a, b) => a.start - b.start || a.pitch - b.pitch || a.length - b.length || a.partId - b.partId);
}

describe('original Daybreak welcome score', () => {
  it('creates a complete playable five-part band with an editable bass focus and no shared mutable data', () => {
    const song = createWelcomeScore();
    expect(WELCOME_SCORE_ID).toBe('open-horizon-v1');
    expect(song.title).toBe(WELCOME_SCORE_TITLE);
    expect(song.parts.map(part => part.instrumentId)).toEqual([34, 30, 30, 1024, 27]);
    expect(song.parts[song.defaultTrack].instrumentId).toBe(34);
    expect(new Set(song.parts.map(part => part.midiChannel)).size).toBe(5);
    expect(song.parts.find(part => part.instrumentId === 1024)?.midiChannel).toBe(9);
    for (const part of song.parts) {
      expect(part.measures).toHaveLength(60);
      expect(part.measures[0].keySignature).toMatchObject({ accidentalCount: 3, mode: 'minor' });
      expect(part.midiVolume).toBeGreaterThanOrEqual(35);
      expect(part.midiVolume).toBeLessThanOrEqual(127);
      for (const [index, measure] of part.measures.entries()) for (const voice of measure.voices) {
        expect(voice.beats.reduce((total, beat) => total + beat.duration[0] / beat.duration[1], 0), `${part.name} bar ${index + 1}`).toBe(1);
        for (const beat of voice.beats) {
          const notes = beat.notes.filter(note => !beat.rest && !note.rest);
          for (const note of notes) {
            expect(Number.isInteger(note.fret)).toBe(true);
            expect(note.fret).toBeGreaterThanOrEqual(0);
            expect(note.fret).toBeLessThanOrEqual(isPitchedPart(part) || part.instrumentId === 1024 ? 127 : 24);
            if (part.instrumentId !== 1024) {
              expect(note.string).toBeGreaterThanOrEqual(0);
              expect(note.string).toBeLessThan(part.strings);
              const pitchClass = pitchOf(part, note) % 12;
              const harmony = song.parts[2].measures[index].voices[0].beats[0].text?.text;
              if (pitchClass === 3) expect(harmony).toBe('B7/D#');
              else if (pitchClass === 5) expect(['C#7', 'Dm6']).toContain(harmony);
              else if (pitchClass === 10) expect(harmony).toBe('F#');
              else expect([1, 2, 4, 6, 8, 9, 11]).toContain(pitchClass);
            }
          }
          if (notes.length > 1 && !isPitchedPart(part) && part.instrumentId !== 1024) {
            const frets = notes.map(note => note.fret!).filter(fret => fret > 0);
            expect(Math.max(...frets) - Math.min(...frets)).toBeLessThanOrEqual(4);
            expect(new Set(notes.map(note => note.string)).size).toBe(notes.length);
          }
        }
      }
      expect(soundingNotes(song, part.partId, 0, part.measures.length).length).toBeGreaterThan(20);
      expect(part.measures.some(measure => measure.voices.some(voice => voice.beats.some(beat => beat.rest)))).toBe(true);
    }
    const second = createWelcomeScore();
    expect(second).toEqual(song);
    song.parts[0].measures[0].voices[0].beats[0].notes[0].fret = 20;
    song.parts[1].measures[42].voices[0].beats[0].notes[0].bend!.points[1].tone = 100;
    expect(createWelcomeScore()).toEqual(second);
  });

  it('opens on bass and drums, then brings in both distorted guitars before the full band', () => {
    const song = createWelcomeScore();
    const playingParts = (bar: number) => song.parts
      .filter(part => soundingNotes(song, part.partId, bar, bar + 1).length)
      .map(part => part.partId);
    for (const bar of [0, 1, 32, 33]) expect(playingParts(bar)).toEqual([0, 3]);
    expect(playingParts(2)).toEqual([0, 1, 2, 3]);
    expect(playingParts(4)).toHaveLength(5);
    expect(soundingNotes(song, 2, 8, 12)).toHaveLength(0);
    expect(soundingNotes(song, 1, 32, 35)).toHaveLength(0);
    expect(song.parts[0].midiVolume).toBeGreaterThan(Math.max(...song.parts.slice(1).map(part => part.midiVolume!)));
    const plan = compilePerformance(song);
    for (let bar = 0; bar < 4; bar++) {
      const bass = playedBar(plan, 0, bar);
      expect(bass[0]).toMatchObject({ eighth: 0, pitch: 30, length: 2 });
      expect(bass.length).toBeLessThanOrEqual(6);
      expect(bass.every(note => note.length >= 1 && Number.isInteger(note.eighth))).toBe(true);
      expect(playedBar(plan, 3, bar).every(note => Number.isInteger(note.eighth))).toBe(true);
      expect(onsets(playedBar(plan, 3, bar, 36))).toEqual([0, 3, 5]);
    }
    for (const bar of [0, 1]) {
      const hat = playedBar(plan, 3, bar, 42);
      expect(onsets(hat)).toEqual(expect.arrayContaining([0, 2, 4, 6]));
      expect(hat[0].velocity).toBeLessThan(playedBar(plan, 3, bar, 36)[0].velocity);
    }
  });

  it('holds the syncopation across beat three, then develops the same rhythm into a bass climb', () => {
    const song = createWelcomeScore();
    const plan = compilePerformance(song);
    const line = playedBar(plan, 0, 0);
    expect(line.map(note => [note.pitch, note.eighth, note.length])).toEqual([
      [30, 0, 2], [30, 2, 1], [28, 3, 2], [30, 5, 1], [33, 6, 1], [35, 7, 1],
    ]);
    expect(line[0].velocity).toBeGreaterThan(line[1].velocity);
    expect(playedBar(plan, 0, 1).at(-1)).toMatchObject({ pitch: 33, eighth: 6, length: 2 });
    for (const bar of [2, 32, 56]) expect(playedBar(plan, 0, bar)).toEqual(line);
    expect(phrase(song, 0, 33)).not.toEqual(phrase(song, 0, 1));
    const climb = playedBar(plan, 0, 34);
    expect(onsets(climb)).toEqual(onsets(line));
    expect(climb.map(note => note.pitch)).toEqual([38, 42, 45, 49, 47, 45]);
    const peak = climb.find(note => note.pitch === 49)!;
    expect(onsets(playedBar(plan, 3, 34, 36))).toContain(peak.eighth);
    const pitches = soundingNotes(song, 0, 32, 36).map(note => pitchOf(song.parts[0], note));
    expect(new Set(pitches).size).toBeGreaterThan(8);
  });

  it('recalls the opening guitar call an octave lower, then opens the chorus over a descending bass', () => {
    const song = createWelcomeScore();
    const theme = phrase(song, 1, 2);
    const verse = phrase(song, 1, 8);
    expect(theme.map(beat => beat.duration)).toEqual(verse.map(beat => beat.duration));
    expect(theme.flatMap(beat => beat.pitches.map(pitch => pitch - 12))).toEqual(verse.flatMap(beat => beat.pitches));
    for (const bar of [4, 22, 46, 56]) expect(phrase(song, 1, bar)).toEqual(theme);
    const plan = compilePerformance(song);
    for (const bar of [20, 44]) {
      expect([0, 1, 2, 3].map(i => phrase(song, 0, bar + i)[0].pitches[0])).toEqual([33, 32, 30, 28]);
      expect(playedBar(plan, 1, bar).at(-1)).toMatchObject({ pitch: 76, eighth: 6, length: 4 });
      expect(onsets(playedBar(plan, 1, bar + 1))).not.toContain(0);
    }
    expect(phrase(song, 1, 44)).toEqual(phrase(song, 1, 20));
    expect(Math.max(...playedBar(plan, 1, 47).map(note => note.pitch))).toBe(83);
    expect(phrase(song, 1, 47)).not.toEqual(phrase(song, 1, 23));
    expect(new Set(song.parts[1].measures.map(measure => JSON.stringify(measure.voices))).size).toBeGreaterThan(30);
  });

  it('eases into the bridge and increases momentum on the return to the chorus', () => {
    const notes = compilePerformance(createWelcomeScore()).events.filter(event => event.type === 'note');
    for (const id of [0, 1, 2, 3]) {
      const section = (first: number, end: number) => notes.filter(note =>
        note.partId === id && note.tick >= first * 3840 && note.tick < end * 3840);
      const bridge = section(28, 32), chorus = section(20, 28), finale = section(44, 52);
      expect(meanVelocity(bridge)).toBeLessThan(meanVelocity(chorus) - 8);
      // Keep time on the kit as the guitars thin out. The bass and lead
      // play more notes in the reprise while the rhythm guitar and kit hit harder.
      if (id !== 3) expect(bridge.length / 4).toBeLessThan(chorus.length / 8 * 0.8);
      if (id < 2) expect(finale.length).toBeGreaterThan(chorus.length);
      else expect(meanVelocity(finale)).toBeGreaterThan(meanVelocity(chorus) + 4);
    }
  });

  it('reproduces the lead guitar pitch changes after importing the website score', async () => {
    const song = createWelcomeScore();
    const imported = await importGuitarPro(await readFile(new URL('../apps/website/public/scores/daybreak-drive.gp', import.meta.url)));
    const notes = song.parts[1].measures.flatMap(measure => measure.voices[0].beats.map(beat => beat.notes[0]));
    notes.forEach((note, index) => {
      if (note.hp || note.slide) expect(notes[index + 1].string).toBe(note.string);
    });
    expect(notes.some(note => note.hp)).toBe(true);
    expect(notes.some(note => note.slide)).toBe(true);
    const pitchChanges = (score: SongDocument) => compilePerformance(score).events.flatMap(event =>
      event.type === 'bend' && event.partId === 1 && event.value !== 8192
        ? [{ tick: event.tick, key: event.key, value: event.value }] : []);
    const changes = pitchChanges(song);
    // The slide into the solo, the whole-step bend and the held final note.
    const bars = new Set(changes.map(change => Math.floor(change.tick / 3840) + 1));
    for (const bar of [36, 43, 60]) expect(bars.has(bar)).toBe(true);
    expect(imported.parts[1].measures[42].voices[0].beats[0].notes[0].bend?.tone).toBe(200);
    expect(pitchChanges(imported)).toEqual(changes);
  });

  it('carries a sustained E into the bridge while the clean guitar descends over a quieter backbeat', () => {
    const song = createWelcomeScore();
    const plan = compilePerformance(song);
    expect(playedBar(plan, 1, 27).at(-1)).toMatchObject({ pitch: 76, eighth: 4, length: 6 });
    expect(onsets(playedBar(plan, 1, 28))).toEqual([6, 7]);
    expect(playedBar(plan, 2, 27).at(-1)).toMatchObject({ eighth: 4, length: 4 });
    expect(onsets(playedBar(plan, 4, 27))).toEqual([4, 5, 6, 7]);
    expect([28, 29, 30].map(bar => Math.max(...phrase(song, 4, bar)[0].pitches))).toEqual([66, 65, 64]);
    for (const bar of [28, 29, 30]) {
      expect(onsets(playedBar(plan, 3, bar, 36))).toEqual([0, 4]);
      expect(onsets(playedBar(plan, 3, bar, 37))).toEqual([2, 6]);
    }
    // The bass rests for an eighth in two verse phrases, never during the transition.
    const notes = plan.events.filter(event => event.type === 'note').filter(note => note.partId === 0);
    const gaps = notes.slice(1).flatMap((note, index) => {
      const previousEnd = notes[index].endTick;
      return previousEnd < note.tick ? [[Math.floor(previousEnd / 3840), previousEnd % 3840, note.tick - previousEnd]] : [];
    });
    expect(gaps).toEqual([11, 15].map(bar => [bar, 6 * 480, 480]));
    expect(notes.at(-1)?.endTick).toBe(plan.endTick);
  });

  it('coordinates bass accents and kick while keeping the guitars out of the low register and away from constant unison', () => {
    const song = createWelcomeScore();
    const plan = compilePerformance(song);
    const notes = plan.events.filter(event => event.type === 'note');
    const bassNotes = notes.filter(note => note.partId === 0);
    const tiedDownbeats = [10, 22, 46];
    for (const [bar] of song.parts[0].measures.entries()) {
      const bass = onsets(playedBar(plan, 0, bar));
      const downbeat = bar * 3840;
      const held = bassNotes.find(note => note.tick <= downbeat && note.endTick > downbeat);
      expect(held, `sounding bass on bar ${bar + 1} downbeat`).toBeDefined();
      const kicks = onsets(playedBar(plan, 3, bar, 36));
      expect(bass, `kick and bass in bar ${bar + 1}`).toEqual(expect.arrayContaining(kicks));
      if (tiedDownbeats.includes(bar)) {
        expect(song.parts[0].measures[bar].voices[0].beats[0].notes[0].tie).toBe(true);
        expect(held?.tick, `bass attack on the preceding four-and in bar ${bar}`).toBe(downbeat - 480);
        expect(bass).not.toContain(0);
        expect(kicks).not.toContain(0);
      }
    }
    for (let bar = 0; bar < song.parts[0].measures.length - 1; bar++) {
      const kit = playedBar(plan, 3, bar);
      const backbeat = kit.filter(note => note.pitch === 37 || note.pitch === 38);
      expect(onsets(backbeat), `backbeat in bar ${bar + 1}`).toEqual(expect.arrayContaining([2, 6]));
      const kicks = onsets(kit.filter(note => note.pitch === 36));
      expect(kicks).not.toContain(2);
      expect(kicks).not.toContain(6);
      const bass = playedBar(plan, 0, bar);
      const accents = bass.filter(note => kicks.includes(note.eighth));
      const pickups = bass.filter(note => !kicks.includes(note.eighth));
      expect(accents.length).toBeGreaterThan(0);
      expect(pickups.length).toBeGreaterThan(0);
      expect(Math.min(...accents.map(note => note.velocity))).toBeGreaterThan(Math.max(...pickups.map(note => note.velocity)));
    }
    const bassOnsets = onsets(playedBar(plan, 0, 8)), cleanOnsets = onsets(playedBar(plan, 4, 8));
    expect(cleanOnsets.filter(onset => !bassOnsets.includes(onset))).toEqual([1, 5]);
    const snareInBar = playedBar(plan, 3, 35, 38);
    const snareVelocity = (eighth: number) => snareInBar.find(note => note.eighth === eighth)!.velocity;
    expect(snareVelocity(6.5)).toBeLessThan(snareVelocity(6));
    expect(notes.every(note => note.velocity > 0 && note.velocity <= 127)).toBe(true);
    expect(notes.every(note => note.endTick <= plan.endTick && note.endTick > note.tick)).toBe(true);
    const ranges = [[28, 49], [57, 83], [40, 62], [36, 51], [50, 68]];
    for (const note of notes) {
      expect(note.key).toBeGreaterThanOrEqual(ranges[note.partId][0]);
      expect(note.key).toBeLessThanOrEqual(ranges[note.partId][1]);
    }
  });

  it('returns to the opening riff and resolves F-sharp minor to a sustained major chord', () => {
    const song = createWelcomeScore();
    const markers = song.parts[0].measures.flatMap((measure, index) => measure.marker ? [{ measure: index, name: measure.marker.text }] : []);
    expect(markers).toEqual(WELCOME_SCORE_ARRANGEMENT.sections);
    expect(markers.map(marker => marker.measure)).toEqual([0, 4, 8, 16, 20, 28, 32, 36, 44, 52, 56]);
    for (const part of song.parts) expect(part.measures[59].doubleBarline).toBe(true);
    expect(phrase(song, 0, 58).at(-1)?.pitches).toEqual([28]);
    expect(song.parts[1].measures[58].voices[0].beats.at(-1)?.rest).toBe(true);
    for (const id of [0, 1, 2, 4]) {
      const final = soundingNotes(song, id, 59, 60).map(note => pitchOf(song.parts[id], note));
      expect(final.length).toBeGreaterThan(0);
      expect(final.every(pitch => [6, 10, 1].includes(pitch % 12))).toBe(true);
    }
    expect(phrase(song, 0, 59)[0].pitches).toEqual([30]);
    expect(phrase(song, 1, 59)[0].pitches).toEqual([66]);
    expect(phrase(song, 4, 59)[0].pitches).toContain(58);
    const plan = compilePerformance(song);
    expect(plan.duration / 1000).toBeCloseTo(100, 5);
    expect(plan.duration / 1000).toBeCloseTo(WELCOME_SCORE_ARRANGEMENT.durationSeconds, 5);
    expect(plan.tempos.map(tempo => tempo.bpm)).toEqual([144]);
    for (const part of song.parts)
      expect(plan.events.some(note => note.type === 'note' && note.partId === part.partId && note.endTick === plan.endTick)).toBe(true);
  });

  it('supports targeted AI edits within a clean guitar chord without changing sibling notes', () => {
    const snapshot = createScoreSnapshot(createWelcomeScore());
    const targetId = snapshot.identity.entities[4].measures[28].voices[0].beats[0].notes[2];
    const edited = applyEditProposal(snapshot, createEditProposal({ snapshot, operations: { operations: [{ type: 'setVelocity', noteId: targetId, velocity: 101 }] } }));
    const originalNotes = snapshot.song.parts[4].measures[28].voices[0].beats[0].notes;
    const editedNotes = edited.snapshot.song.parts[4].measures[28].voices[0].beats[0].notes;
    expect(editedNotes[2].velocity).toBe(101);
    expect(editedNotes.slice(0, 2)).toEqual(originalNotes.slice(0, 2));
  });

  it('round-trips the full arrangement and performed notes through GP and actual MIDI parsing', async () => {
    const song = createWelcomeScore(), expected = performanceNotes(song);
    const imported = await importGuitarPro(exportScore(song, { format: 'gp' }).bytes);
    expect(imported.parts).toHaveLength(5);
    for (const part of imported.parts) expect(part.measures).toHaveLength(60);
    expect(imported.parts.map(part => part.instrumentId)).toEqual(song.parts.map(part => part.instrumentId));
    expect(performanceNotes(imported)).toEqual(expected);
    imported.parts.forEach((part, index) => expect(Math.abs(part.midiVolume! - song.parts[index].midiVolume!)).toBeLessThanOrEqual(8));
    const bytes = exportScore(song, { format: 'midi' }).bytes;
    const midi = BasicMIDI.fromArrayBuffer(new Uint8Array(bytes).buffer);
    // Match the MIDI channel to its part so unisons preserve each player’s dynamics.
    const midiNotes = midi.getNoteTimes().flatMap((notes, channel) => {
      const partId = song.parts.findIndex(part => part.midiChannel === channel);
      return notes.map(note => ({
        partId, pitch: note.midiNote, velocity: note.velocity, start: note.start, length: note.length,
      }));
    }).sort((a, b) => a.start - b.start || a.pitch - b.pitch || a.length - b.length || a.partId - b.partId);
    expect(midiNotes).toHaveLength(expected.length);
    for (const [index, note] of midiNotes.entries()) {
      expect(note.partId).toBe(expected[index].partId);
      expect(note.pitch).toBe(expected[index].pitch);
      expect(note.velocity).toBe(expected[index].velocity);
      expect(Math.abs(note.start - expected[index].start)).toBeLessThan(0.0002);
      expect(Math.abs(note.length - expected[index].length)).toBeLessThan(0.0002);
    }
  });

  it('ships the same arrangement and matching metadata in the website demo', async () => {
    const song = createWelcomeScore();
    const plan = compilePerformance(song);
    const [bytes, recording] = await Promise.all([
      readFile(new URL('../apps/website/public/scores/daybreak-drive.gp', import.meta.url)),
      readFile(new URL('../apps/website/public/audio/daybreak-drive.mp3', import.meta.url)),
    ]);
    const score = await importGuitarPro(bytes);
    expect(score.title).toBe(exampleTitles.demo['zh-CN']);
    expect(score.title).toBe(song.title);
    expect(recording.includes(createHash('sha256').update(bytes).digest('hex'))).toBe(true);
    expect(websiteDemo.audioSha256Prefix).toBe(createHash('sha256').update(recording).digest('hex').slice(0, 16));
    expect(websiteDemo.tempo).toBe(plan.tempos[0].bpm);
    expect(websiteDemo.arrangementModel).toBe(WELCOME_SCORE_ARRANGEMENT.arrangementModel);
    expect(websiteDemo.tracks).toBe(song.parts.length);
    expect(score.parts.map(part => part.instrumentId)).toEqual(song.parts.map(part => part.instrumentId));
    expect(score.parts.map(part => part.measures.length)).toEqual(song.parts.map(part => part.measures.length));
    expect(websiteDemo.measures).toBe(song.parts[0].measures.length);
    expect(performanceNotes(score)).toEqual(performanceNotes(song));

    const scoreDuration = plan.duration / 1000;
    expect(websiteDemo.duration).toBeGreaterThan(scoreDuration);
    expect(websiteDemo.duration).toBeLessThan(scoreDuration + AUDIO_EXPORT_DEFAULTS.tailSeconds);
    expect(websiteDemo.envelope).toHaveLength(88);
    expect(websiteDemo.envelope.every(peak => Number.isInteger(peak) && peak >= 0 && peak <= 100)).toBe(true);
    expect(Math.max(...websiteDemo.envelope)).toBe(100);
  });
});
