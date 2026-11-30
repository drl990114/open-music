export interface Soundfont {
  name: string;
  sf2Url: string;
  gain: number;
}
export interface TrackSoundfont extends Soundfont { bank: number; program: number }
export type TrackSoundfonts = Record<number, TrackSoundfont>;
