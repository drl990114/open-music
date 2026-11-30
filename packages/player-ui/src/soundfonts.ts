import type { Soundfont } from '@local-score/engine';

export const defaultSoundfont: Soundfont = {
  name: 'Recorded soundfont',
  sf2Url: '/soundfont/recorded-gm/Recorded_GM.sf3',
  gain: 0.8,
};

export function automaticTrackDefaults(soundfont: Soundfont): boolean {
  // The complete recorded bank already contains the specialist guitar/bass samples.
  return soundfont.name !== defaultSoundfont.name;
}
