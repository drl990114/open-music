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
    partId: event.partId, pitch: event.key, start: tickToMilliseconds(plan.tempos, event.tick) / 1000,
    length: (tickToMilliseconds(plan.tempos, event.endTick) - tickToMilliseconds(plan.tempos, event.tick)) / 1000,
  }] : []).sort((a, b) => a.start - b.start || a.pitch - b.pitch || a.length - b.length || a.partId - b.partId);
}

describe('original Daybreak welcome score', () => {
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
    song.parts[1].measures[35].voices[0].beats[0].notes[0].bend!.points[1].tone = 100;
    expect(createWelcomeScore()).toEqual(second);
  });

  it('establishes both opening downbeats with the kit and develops the bass motif into a break', () => {
    const song = createWelcomeScore();
    const plan = compilePerformance(song);
    for (const bar of [0, 1]) {
      const bass = playedBar(plan, 0, bar);
      const kick = playedBar(plan, 3, bar, 36);
      const hat = playedBar(plan, 3, bar, 42);
      expect(bass[0]).toMatchObject({ eighth: 0, pitch: 28 });
      expect(onsets(kick)).toEqual(expect.arrayContaining([0, 4]));
      expect(onsets(bass)).toEqual(expect.arrayContaining(onsets(kick)));
      expect(onsets(hat)).toEqual(expect.arrayContaining([0, 2, 4, 6]));
      expect(hat[0].velocity).toBeLessThan(kick[0].velocity);
    }
    for (const bar of [0, 28]) {
      const [root, octave] = playedBar(plan, 0, bar);
      expect(root).toMatchObject({ eighth: 0, length: 2, pitch: 28 });
      expect(octave).toMatchObject({ eighth: 2, pitch: 40 });
    }
    expect(phrase(song, 0, 0)).not.toEqual(phrase(song, 0, 1));
    expect(phrase(song, 0, 29)).not.toEqual(phrase(song, 0, 1));
    const bass = song.parts[0];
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
    expect(playingParts(0)).toEqual([0, 3]);
    expect(playingParts(1)).toEqual([0, 3]);
    expect(playingParts(24)).toEqual([0, 4]);
    expect(playingParts(28)).toEqual([0, 3]);
    expect(playingParts(29)).toEqual([0, 3]);
    expect(playingParts(36)).toHaveLength(5);
    expect(soundingNotes(song, 1, 28, 31)).toHaveLength(0);
    expect(soundingNotes(song, 4, 28, 36)).toHaveLength(0);
    const notes = compilePerformance(song).events.filter(event => event.type === 'note');
    for (const id of [0, 1, 3]) {
      const section = (first: number, end: number) => notes.filter(note =>
        note.partId === id && note.tick >= first * 3840 && note.tick < end * 3840);
      const bridge = section(24, 28), chorus = section(16, 24), finale = section(36, 44);
      expect(bridge.length / 4).toBeLessThan(chorus.length / 8 * 0.6);
      expect(meanVelocity(bridge)).toBeLessThan(meanVelocity(chorus) - 10);
      // The lead and kit lift the final chorus while the bass repeats its three accents.
      if (id !== 0) expect(meanVelocity(finale)).toBeGreaterThan(meanVelocity(chorus) + 4);
    }
    expect(new Set(song.parts[1].measures.map(measure => JSON.stringify(measure.voices))).size).toBeGreaterThan(30);
  });

  it('connects lead phrases, mirrors the organ and lands the bass climb on the kick', () => {
    const song = createWelcomeScore();
    const plan = compilePerformance(song);
    for (const bar of [16, 36]) {
      expect(playedBar(plan, 1, bar).at(-1)).toMatchObject({ pitch: 74, eighth: 6, length: 3 });
      expect(onsets(playedBar(plan, 1, bar + 1))).not.toContain(0);
    }
    const organ = phrase(song, 4, 24).map(beat => Math.max(...beat.pitches));
    expect(organ).toEqual([71, 69, 67]);
    const response = playedBar(plan, 1, 25);
    expect(response[0].eighth).toBe(4);
    expect(response.map(note => note.pitch)).toEqual(organ.reverse());
    const climb = playedBar(plan, 0, 29).filter(note => note.eighth <= 4);
    expect(climb.map(note => note.pitch)).toEqual([28, 35, 38, 40, 43, 47]);
    expect(climb.some(note => note.length === 0.5)).toBe(true);
    expect(onsets(playedBar(plan, 3, 29, 36))).toContain(climb.at(-1)!.eighth);
  });

  it('reproduces the lead guitar pitch changes after importing the website score', async () => {
    const song = createWelcomeScore();
    const imported = await importGuitarPro(await readFile(new URL('../apps/website/public/scores/daybreak-drive.gp', import.meta.url)));
    const notes = song.parts[1].measures.flatMap(measure => measure.voices[0].beats.map(beat => beat.notes[0]));
    notes.forEach((note, index) => {
      if (note.hp || note.slide) expect(notes[index + 1].string).toBe(note.string);
    });
    const pitchChanges = (score: SongDocument) => compilePerformance(score).events.flatMap(event =>
      event.type === 'bend' && event.partId === 1 && event.value !== 8192
        ? [{ tick: event.tick, key: event.key, value: event.value }] : []);
    const changes = pitchChanges(song);
    // The slide into the solo, the whole-step bend and the held final note.
    const bars = new Set(changes.map(change => Math.floor(change.tick / 3840) + 1));
    for (const bar of [32, 36, 48]) expect(bars.has(bar)).toBe(true);
    expect(imported.parts[1].measures[35].voices[0].beats[0].notes[0].bend?.tone).toBe(200);
    expect(pitchChanges(imported)).toEqual(changes);
  });

  it('carries the bass line between attacks and across barlines up to each planned stop', () => {
    const plan = compilePerformance(createWelcomeScore());
    const bass = plan.events.filter(event => event.type === 'note').filter(note => note.partId === 0);
    const quarter = 960, barTicks = 4 * quarter;
    // A short release is playable. Half-gating a sixteenth or resting an eighth breaks the line.
    const maxRelease = quarter / 16;
    for (const [firstBar, stopBar] of [[1, 16], [17, 24], [29, 44]]) {
      const start = (firstBar - 1) * barTicks, stop = stopBar * barTicks - quarter;
      let soundingUntil = start;
      for (const note of bass.filter(note => note.tick >= start && note.tick < stop)) {
        const bar = Math.floor(note.tick / barTicks) + 1, beat = note.tick % barTicks / quarter + 1;
        expect(note.tick - soundingUntil, `gap before bar ${bar} beat ${beat}`).toBeLessThanOrEqual(maxRelease);
        soundingUntil = Math.max(soundingUntil, note.endTick);
      }
      expect(stop - soundingUntil, `release into bar ${stopBar} beat 4`).toBeGreaterThanOrEqual(0);
      expect(stop - soundingUntil).toBeLessThanOrEqual(maxRelease);
      expect(bass.some(note => note.tick >= stop && note.tick < stopBar * barTicks)).toBe(false);
    }
  });

  it('coordinates bass accents and kick while keeping the guitars out of the low register and away from constant unison', () => {
    const song = createWelcomeScore();
    const plan = compilePerformance(song);
    const notes = plan.events.filter(event => event.type === 'note');
    const bassNotes = notes.filter(note => note.partId === 0);
    const tiedDownbeats = [3, 5, 7, 9, 11, 33];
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
    for (const bar of [4, 5, 6, 7, 16, 17, 20, 28, 29, 32, 36, 37, 40]) {
      const backbeat = playedBar(plan, 3, bar, bar === 28 || bar === 29 ? 37 : 38);
      expect(onsets(backbeat)).toEqual(expect.arrayContaining([2, 6]));
      expect(onsets(playedBar(plan, 2, bar))).not.toEqual(onsets(playedBar(plan, 0, bar)));
    }
    // The verse lands on three and anticipates alternate downbeats. The chorus accents groups of 3+3+2.
    for (const bar of [4, 5, 6, 7, 16, 17, 36, 37]) {
      const kicks = onsets(playedBar(plan, 3, bar, 36));
      if (bar < 8) expect(kicks).toEqual(expect.arrayContaining(tiedDownbeats.includes(bar) ? [4] : [0, 4]));
      else expect(kicks).toEqual([0, 3, 6]);
      const bass = playedBar(plan, 0, bar);
      const accents = bass.filter(note => kicks.includes(note.eighth));
      const pickups = bass.filter(note => !kicks.includes(note.eighth));
      expect(pickups.length).toBeGreaterThan(0);
      expect(Math.min(...accents.map(note => note.velocity))).toBeGreaterThan(Math.max(...pickups.map(note => note.velocity)));
    }
    expect(onsets(playedBar(plan, 3, 5, 36))).toContain(3);
    expect(onsets(playedBar(plan, 3, 6, 36))).toContain(7);
    for (const measure of [23, 43]) for (const id of [0, 1, 2, 3, 4])
      expect(playedBar(plan, id, measure).every(note => note.eighth + note.length <= 6)).toBe(true);
    const bassOnsets = onsets(playedBar(plan, 0, 4)), rhythmOnsets = onsets(playedBar(plan, 2, 4));
    expect(rhythmOnsets.filter(onset => !bassOnsets.includes(onset)).length).toBeGreaterThan(rhythmOnsets.length / 2);
    const snareInBar = playedBar(plan, 3, 4, 38);
    const snareVelocity = (eighth: number) => snareInBar.find(note => note.eighth === eighth)!.velocity;
    expect(snareVelocity(5.5)).toBeLessThan(snareVelocity(6) / 2);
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
