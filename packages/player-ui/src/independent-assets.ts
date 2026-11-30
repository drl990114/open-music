import type { PlayerAssets } from "@local-score/engine";
import { defaultSoundfont } from "./soundfonts";

/** Candidate sessions require the independent PCM worklet entry, supplied by
 * the host bundler. This manifest contains no archived binary/sample locations. */
export function createIndependentPlayerAssets(
  playbackWorklet: string,
): PlayerAssets {
  return {
    fontUrl: "/assets/Bravura.woff2",
    playbackWorklet,
    soundfontCacheBytes: 256 * 1024 * 1024,
    soundfont: { ...defaultSoundfont },
    samples: {
      counts: Array.from(
        { length: 8 },
        (_, i) => `/audio/count-in/${i + 1}.wav`,
      ),
    },
  };
}
