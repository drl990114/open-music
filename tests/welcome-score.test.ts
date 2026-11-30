import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { BasicMIDI } from 'spessasynth_core';
import { createWelcomeScore, WELCOME_SCORE_ID, WELCOME_SCORE_TITLE, WELCOME_SCORE_ARRANGEMENT } from '../apps/desktop/src/backend/welcome-score';
import { isPitchedPart } from '@local-score/engine';
import { compilePerformance, tickToMilliseconds } from '@local-score/engine/independent/performance';
import { AUDIO_EXPORT_DEFAULTS, exportScore } from '@local-score/score-tools/exporter';
import { importGuitarPro } from '@local-score/importers/guitar-pro';
import { createScoreSnapshot, createEditProposal, applyEditProposal } from '@local-score/score-tools/edits';
import type { RawNote, RawPart, SongDocument } from '@local-score/engine/model';
import websiteDemo from '../apps/website/src/lib/demo-audio.json';

const soundingNotes = (song: SongDocument, partId: number, first: number, end: number) => song.parts[partId].measures.slice(first, end).flatMap(measure => measure.voices.flatMap(voice => voice.beats.flatMap(beat => beat.notes.filter(note => !beat.rest && !note.rest))));
const pitchOf = (part: RawPart, note: RawNote) => note.fret! + (part.instrumentId === 1024 ? 0 : part.tuning?.[note.string ?? 0] ?? 0);
const meanVelocity = (song: SongDocument, partId: number, first: number, end: number) => {
  const notes = soundingNotes(song, partId, first, end);
  return notes.reduce((sum, note) => sum + Number(note.velocity), 0) / notes.length;
};
function phrase(song: SongDocument, partId: number, measure: number) {
  const part = song.parts[partId];
  return part.measures[measure].voices[0].beats.map(beat => ({
    duration: beat.duration, pitches: beat.rest ? [] : beat.notes.filter(note => !note.rest).map(note => pitchOf(part, note)),
  }));
}
function onsets(song: SongDocument, partId: number, measure: number, notePitch?: number) {
  let pulse = 0;
  return song.parts[partId].measures[measure].voices[0].beats.flatMap(beat => {
    const at = pulse; pulse += beat.duration[0] / beat.duration[1] * 8;
    return !beat.rest && beat.notes.some(note => !note.rest && (notePitch === undefined || note.fret === notePitch)) ? [at] : [];
  });
}
function performanceNotes(song: SongDocument) {
  const plan = compilePerformance(song);
  return plan.events.flatMap(event => event.type === 'note' ? [{
    pitch: event.key, start: tickToMilliseconds(plan.tempos, event.tick) / 1000,
    length: (tickToMilliseconds(plan.tempos, event.endTick) - tickToMilliseconds(plan.tempos, event.tick)) / 1000,
  }] : []).sort((a, b) => a.start - b.start || a.pitch - b.pitch || a.length - b.length);
}

describe('original Daybreak Drive welcome score', () => {
  it('creates a complete playable five-part band with an editable bass focus and no shared mutable data', () => {
    const song = createWelcomeScore();
    expect(WELCOME_SCORE_ID).toBe('open-horizon-v1');
    expect(song.title).toBe(WELCOME_SCORE_TITLE);
    expect(song.parts.map(part => part.instrumentId)).toEqual([34, 29, 30, 1024, 16]);
    expect(song.parts[song.defaultTrack].instrumentId).toBe(34);
    expect(new Set(song.parts.map(part => part.midiChannel)).size).toBe(5);
    expect(song.parts.find(part => part.instrumentId === 1024)?.midiChannel).toBe(9);
    for (const part of song.parts) {
      expect(part.measures).toHaveLength(48);
      expect(part.measures[0].keySignature).toMatchObject({ accidentalCount: 1, mode: 'minor' });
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
              expect([0, 2, 3, 4, 6, 7, 9, 11]).toContain(pitchClass);
              if (pitchClass === 3) expect(song.parts[2].measures[index].voices[0].beats[0].text).toEqual({ text: 'B7' });
            }
          }
          if (notes.length > 1 && !isPitchedPart(part) && part.instrumentId !== 1024) {
            const frets = notes.map(note => note.fret!).filter(fret => fret > 0);
            expect(Math.max(...frets) - Math.min(...frets)).toBeLessThanOrEqual(4);
            expect(new Set(notes.map(note => note.string)).size).toBe(notes.length);
          }
        }
      }
      expect(soundingNotes(song, part.partId, 0, 48).length).toBeGreaterThan(20);
      expect(part.measures.some(measure => measure.voices[0].beats.some(beat => beat.rest))).toBe(true);
    }
    const second = createWelcomeScore();
    expect(second).toEqual(song);
    song.parts[0].measures[0].voices[0].beats[0].notes[0].fret = 20;
    expect(createWelcomeScore()).toEqual(second);
  });

  it('makes the bass riff recognizable through two-bar questions, offbeat answers and a developed break', () => {
    const song = createWelcomeScore();
    const question = phrase(song, 0, 4), answer = phrase(song, 0, 5);
    expect(phrase(song, 0, 0)).toEqual(question);
    expect(phrase(song, 0, 28)).toEqual(question);
    expect(question[0].pitches).toHaveLength(1);
    expect(answer[0].pitches).toHaveLength(0);
    expect(onsets(song, 0, 4)).not.toEqual(onsets(song, 0, 5));
    expect(onsets(song, 0, 5)[0]).toBe(1);
    expect(question.filter(beat => !beat.pitches.length)).toHaveLength(1);
    expect(answer.filter(beat => !beat.pitches.length)).toHaveLength(2);
    const bass = song.parts[0];
    const notes = question.flatMap(beat => beat.pitches);
    expect(notes[1] - notes[0]).toBe(12);
    expect(new Set(notes).size).toBeGreaterThanOrEqual(5);
    expect(phrase(song, 0, 29)).not.toEqual(phrase(song, 0, 1));
    expect(new Set(soundingNotes(song, 0, 28, 32).map(note => pitchOf(bass, note))).size).toBeGreaterThan(8);
    expect(song.parts[0].midiVolume).toBeGreaterThan(Math.max(...song.parts.slice(1).map(part => part.midiVolume!)));
  });

  it('recalls and varies its melody while giving the bridge and bass break real space', () => {
    const song = createWelcomeScore();
    expect(phrase(song, 1, 36)).toEqual(phrase(song, 1, 16));
    expect(phrase(song, 1, 37)).not.toEqual(phrase(song, 1, 17));
    const theme = phrase(song, 1, 4);
    const upperTheme = phrase(song, 1, 40);
    expect(upperTheme.map(beat => beat.duration)).toEqual(theme.map(beat => beat.duration));
    expect(upperTheme.flatMap(beat => beat.pitches.map(pitch => pitch - 12))).toEqual(theme.flatMap(beat => beat.pitches));
    const playingParts = (measure: number) => song.parts.filter(part => soundingNotes(song, part.partId, measure, measure + 1).length).map(part => part.partId);
    expect(playingParts(0)).toEqual([0]);
    expect(playingParts(24)).toEqual([0, 4]);
    expect(playingParts(28)).toEqual([0, 3]);
    expect(playingParts(29)).toEqual([0, 3]);
    expect(playingParts(36)).toHaveLength(5);
    expect(soundingNotes(song, 1, 28, 31)).toHaveLength(0);
    expect(soundingNotes(song, 4, 28, 36)).toHaveLength(0);
    for (const id of [0, 1, 3]) {
      expect(soundingNotes(song, id, 24, 28).length / 4).toBeLessThan(soundingNotes(song, id, 16, 24).length / 8 * 0.6);
      expect(meanVelocity(song, id, 24, 28)).toBeLessThan(meanVelocity(song, id, 16, 24) - 10);
      expect(meanVelocity(song, id, 36, 44)).toBeGreaterThan(meanVelocity(song, id, 16, 24) + 4);
    }
    expect(new Set(song.parts[1].measures.map(measure => JSON.stringify(measure.voices))).size).toBeGreaterThan(30);
  });

  it('coordinates bass accents and kick while keeping the guitars out of the low register and away from constant unison', () => {
    const song = createWelcomeScore();
    for (const measure of [4, 5, 6, 7, 16, 17, 20, 36, 37, 40]) {
      const bass = onsets(song, 0, measure), kick = onsets(song, 3, measure, 36);
      expect(kick.length).toBeGreaterThanOrEqual(3);
      expect(kick.every(pulse => bass.includes(pulse))).toBe(true);
      expect(kick).toContain(3);
      expect(onsets(song, 3, measure, 38)).toEqual(expect.arrayContaining([2, 6]));
      expect(onsets(song, 2, measure)).not.toEqual(bass);
    }
    const bassOnsets = onsets(song, 0, 4), rhythmOnsets = onsets(song, 2, 4);
    expect(rhythmOnsets.filter(onset => !bassOnsets.includes(onset)).length).toBeGreaterThan(rhythmOnsets.length / 2);
    const plan = compilePerformance(song);
    const notes = plan.events.filter(event => event.type === 'note');
    expect(notes.every(note => note.velocity > 0 && note.velocity <= 127)).toBe(true);
    expect(notes.every(note => note.endTick <= plan.endTick && note.endTick > note.tick)).toBe(true);
    const ranges = [[28, 50], [59, 83], [51, 64], [36, 51], [60, 71]];
    for (const note of notes) {
      expect(note.key).toBeGreaterThanOrEqual(ranges[note.partId][0]);
      expect(note.key).toBeLessThanOrEqual(ranges[note.partId][1]);
    }
  });

  it('finishes a complete timed form on E minor with a sustained resolution after the final breathing space', () => {
    const song = createWelcomeScore();
    const markers = song.parts[0].measures.flatMap((measure, index) => measure.marker ? [{ measure: index, name: measure.marker.text }] : []);
    expect(markers).toEqual(WELCOME_SCORE_ARRANGEMENT.sections);
    expect(markers.map(marker => marker.measure)).toEqual([0, 4, 12, 16, 24, 28, 32, 36, 44]);
    for (const part of song.parts) expect(part.measures[47].doubleBarline).toBe(true);
    expect(song.parts[0].measures[46].voices[0].beats.at(-1)?.rest).toBe(true);
    expect(song.parts[1].measures[46].voices[0].beats.at(-1)?.rest).toBe(true);
    for (const id of [0, 1, 2, 4]) {
      const final = soundingNotes(song, id, 47, 48).map(note => pitchOf(song.parts[id], note));
      expect(final.length).toBeGreaterThan(0);
      expect(final.every(pitch => [4, 7, 11].includes(pitch % 12))).toBe(true);
    }
    expect(phrase(song, 0, 47)[0].pitches).toEqual([28]);
    expect(phrase(song, 1, 47)[0].pitches).toEqual([64]);
    const plan = compilePerformance(song);
    expect(plan.duration / 1000).toBeCloseTo(48 * 4 * 60 / 136, 5);
    expect(plan.duration / 1000).toBeCloseTo(WELCOME_SCORE_ARRANGEMENT.durationSeconds, 5);
    expect(plan.tempos.map(tempo => tempo.bpm)).toEqual([136]);
    for (const part of song.parts)
      expect(plan.events.some(note => note.type === 'note' && note.partId === part.partId && note.endTick === plan.endTick)).toBe(true);
  });

  it('supports targeted AI edits within an organ chord without changing sibling notes', () => {
    const snapshot = createScoreSnapshot(createWelcomeScore());
    const targetId = snapshot.identity.entities[4].measures[24].voices[0].beats[0].notes[2];
    const edited = applyEditProposal(snapshot, createEditProposal({ snapshot, operations: { operations: [{ type: 'setVelocity', noteId: targetId, velocity: 101 }] } }));
    const originalNotes = snapshot.song.parts[4].measures[24].voices[0].beats[0].notes;
    const editedNotes = edited.snapshot.song.parts[4].measures[24].voices[0].beats[0].notes;
    expect(editedNotes[2].velocity).toBe(101);
    expect(editedNotes.slice(0, 2)).toEqual(originalNotes.slice(0, 2));
  });

  it('round-trips the full arrangement and performed notes through GP and actual MIDI parsing', async () => {
    const song = createWelcomeScore(), expected = performanceNotes(song);
    const imported = await importGuitarPro(exportScore(song, { format: 'gp' }).bytes);
    expect(imported.parts).toHaveLength(5);
    for (const part of imported.parts) expect(part.measures).toHaveLength(48);
    expect(imported.parts.map(part => part.instrumentId)).toEqual(song.parts.map(part => part.instrumentId));
    expect(performanceNotes(imported)).toEqual(expected);
    imported.parts.forEach((part, index) => expect(Math.abs(part.midiVolume! - song.parts[index].midiVolume!)).toBeLessThanOrEqual(8));
    const bytes = exportScore(song, { format: 'midi' }).bytes;
    const midi = BasicMIDI.fromArrayBuffer(new Uint8Array(bytes).buffer);
    const midiNotes = midi.getNoteTimes().flat().map(note => ({ pitch: note.midiNote, start: note.start, length: note.length })).sort((a, b) => a.start - b.start || a.pitch - b.pitch || a.length - b.length);
    expect(midiNotes).toHaveLength(expected.length);
    for (const [index, note] of midiNotes.entries()) {
      expect(note.pitch).toBe(expected[index].pitch);
      expect(Math.abs(note.start - expected[index].start)).toBeLessThan(0.0002);
      expect(Math.abs(note.length - expected[index].length)).toBeLessThan(0.0002);
    }
  });

  it('ships the same arrangement and matching metadata in the website demo', async () => {
    const song = createWelcomeScore();
    const plan = compilePerformance(song);
    const bytes = await readFile(new URL('../apps/website/public/scores/daybreak-drive.gp', import.meta.url));
    const score = await importGuitarPro(bytes);
    expect(websiteDemo.title).toBe(song.title);
    expect(score.title).toBe(song.title);
    expect(websiteDemo.tempo).toBe(plan.tempos[0].bpm);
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
