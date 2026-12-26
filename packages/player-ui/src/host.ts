import type {
  ScorePlayer,
  SongDocument,
  ScoreLoadRecovery,
} from "@local-score/engine";
import type { TrackPreferences } from "./track-preferences";

export interface PlayerHostControls {
  load(input: SongDocument | File, recovery?: ScoreLoadRecovery): Promise<void>;
  loadSample(id: string): Promise<void>;
  newScore(): Promise<void>;
}

export interface PlayerRecordingPlayback {
  /** Position and duration are measured in milliseconds on the recording timeline. */
  getState(): {
    available: boolean;
    mode: "recording" | "score";
    playing: boolean;
    /** A user-initiated request, distinct from resolving recording metadata. */
    starting?: boolean;
    loading: boolean;
    position: number;
    duration: number;
  };
  subscribe(listener: () => void): () => void;
  select(mode: "recording" | "score"): void;
  play(): Promise<void>;
  pause(): void;
  seek(milliseconds: number): Promise<void>;
}

/** Optional platform services. The browser keeps its existing file-loading behavior. */
export interface PlayerHost {
  initialSong?: SongDocument;
  /** A host with its own library waits until the user opens a score. */
  deferInitialLoad?: boolean;
  managesPersistence?: boolean;
  trackPreferences?: TrackPreferences;
  /** Unmodified character keys on a focused score with a selected passage. */
  onScoreShortcut?(key: string): boolean;
  /** The transport cancelled an outstanding score playback request. */
  onPlaybackCancel?(): void;
  recording?: PlayerRecordingPlayback;
  mountRecordingView?(container: HTMLElement): void;
  beforeLoad?(): Promise<void>;
  pickFile?(): Promise<File | undefined>;
  exportSong?(song: SongDocument): Promise<void>;
  openLibrary?(): Promise<void>;
  onReady?(player: ScorePlayer, controls: PlayerHostControls): void;
  onError?(error: unknown): void;
}
