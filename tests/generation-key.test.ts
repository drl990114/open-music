import { describe, expect, it } from 'vitest';
import { assembleComposition } from '../packages/music-generation/src/notation';
import { compositionKey } from '../packages/music-generation/src/key';
import { BlueprintSchema, type CompositionPlan } from '../packages/music-generation/src/schema';
import { importGuitarPro } from '@local-score/importers/guitar-pro';

describe('composition key signatures', () => {
  it.each([
    ['D major', 2, 'major'], ['E minor', 1, 'minor'], ['Bb minor', -5, 'minor'],
    ['F♯大调', 6, 'major'], ['Am', 0, 'minor'], ['CM', 0, 'major'],
  ] as const)('reads the legacy key %s', (key, accidentalCount, mode) => {
    expect(compositionKey(key)).toMatchObject({ accidentalCount, mode });
  });
  it('rejects unsupported or ambiguous key descriptions', () => {
    expect(() => compositionKey('warm, wistful')).toThrow('调性');
    expect(() => compositionKey({ tonic: 'G#', mode: 'major' })).toThrow('七个升降号');
  });
  it.each([
    { tonic: 'D', mode: 'major' as const, accidentals: 2 },
    { tonic: 'Bb', mode: 'minor' as const, accidentals: -5 },
  ])('preserves $tonic $mode in all tracks and GP round trips', async key => {
    const fragment = { trackId: 'piano', phraseId: 'a', bars: ['D4.4 F#4.4 A4.4 r.4'] };
    const plan: CompositionPlan = {
      version: 1, title: 'Signature study', key: { tonic: key.tonic, mode: key.mode }, concept: 'test',
      tracks: [{ id: 'piano', name: 'Piano', instrumentId: 0, tuning: null, range: [48, 84], role: 'lead', dependsOn: [] }, { id: 'second', name: 'Strings', instrumentId: 48, tuning: null, range: [48, 84], role: 'support', dependsOn: ['piano'] }],
      phrases: [{ id: 'a', section: 'A', bars: [{ signature: [4, 4], bpm: 120, harmony: 'D' }], intent: 'test', transition: 'end', groove: 'four', energy: .5, roles: [{ trackId: 'piano', instruction: 'lead' }, { trackId: 'second', instruction: 'support' }] }],
      theme: { id: 'first', intent: 'theme', fragment }, selectionReason: 'test', development: [{ phraseId: 'a', treatment: 'theme' }],
    };
    expect(BlueprintSchema.parse(plan).key).toEqual(plan.key);
    const compiled = assembleComposition(plan, [fragment, { ...fragment, trackId: 'second' }]);
    const roundTrip = await importGuitarPro(compiled.gp);
    for (const song of [compiled.song, roundTrip]) for (const part of song.parts)
      expect(part.measures[0].keySignature).toMatchObject({ accidentalCount: key.accidentals, mode: key.mode });
    expect(compiled.song.parts[0].measures[0].voices[0].beats.map(beat => beat.notes[0].fret)).toEqual([62, 66, 69, undefined]);
  });
});
