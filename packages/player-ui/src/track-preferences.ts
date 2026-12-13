import type { PlayerState, ScoreLoadRecovery, TrackMix } from "@local-score/engine";

type Song = NonNullable<PlayerState["song"]>;
type View = NonNullable<ScoreLoadRecovery["trackView"]>;
interface Saved {
  mode?: View["scoreView"];
  single?: string;
  multiple?: string[];
  mix?: Record<string, Partial<TrackMix>>;
}

const storageKey = (projectId: string) => "openmusic.track-preferences.v1." + projectId;
export const projectSoundfontKey = (projectId: string) => "openmusic.track-soundfonts.v1." + projectId;
// Part order can change between revisions and a new arrangement may reuse IDs.
export const partKey = (part: Song["parts"][number]) => part.partId + ":" + part.instrumentId;

export function clearTrackPreferences(projectId: string) {
  try {
    localStorage.removeItem(storageKey(projectId));
    localStorage.removeItem(projectSoundfontKey(projectId));
  } catch { /* Optional local preference. */ }
}

/** One instance per player. Only explicit track-menu actions update preferences. */
export class TrackPreferences {
  private saved: Saved = {};

  constructor(readonly projectId: string, readonly preview = false) {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey(projectId)) ?? "null");
      if (value && typeof value === "object" && !Array.isArray(value)) this.saved = value;
    } catch { /* An unreadable cache must never prevent opening a score. */ }
  }

  private save() {
    if (this.preview) return;
    try {
      localStorage.setItem(storageKey(this.projectId), JSON.stringify(this.saved));
    } catch { /* Keep this session's choices even with storage disabled. */ }
  }

  view(song: Song, mode = this.saved.mode): View | undefined {
    if (mode === "track") {
      const part = song.parts.find(part => partKey(part) === this.saved.single);
      if (part) return { scoreView: "track", trackId: part.partId };
    }
    if (mode === "full" && Array.isArray(this.saved.multiple)) {
      const selected = new Set(this.saved.multiple);
      const ids = song.parts.filter(part => selected.has(partKey(part))).map(part => part.partId);
      if (ids.length) return { scoreView: "full", visibleTrackIds: ids };
    }
  }

  rememberView({ song, scoreView, trackId, visibleTrackIds }: PlayerState) {
    if (!song) return;
    if (scoreView === "track") {
      const part = song.parts.find(part => part.partId === trackId);
      if (!part) return;
      this.saved.single = partKey(part);
    } else if (scoreView === "full" && visibleTrackIds?.length) {
      const visible = new Set(visibleTrackIds);
      this.saved.multiple = song.parts.filter(part => visible.has(part.partId)).map(partKey);
    } else return;
    this.saved.mode = scoreView;
    this.save();
  }

  mix({ song, mix }: PlayerState): TrackMix[] | undefined {
    if (!song || !this.saved.mix || mix.length !== song.parts.length) return;
    return mix.map((track, index) => {
      const saved = this.saved.mix?.[partKey(song.parts[index])];
      const volume = saved?.volume;
      return {
        muted: typeof saved?.muted === "boolean" ? saved.muted : track.muted,
        solo: typeof saved?.solo === "boolean" ? saved.solo : track.solo,
        volume: typeof volume === "number" && volume >= 0 && volume <= 127 ? volume : track.volume,
      };
    });
  }

  rememberMix({ song, mix }: PlayerState, next: TrackMix[]) {
    if (!song || next.length !== song.parts.length) return;
    const overrides: Saved["mix"] = {};
    song.parts.forEach((part, index) => {
      const key = partKey(part);
      const { muted, solo, volume } = next[index];
      // Automatic focus gains and authored volumes should keep following the score.
      const manual = volume !== mix[index]?.volume ? volume : this.saved.mix?.[key]?.volume;
      if (muted || solo || manual !== undefined) overrides[key] = { muted, solo, volume: manual };
    });
    this.saved.mix = overrides;
    this.save();
  }
}
