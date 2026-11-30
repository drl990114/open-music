import type { RawPart, SongDocument } from "@local-score/engine/model";
import { validateSong } from "@local-score/importers";
export { validateSong, loadFile } from "@local-score/importers";
import { localSnapshots } from "./catalog";
export { localSnapshots } from "./catalog";
export async function loadSnapshot(
  id: string = localSnapshots[0].id,
): Promise<SongDocument> {
  const snapshot = localSnapshots.find((snapshot) => snapshot.id === id);
  if (!snapshot) throw new Error("未找到这份本地曲谱");
  const response = await fetch(`${snapshot.directory}/meta.json`);
  if (!response.ok)
    throw new Error(
      "缺少本地曲谱归档，请恢复 public/sample 目录并运行 npm run verify",
    );
  const meta = await response.json();
  if (
    meta.songId !== snapshot.songId ||
    meta.revisionId !== snapshot.revisionId ||
    !Array.isArray(meta.tracks)
  )
    throw new Error("本地曲谱归档与指定修订不符");
  const parts = await Promise.all(
    meta.tracks.map(async (track: { partId: number }) => {
      if (!Number.isSafeInteger(track.partId) || track.partId < 0)
        throw new Error("本地音轨编号无效");
      const response = await fetch(
        `${snapshot.directory}/${track.partId}.json`,
      );
      if (!response.ok) throw new Error(`缺少音轨 ${track.partId} 的本地文件`);
      const part = (await response.json()) as RawPart;
      if (part.partId !== track.partId)
        throw new Error("本地音轨与归档目录不符");
      return part;
    }),
  );
  return validateSong({
    ...meta,
    parts,
    source: "snapshot",
  });
}
