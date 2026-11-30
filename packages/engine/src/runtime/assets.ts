import type { Soundfont, TrackSoundfont } from "./protocol.ts";

export interface PlayerAssets {
  fontUrl?: string;
  soundfontCache?: "all" | "active";
  soundfontCacheBytes?: number;
  samples: { counts: string[] };
  soundfont: Soundfont;
  playbackWorklet: string;
  createNotationWorker?: () => Worker;
  createPerformanceWorker?: () => Worker;
}
export function validateSoundfont(font: Soundfont): void {
  if (!font.name?.trim() || !font.sf2Url?.trim() || !Number.isFinite(font.gain) || font.gain < 0)
    throw new Error("音源名称、地址或增益无效");
}
export function resolveSoundfont(font: Soundfont, base: string): Soundfont {
  validateSoundfont(font);
  return { ...font, sf2Url: new URL(font.sf2Url, base).href };
}
export function validateTrackSoundfont(font: TrackSoundfont): void {
  validateSoundfont(font);
  if (![font.bank, font.program].every((value) => Number.isInteger(value) && value >= 0 && value <= 127))
    throw new Error("音轨音源的 bank 和 program 须为 0–127 的整数");
}
