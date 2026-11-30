import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { compileAlphaTex } from "@local-score/music-generation/exporter";
export { compileAlphaTex } from "@local-score/music-generation/exporter";

/** Write only into a new directory; repeated runs leave previous work intact. */
export async function exportAlphaTexFile(input: string, output: string) {
  return writeScoreBundle(await readFile(input, "utf8"), output);
}

export async function writeScoreBundle(source: string, output: string) {
  const { song, gp, midiBytes, report } = compileAlphaTex(source);
  const directory = resolve(output);
  await mkdir(dirname(directory), { recursive: true });
  await mkdir(directory);
  const json = (filename: string, value: unknown) =>
    writeFile(
      resolve(directory, filename),
      `${JSON.stringify(value, null, 2)}\n`,
    );
  await json("song.json", song);
  await json("meta.json", {
    title: song.title,
    artist: song.artist,
    songId: song.songId,
    revisionId: song.revisionId,
    defaultTrack: song.defaultTrack,
    tracks: song.parts.map(({ partId, name, instrumentId }) => ({
      partId,
      name,
      instrumentId,
    })),
  });
  for (const part of song.parts) await json(`${part.partId}.json`, part);
  await writeFile(resolve(directory, "score.gp"), gp);
  await writeFile(resolve(directory, "score.mid"), midiBytes);
  await writeFile(resolve(directory, "score.atex"), source);
  await json("report.json", report);
  return report;
}
