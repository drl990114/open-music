import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { assembleComposition } from "@local-score/music-generation/notation";
import { writeScoreBundle } from "./exporter.ts";
import type {
  AuthoredComposition,
  GenerationResult,
} from "@local-score/music-generation/types";

const digest = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");
export const jsonText = (value: unknown) =>
  `${JSON.stringify(value, null, 2)}\n`;
export async function atomicJson(path: string, value: unknown) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, jsonText(value), { flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function publishComposition(
  composition: AuthoredComposition,
  output: string,
  quality: GenerationResult["quality"],
): Promise<GenerationResult> {
  const compiled = assembleComposition(
    composition.plan,
    composition.tracks,
    composition.request,
  );
  const directory = resolve(output);
  const inputHash = digest(jsonText({ composition, quality }));
  const result = (files: string[]): GenerationResult => ({
    quality,
    artifactDirectory: directory,
    files,
    durationSeconds: compiled.report.durationSeconds,
    warnings: compiled.report.warnings,
  });
  // A crash after publication but before the graph checkpoint must not cause
  // another generation or overwrite. Verify both the input and every file.
  try {
    await stat(directory);
    const manifest = JSON.parse(
      await readFile(join(directory, "manifest.json"), "utf8"),
    ) as { version: number; inputHash: string; files: Record<string, string> };
    if (manifest.inputHash !== inputHash)
      throw new Error("已有输出目录属于不同的生成内容");
    const requiredFiles = [
      "song.json",
      "meta.json",
      "report.json",
      "score.gp",
      "score.mid",
      "score.atex",
      "composition.json",
      "plan.json",
      "theme-candidates.json",
      "review.json",
      ...compiled.song.parts.map((p) => `${p.partId}.json`),
    ];
    if (
      manifest.version !== 1 ||
      !manifest.files ||
      requiredFiles.some((name) => typeof manifest.files[name] !== "string")
    )
      throw new Error("已有产物完整性校验失败");
    for (const [name, hash] of Object.entries(manifest.files)) {
      if (
        basename(name) !== name ||
        digest(await readFile(join(directory, name))) !== hash
      )
        throw new Error("已有产物完整性校验失败");
    }
    return result([...Object.keys(manifest.files), "manifest.json"]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // ENOENT for a file within an existing directory is not permission to replace it.
    if (
      await stat(directory).then(
        () => true,
        (e) => {
          if (e.code === "ENOENT") return false;
          throw e;
        },
      )
    )
      throw new Error("输出目录已存在且不是完整的可恢复产物");
  }
  await mkdir(dirname(directory), { recursive: true });
  const staging = join(
    dirname(directory),
    `.${basename(directory)}-${randomUUID()}`,
  );
  try {
    await writeScoreBundle(compiled.source, staging);
    await writeFile(join(staging, "composition.json"), jsonText(composition));
    await writeFile(join(staging, "plan.json"), jsonText(composition.plan));
    await writeFile(
      join(staging, "theme-candidates.json"),
      jsonText(composition.candidates),
    );
    await writeFile(
      join(staging, "review.json"),
      jsonText({
        quality,
        listeningVerified: false,
        reviews: composition.reviews,
      }),
    );
    const files: Record<string, string> = {};
    for (const name of (await readdir(staging)).sort())
      files[name] = digest(await readFile(join(staging, name)));
    await writeFile(
      join(staging, "manifest.json"),
      jsonText({ version: 1, inputHash, files }),
    );
    if (
      await stat(directory).then(
        () => true,
        (e) => {
          if (e.code === "ENOENT") return false;
          throw e;
        },
      )
    )
      throw new Error("输出目录已存在，不能覆盖");
    await rename(staging, directory);
    return result([...Object.keys(files), "manifest.json"]);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
