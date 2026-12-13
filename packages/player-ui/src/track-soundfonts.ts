import type { PlayerState, TrackSoundfonts } from '@local-score/engine';
import { soundfontsForInstrument, trackSoundfontId } from '@local-score/engine/soundfonts';
import { partKey, projectSoundfontKey } from './track-preferences';
export { defaultTrackSoundfonts, soundfontsForInstrument, trackSoundfontId, trackSoundfonts } from '@local-score/engine/soundfonts';

type Song = NonNullable<PlayerState['song']>;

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
  projectId?: string,
): TrackSoundfonts {
  let saved: Record<string, unknown> = {};
  let projectScoped = false;
  try {
    // Older clients stored choices against the imported song, before project scoping.
    const scoped = projectId ? localStorage.getItem(projectSoundfontKey(projectId)) : null;
    projectScoped = scoped !== null;
    const value: unknown = JSON.parse(scoped ?? localStorage.getItem(preferenceKey(song)) ?? '{}');
    if (value && typeof value === 'object' && !Array.isArray(value))
      saved = value as Record<string, unknown>;
  } catch {
    /* Storage is optional; corrupt preferences use the defaults. */
  }
  const selected: TrackSoundfonts = {};
  for (const part of song.parts) {
    const available = soundfontsForInstrument(part.instrumentId);
    const id = saved[projectScoped ? partKey(part) : part.partId];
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
  projectId?: string,
): void {
  const choices = Object.fromEntries(
    song.parts.map((part) => [
      projectId ? partKey(part) : part.partId,
      trackSoundfontId(selected[part.partId]),
    ]),
  );
  try {
    localStorage.setItem(projectId ? projectSoundfontKey(projectId) : preferenceKey(song), JSON.stringify(choices));
  } catch {
    /* Playback also works when browser storage is unavailable. */
  }
}
