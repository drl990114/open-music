import { constants } from "node:fs";
import { copyFile, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import manifest from "../../../package.json" with { type: "json" };

export const version = manifest.version;

interface CliRuntime {
  runtime: "source" | "desktop";
  skillPath: () => string | Promise<string>;
  defaultDataDirectory?: string;
}

const commandUsage = {
  doctor: "[--json]",
  "skill-path": "",
  styles: "",
  instructions: "<plan|themes|select|compose|review|repair> [--style rock]",
  "request-schema": "",
  generate: "--request brief.json [--data-dir directory]",
  status: "<run-id> [--data-dir directory]",
  cancel: "<run-id> [--data-dir directory]",
  resume: "<run-id> [--data-dir directory]",
  validate: "--input composition.json",
  "validate-fragment": "--plan plan.json --input fragment.json [--theme]",
  context: "--input composition.json --stage compose|review --phrase id [--track id]",
  assemble: "--input composition.json --output <new-directory>",
  "check-revision": "--before old.atex --after new.atex --scope scope.json",
  export: "--input song.json --format json|gp|midi --output <new-file>",
};

export const help = [
  "OpenMusic CLI",
  "  openmusic --version",
  ...Object.entries(commandUsage).map(([command, usage]) => `  openmusic ${command} ${usage}`.trimEnd()),
  "",
  "generate/resume run in the foreground; Ctrl-C cancels while retaining checkpoints.",
  "instructions/validate/assemble/check-revision/export do not require a model API.",
  'scope.json: [{"partId":0,"startBar":1,"endBar":8}] (inclusive, 1-based bars).',
].join("\n");

export async function runOpenMusicCli(argv: string[], context: CliRuntime) {
  const [command, ...args] = argv;
  if (!command || argv.includes("--help") || argv.includes("-h")) {
    console.log(help);
    return;
  }
  if (command === "--version" || command === "-v") {
    parseArgs({ args, options: {} });
    console.log(version);
    return;
  }
  if (command === "doctor") {
    parseArgs({ args, options: { json: { type: "boolean" } } });
    console.log(JSON.stringify({
      name: manifest.name,
      version,
      apiVersion: 1,
      runtime: context.runtime,
      commands: Object.keys(commandUsage),
      skillPath: await context.skillPath(),
    }));
    return;
  }
  if (command === "skill-path") {
    parseArgs({ args, options: {} });
    console.log(await context.skillPath());
    return;
  }
  if (command === "export") {
    const { values } = parseArgs({ args, options: {
      input: { type: "string" }, output: { type: "string" }, format: { type: "string" },
    } });
    const { input, format } = values;
    if (!input || !values.output || (format !== "json" && format !== "gp" && format !== "midi" && format !== "mid"))
      throw new Error("用法：openmusic export --input song.json --format json|gp|midi --output <new-file>");
    const { exportScore } = await import("@local-score/score-tools/exporter");
    const result = exportScore(JSON.parse(await readFile(input, "utf8")), { format });
    const output = resolve(values.output);
    const temporary = join(dirname(output), `.openmusic-export-${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, result.bytes, { flag: "wx" });
      await copyFile(temporary, output, constants.COPYFILE_EXCL);
    } finally {
      await rm(temporary, { force: true });
    }
    console.log(JSON.stringify({ output, bytes: result.bytes.byteLength, warnings: result.warnings }));
    return;
  }
  const { runScoreCommand } = await import("./score-commands.ts");
  await runScoreCommand(argv, context.defaultDataDirectory);
}

export function reportCliError(error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
