import { describe, expect, it } from 'vitest';
import { BasicMIDI } from 'spessasynth_core';
import { importYue2Abc } from '@local-score/importers/yue2-abc';
import { importGuitarPro } from '@local-score/importers/guitar-pro';
import { compilePerformance } from '@local-score/engine/independent/performance';
import { exportScore } from '@local-score/score-tools/exporter';
import { applyAiEdit, createScoreSnapshot, documentHash } from '@local-score/score-tools/edits';
import type { SongDocument } from '@local-score/engine/model';
import { decodeFile } from '../packages/importers/src/decode-file';

const abc = `X:1
T:
M:4/4
L:1/16
Q:1/4=96
V: Vocal clef=treble name="Vocal Melody" snm="Vocal"
V: Ins clef=treble name="Ins Melody" snm="Inst."
K:C
% verse
V: Vocal
"F#m7/C#"^F4f4z4^F4-|"D"F4F4"Am7"z8|
V: Ins
G,6z2D8|G16|
% chorus
V: Vocal
M:3/4
K:Am
"Am"z4E8|Z|
V: Ins
M:3/4
K:Am
Z2|
`;
const bytes = (value: string) => new TextEncoder().encode(value);
const parse = (value = abc) => importYue2Abc(bytes(value), 'My song');
const events = (song: SongDocument) => compilePerformance(song).events.flatMap(event =>
  event.type === 'note' ? [[event.partId, event.key, event.tick, event.endTick]] : []);

describe('YuE2 symbolic score import', () => {
  it('maps both melodies, exact rhythms, sections, keys and chords on ties and rests', async () => {
    const song = parse();
    expect(await decodeFile('My song.ABC', bytes('\ufeff' + abc.replaceAll('\n', '\r\n')).buffer)).toEqual(song);
    expect(song.title).toBe('My song');
    expect(song.parts.map(part => [part.name, part.measures.length])).toEqual([['Vocal', 4], ['Ins', 4]]);
    const [vocal, ins] = song.parts;
    expect(vocal.automations?.tempo?.[0]).toMatchObject({ type: 4, bpm: 96 });
    expect(vocal.measures[0].marker?.text).toBe('verse');
    expect(vocal.measures[2]).toMatchObject({ marker: { text: 'chorus' }, signature: [3, 4], keySignature: { mode: 'minor' } });
    expect(ins.measures[2].voices[0].beats[0]).toMatchObject({ rest: true, duration: [3, 4], dots: 1 });
    expect(vocal.measures[1].voices[0].beats).toMatchObject([
      { chord: { text: 'D' }, notes: [{ fret: 66, tie: true }] }, { notes: [{ fret: 65 }] }, { rest: true, chord: { text: 'Am7' } },
    ]);
    expect(events(song).filter(e => e[0] === 0)).toEqual([[0,66,0,960], [0,78,960,1920], [0,66,2880,4800], [0,65,4800,5760], [0,64,8640,10560]]);
    expect(events(song).filter(e => e[0] === 1)).toEqual([[1,55,0,1440], [1,62,1920,3840], [1,67,3840,7680]]);
    const gp = await importGuitarPro(exportScore(song, { format: 'gp' }).bytes);
    expect(events(gp)).toEqual(events(song));
    const chords = (document: SongDocument) => document.parts[0].measures.flatMap(m => m.voices[0].beats.map(b => b.chord?.text));
    expect(chords(gp)).toEqual(chords(song));
    const midi = BasicMIDI.fromArrayBuffer(new Uint8Array(exportScore(song, { format: 'mid' }).bytes).buffer);
    expect(midi.getNoteTimes().filter(t => t.length).map(track => track.map(n => n.midiNote))).toEqual([[66,78,66,65,64], [55,62,67]]);
  });

  it('resolves inline key changes at the same musical time in both voices', () => {
    const text = abc.replace('^F4f4z4^F4-', 'F4[K:G]F4z4F4-').replace('G,6z2D8', 'G,4[K:G]z4D8');
    const song = parse(text);
    expect(song.parts[0].measures[0].voices[0].beats[1]).toMatchObject({ notes: [{ fret: 66 }], text: { text: 'K:G' } });
    expect(song.parts[1].measures[1].keySignature?.accidentalCount).toBe(1);
    expect(() => parse(text.replace('G,4[K:G]z4D8', 'G,6[K:G]z2D8'))).toThrow('两个声部');
  });

  it('exports both named MIDI tracks when the instrumental melody is entirely silent', () => {
    const song = parse(abc.replace('G,6z2D8|G16|', 'Z2|'));
    const midi = BasicMIDI.fromArrayBuffer(new Uint8Array(exportScore(song, { format: 'mid' }).bytes).buffer);
    expect(midi.format).toBe(1);
    expect(midi.tracks.map(track => {
      const name = track.events.find(event => event.statusByte === 0x03 && event.ticks === 0);
      return name && new TextDecoder().decode(name.data);
    })).toEqual(['Vocal', 'Ins']);
    const attacks = midi.tracks.map(track => track.events.filter(event => (event.statusByte & 0xf0) === 0x90 && event.data[1] > 0).length);
    expect(attacks).toEqual([5, 0]);
  });

  it('edits an imported chord at its beat without rewriting the melody or other chords', () => {
    const snapshot = createScoreSnapshot(parse());
    const measure = snapshot.identity.entities[0].measures[1];
    const change = { type: 'setChord' as const, beatId: measure.voices[0].beats[2].id, value: 'Dm7/G' };
    const base = { baseRevision: snapshot.editorRevision, baseHash: documentHash(snapshot.song) };
    const edit = applyAiEdit(snapshot, { measureIds: [measure.id] }, { operations: [change] }, base);
    expect(edit.snapshot.song.parts[0].measures[1].voices[0].beats[2].chord?.text).toBe('Dm7/G');
    expect(events(edit.snapshot.song)).toEqual(events(snapshot.song));
    expect(edit.snapshot.identity?.entities[0].measures[1]).toEqual(measure);
    expect(() => applyAiEdit(snapshot, { measureIds: [snapshot.identity.entities[1].measures[1].id] }, { operations: [change] }, base)).toThrow('范围');
  });

  it.each([
    ['z4^F4-', 'z4^F2-', '时值'], ['"D"F4', '"D"=F4', '延音'], ['Z2|', 'Z3|', '两个声部'],
    ['G,6z2D8', '[CEG]6z2D8', '记谱符号'], ['V: Ins\nG,', 'V: Bass\nG,', '两个旋律声部'],
    ['"Am7"z8', '"Am7"z8"D"', '时值'], ['L:1/16', 'L:1/0', '曲谱字段'],
    ['Z2|', 'Z2|\n% outro', '小节线'],
  ])('rejects unsupported or inconsistent notation at %s', (from, to, message) => {
    expect(() => parse(abc.replace(from, to))).toThrow(message);
  });
});
