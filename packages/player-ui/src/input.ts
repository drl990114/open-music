import { createWelcomeScore } from "@local-score/engine/welcome-score";
import { localSnapshots } from "./catalog";
export { validateSong, loadFile } from "@local-score/importers";
export { localSnapshots } from "./catalog";

export async function loadSnapshot(id: string = localSnapshots[0].id) {
  // Older player links and host integrations used the archived score slugs.
  if (id !== localSnapshots[0].id && id !== "watertower-last-train" && id !== "stairwell-dust")
    throw new Error("未找到这份本地曲谱");
  return createWelcomeScore();
}
