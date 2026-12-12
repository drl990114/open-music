import type { Soundfont, TrackSoundfont, TrackSoundfonts } from './runtime/protocol.ts';
import type { RawPart } from './model/score.ts';

export const defaultSoundfont: Soundfont = {
  name: 'Recorded soundfont',
  sf2Url: '/soundfont/recorded-gm/Recorded_GM.sf3',
  gain: 0.8,
};

export function automaticTrackDefaults(soundfont: Soundfont): boolean {
  // The complete recorded bank already contains the specialist guitar/bass samples.
  return soundfont.name !== defaultSoundfont.name;
}

export const trackSoundfonts: {
  id: string;
  label: string;
  family: 'guitar' | 'bass';
  defaultInstrument: number;
  soundfont: TrackSoundfont;
}[] = [
  {
    id: 'freepats-clean',
    label: 'FreePats · 清音电吉他',
    family: 'guitar',
    defaultInstrument: 27,
    soundfont: {
      name: 'FreePats FSBS Clean',
      sf2Url: '/soundfont/freepats/FSBS_Clean_Guitar.sf2',
      gain: 0.86,
      bank: 0,
      program: 0,
    },
  },
  {
    id: 'freepats-finger',
    label: 'FreePats · 指弹贝斯',
    family: 'bass',
    defaultInstrument: 33,
    soundfont: {
      name: 'FreePats Finger Bass YR',
      sf2Url: '/soundfont/freepats/Finger_Bass_YR.sf2',
      gain: 0.5,
      bank: 0,
      program: 0,
    },
  },
  {
    id: 'freepats-pick',
    label: 'FreePats · 拨片贝斯',
    family: 'bass',
    defaultInstrument: 34,
    soundfont: {
      name: 'FreePats Picked Bass YR',
      sf2Url: '/soundfont/freepats/Picked_Bass_YR.sf2',
      gain: 0.65,
      bank: 0,
      program: 0,
    },
  },
];

/** Shared local defaults for playback and exports without an active player. */
export function defaultTrackSoundfonts(song: { parts: readonly Pick<RawPart, 'partId' | 'instrumentId'>[] }, soundfont: Soundfont = defaultSoundfont): TrackSoundfonts {
  if (!automaticTrackDefaults(soundfont)) return {};
  return Object.fromEntries(song.parts.flatMap(part => {
    const font = trackSoundfonts.find(entry => entry.defaultInstrument === part.instrumentId);
    return font ? [[part.partId, { ...font.soundfont }]] : [];
  }));
}

export function soundfontsForInstrument(instrumentId: number) {
  return trackSoundfonts.filter((font) =>
    font.family === 'guitar'
      ? instrumentId >= 24 && instrumentId <= 31
      : instrumentId >= 32 && instrumentId <= 39,
  );
}

export function trackSoundfontId(font?: TrackSoundfont): string {
  return font
    ? (trackSoundfonts.find(
        (entry) =>
          entry.soundfont.name === font.name &&
          entry.soundfont.bank === font.bank &&
          entry.soundfont.program === font.program,
      )?.id ?? '')
    : 'default';
}
