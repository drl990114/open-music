import { describe, expect, it } from 'vitest';
import { playerExportMix } from '../apps/desktop/src/renderer/player-export-mix';
import { scoreFixture } from './score-fixture';

const path = '/soundfont/recorded-gm/Recorded_GM.sf3';
function source(sf2Url: string) {
  return {
    song: scoreFixture(),
    mix: [{ volume: 81, muted: false, solo: true }],
    soundfont: { name: 'Piano', sf2Url, gain: 0.59, sha256: 'fixture-hash' },
    trackSoundfonts: { 3: { name: 'Bass', sf2Url, gain: 0.3, bank: 1, program: 2 } },
  };
}

describe('player mix at the export boundary', () => {
  it.each(['http://localhost:5173', 'https://localhost:5173', 'openmusic://app'])(
    'normalizes app-local default and track soundfonts from %s without mutating engine state', app => {
      const original = source(`${app}${path}`);
      const mix = playerExportMix(original, `${app}/index.html`);
      expect(mix.soundfont).toEqual({ ...original.soundfont, sf2Url: path });
      expect(mix.trackSoundfonts).toEqual({ 3: { ...original.trackSoundfonts[3], sf2Url: path } });
      expect(mix.tracks).toEqual([{ partId: 3, volume: 81, muted: false, solo: true }]);
      mix.tracks[0].volume = 1;
      expect(original.mix[0].volume).toBe(81);
      expect(original.soundfont.sf2Url).toBe(`${app}${path}`);
      expect(original.trackSoundfonts[3].sf2Url).toBe(`${app}${path}`);
    },
  );

  it.each([
    'https://remote.invalid/soundfont/piano.sf2',
    'http://localhost:5174/soundfont/piano.sf2',
    'https://localhost:5173/soundfont/piano.sf2',
    'http://user:password@localhost:5173/soundfont/piano.sf2',
    'openmusic://evil/soundfont/piano.sf2',
    'other://app/soundfont/piano.sf2',
    'file:///soundfont/piano.sf2',
    '//remote.invalid/soundfont/piano.sf2',
    'http://localhost:5173/other/piano.sf2',
    'http://localhost:5173/soundfont/piano.mp3',
    'http://localhost:5173/soundfont/../private.sf2',
    'http://localhost:5173/soundfont/nested/../../soundfont/piano.sf2',
    'http://localhost:5173/soundfont/%2e%2e/private.sf2',
    'http://localhost:5173/soundfont/%252e%252e/private.sf2',
    'http://localhost:5173/soundfont/%5c..%5cprivate.sf2',
    'http://localhost:5173/soundfont/%00piano.sf2',
    'http://localhost:5173/soundfont/%ZZ.sf2',
    'http://localhost:5173/soundfont/piano.sf2?remote=true',
    'http://localhost:5173/soundfont/piano.sf2#fragment',
    '/soundfont/../private.sf2',
    path,
  ])('leaves %s unchanged for backend validation', address => {
    const mix = playerExportMix(source(address), 'http://localhost:5173/index.html');
    expect(mix.soundfont?.sf2Url).toBe(address);
    expect(mix.trackSoundfonts?.[3].sf2Url).toBe(address);
  });

  it('does not treat arbitrary opaque origins as the packaged app', () => {
    const address = 'openmusic://foreign/soundfont/piano.sf2';
    expect(new URL(address).origin).toBe('null');
    expect(new URL('openmusic://app/index.html').origin).toBe('null');
    expect(playerExportMix(source(address), 'openmusic://app/index.html').soundfont?.sf2Url).toBe(address);
    const other = 'other://app/soundfont/piano.sf2';
    expect(playerExportMix(source(other), 'other://app/index.html').soundfont?.sf2Url).toBe(other);
  });

  it('supports a bundled per-track override alongside a foreign default and handles an empty score', () => {
    const original = source('https://remote.invalid/soundfont/piano.sf2');
    original.trackSoundfonts[3].sf2Url = 'openmusic://app/soundfont/freepats/Finger_Bass_YR.sf2';
    const mix = playerExportMix(original, 'openmusic://app/index.html');
    expect(mix.soundfont?.sf2Url).toBe(original.soundfont.sf2Url);
    expect(mix.trackSoundfonts?.[3].sf2Url).toBe('/soundfont/freepats/Finger_Bass_YR.sf2');
    const empty = playerExportMix({ song: undefined, mix: [], soundfont: source(path).soundfont, trackSoundfonts: {} }, 'openmusic://app/');
    expect(empty).toEqual({ tracks: [], soundfont: source(path).soundfont, trackSoundfonts: {} });
  });
});
