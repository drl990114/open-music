import type { SongDocument } from "../model/score.ts";

/** Visibility is a projection choice, never a document or performance edit. */
export function visibleTrackIds(
  song: SongDocument,
  requested?: readonly number[],
): number[] {
  const all = song.parts.map((part) => part.partId);
  if (requested === undefined) return all;
  if (
    !Array.isArray(requested) ||
    requested.length === 0 ||
    new Set(requested).size !== requested.length ||
    [...requested].some((id) => !Number.isInteger(id) || !all.includes(id))
  )
    throw new Error("可见音轨须选择至少一条有效音轨，且不可重复");
  return all.filter((id) => requested.includes(id));
}
