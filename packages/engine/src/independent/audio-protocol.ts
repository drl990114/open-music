import type { PerformanceDocumentUpdate } from "./performance-document.ts";
import type { Soundfont, TrackSoundfonts } from "../runtime/protocol.ts";
import type { PerformanceTimeline } from "./performance.ts";
export interface IndependentMix {
  volume: number;
  muted: boolean;
  solo: boolean;
}
export interface AudioConfiguration {
  soundfont: Soundfont;
  trackSoundfonts: TrackSoundfonts;
  mix: IndependentMix[];
  countSamples: string[];
  soundfontCache: "active" | "all";
  soundfontCacheBytes: number;
}
export interface PlaybackRequest {
  position: number;
  speed: number;
  loop: [number, number] | null;
  metronome: boolean;
  countIn: boolean;
  sampleRate: number;
}
export function validatePlaybackLoop(loop: PlaybackRequest["loop"] | undefined, duration: number) {
  if (loop && (
    !Number.isFinite(loop[0]) || !Number.isFinite(loop[1]) ||
    loop[0] < 0 || loop[1] <= loop[0] || loop[1] > duration
  )) throw new Error("循环时间无效");
}
export type AudioRequest =
  | ({ type: "compile" } & PerformanceDocumentUpdate)
  | { type: "prepare"; configuration: AudioConfiguration; sampleRate: number }
  | { type: "start"; playback: PlaybackRequest }
  | { type: "render"; frames: number }
  | { type: "stop" | "release" };
export interface PcmChunk {
  left: Float32Array;
  right: Float32Array;
  finished: boolean;
  songPosition: number;
  countInMilliseconds: number;
}
export type CompileReply =
  | {
      type: "compiled";
      session: number;
      revision: number;
      plan: PerformanceTimeline;
    }
  | { type: "snapshotRequired" };
export type AudioResponse = CompileReply | PcmChunk | null;
export interface AudioEnvelope {
  id: number;
  request: AudioRequest;
}
export interface AudioReply {
  id: number;
  result?: AudioResponse;
  error?: string;
}
