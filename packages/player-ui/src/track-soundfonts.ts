import type {
  PlayerState,
  Soundfont,
  TrackSoundfont,
  TrackSoundfonts,
} from '@local-score/engine';
import { automaticTrackDefaults, defaultSoundfont } from './soundfonts';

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

type Song = NonNullable<PlayerState['song']>;

/** Shared local defaults for playback and exports without an active player. */
export function defaultTrackSoundfonts(song: Song, soundfont: Soundfont = defaultSoundfont): TrackSoundfonts {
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

function preferenceKey(song: Song): string {
  // Include imported document identity and track structure; partId alone is
  // reused across unrelated scores. Do not persist arbitrary URLs or samples.
  return (
    'open-music.track-soundfonts.v1:' +
    JSON.stringify([
      song.songId,
      song.revisionId,
      song.title,
      song.artist,
      song.parts.map((part) => [part.partId, part.name, part.instrumentId]),
    ])
  );
}

export function loadTrackSoundfontPreferences(
  song: Song,
  automaticDefaults = true,
): TrackSoundfonts {
  let saved: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(preferenceKey(song)) ?? '{}',
    );
    if (value && typeof value === 'object' && !Array.isArray(value))
      saved = value as Record<string, unknown>;
  } catch {
    /* Storage is optional; corrupt preferences use the defaults. */
  }
  const selected: TrackSoundfonts = {};
  for (const part of song.parts) {
    const available = soundfontsForInstrument(part.instrumentId);
    const id = saved[part.partId];
    if (id === 'default') continue;
    const choice =
      available.find((font) => font.id === id) ??
      (automaticDefaults
        ? available.find((font) => font.defaultInstrument === part.instrumentId)
        : undefined);
    if (choice) selected[part.partId] = { ...choice.soundfont };
  }
  return selected;
}

export function saveTrackSoundfontPreferences(
  song: Song,
  selected: TrackSoundfonts,
): void {
  const choices = Object.fromEntries(
    song.parts.map((part) => [
      part.partId,
      trackSoundfontId(selected[part.partId]),
    ]),
  );
  try {
    localStorage.setItem(preferenceKey(song), JSON.stringify(choices));
  } catch {
    /* Playback also works when browser storage is unavailable. */
  }
}
