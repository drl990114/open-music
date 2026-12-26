import type { SongDocument } from "./model/score.ts";
export interface TrackMix { volume: number; muted: boolean; solo: boolean }
import type { PlayerAssets } from "./runtime/assets.ts";
import type { Soundfont, TrackSoundfonts } from "./runtime/protocol.ts";
import type {
  DocumentState,
  ScoreSelection,
  DocumentIdentity,
} from "./document.ts";
/** A single part and a contiguous range of source measures, zero-based inclusive. */
export interface ScoreContextSelection { partId: number; startMeasure: number; endMeasure: number }
export type ScoreTheme = "light" | "dark";
export type ReadonlyDocument<T> = {
  readonly [Key in keyof T]: T[Key] extends object
    ? ReadonlyDocument<T[Key]>
    : T[Key];
};
export interface PlayerOptions {
  scoreView?: "full" | "track";
  /** Nonempty selection for multi-track notation, in any order. Audio is unaffected. */
  visibleTrackIds?: number[];
  theme?: ScoreTheme;
  speed?: number;
  metronome?: boolean;
  countIn?: boolean;
  loop?: [number, number] | null;
  mix?: TrackMix[];
  scale?: number;
  notation?: "tab" | "std";
  follow?: boolean;
  soundfont?: Soundfont;
  trackSoundfonts?: TrackSoundfonts;
}
export interface PlayerState {
  /** Full is multi-track listening mode, even when only one part is visible. */
  scoreView?: "full" | "track";
  /** Actually displayed parts in score order; track mode contains only trackId. */
  visibleTrackIds?: readonly number[];
  diagnostics?: readonly {
    code: string;
    message: string;
    severity: "warning" | "error";
    selection?: ScoreSelection;
  }[];
  /** Stable identity of the loaded source, unchanged by editing. */
  sourceIdentity?: { key: string; legacyKey?: string };
  documentIdentity?: DocumentIdentity;
  editor?: DocumentState;
  contextSelection?: ScoreContextSelection;
  theme: ScoreTheme;
  phase: "empty" | "loading" | "ready" | "playing" | "error" | "destroyed";
  status: string;
  song?: ReadonlyDocument<SongDocument>;
  trackId: number;
  cursor: number;
  duration: number;
  playing: boolean;
  /** Playback was requested and can be cancelled before the first output. */
  starting?: boolean;
  speed: number;
  /** Playback speed after leaving a passage with its own speed. */
  scoreSpeed?: number;
  /** Changes to this passage's speed expire when the loop is cleared or replaced. */
  speedIsLoopOnly?: boolean;
  metronome: boolean;
  countIn: boolean;
  mix: TrackMix[];
  position: {
    cursor: number;
    loopStart: number;
    loopEnd: number;
  };
  scale: number;
  notation: "tab" | "std";
  follow: boolean;
  outputLevel: number;
  lineCount: number;
  soundfont: Soundfont;
  trackSoundfonts: TrackSoundfonts;
}
export interface PlayerEvents {
  state: PlayerState;
  selection: ScoreContextSelection | undefined;
  position: {
    milliseconds: number;
    duration: number;
    outputLevel: number;
  };
  error: Error;
}
/** Optional host recovery envelope. Absent for normal imports. */
export interface ScoreLoadRecovery {
  sourceIdentity?: { key: string; legacyKey?: string };
  documentIdentity?: DocumentIdentity;
  selection?: ScoreSelection;
  documentRevision?: number;
  /** Initial listening view, separate from the score's saved editor selection. */
  trackView?: { scoreView: "track"; trackId: number } | { scoreView: "full"; visibleTrackIds: number[] };
}
export interface ScorePlayer {
  setContextSelection(selection?: ScoreContextSelection): void;
  /** Bounds of the first consecutive performance of the selected measures, in milliseconds. */
  getContextSelectionLoop(): [number, number] | undefined;
  /** Loop a passage at an optional temporary speed. Reveal an explicit target only once playback starts. */
  playContextSelectionLoop(selection?: ScoreContextSelection, speed?: number): Promise<void>;
  /** Restore a previously selected loop at a relative position, optionally resuming without a count-in. */
  restoreContextSelectionLoop(progress: number, resume: boolean): Promise<void>;
  load(song: SongDocument, recovery?: ScoreLoadRecovery): Promise<void>;
  /** Adopt a candidate/history document while retaining compatible track mix and presentation. */
  replaceDocument(song: SongDocument, recovery?: ScoreLoadRecovery): Promise<void>;
  selectTrack(id: number): Promise<void>;
  seek(milliseconds: number): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  /** Silently prepare the current banks and MIDI; never opens or resumes audio output. */
  prepareAudio(): Promise<void>;
  /** Pause and release audio memory, retaining the score and context selection. */
  releaseAudio(): Promise<void>;
  configure(options: PlayerOptions): Promise<void>;
  destroy(): Promise<void>;
  getState(): PlayerState;
  on<Key extends keyof PlayerEvents>(
    type: Key,
    listener: (event: PlayerEvents[Key]) => void,
  ): () => void;
}
export interface ScorePlayerConfiguration {
  readOnly?: boolean;
  /** Set false to disable selecting passages directly on the score. */
  contextSelection?: boolean;
  theme?: ScoreTheme;
  container: HTMLElement;
  scrollContainer?: HTMLElement;
  assets: PlayerAssets;
}
