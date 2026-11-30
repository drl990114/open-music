import { createHash } from "node:crypto";
import type {
  ModelRole,
  ModelSettings,
} from "@local-score/music-generation/model";

/** Keys never enter checkpoints; rotating a key does not invalidate a run. */
export function modelFingerprint(settings: Record<ModelRole, ModelSettings>) {
  const safe = Object.fromEntries(
    Object.entries(settings).map(
      ([role, { provider, model, baseURL, mode }]) => [
        role,
        { provider, model, baseURL, mode },
      ],
    ),
  );
  return createHash("sha256").update(JSON.stringify(safe)).digest("hex");
}
