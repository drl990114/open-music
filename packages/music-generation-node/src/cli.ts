import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  AuthoredCompositionSchema,
  BlueprintSchema,
  TrackDraftSchema,
  CompositionRequestSchema,
  stages,
  type GenerationStage,
} from "@local-score/music-generation/types";
import { getStageInstructions } from "@local-score/music-generation/prompts";
import { MUSIC_STYLES, BAND_INSTRUMENTS, DEFAULT_BAND_INSTRUMENTS, isMusicStyleId } from "@local-score/music-generation/presets";
import {
  assembleComposition,
  assertRevisionScope,
  validateFragment,
} from "@local-score/music-generation/notation";
import { compileAlphaTex } from "./exporter.ts";
import { publishComposition } from "./artifacts.ts";
import { createMusicGenerationService } from "./service.ts";
import {
  compositionContext,
  reviewContext,
} from "@local-score/music-generation/workflow";

export const help = `Music generation (Node 24)
  node packages/music-generation-node/src/cli.ts <command> [options]

  styles
  instructions <plan|themes|select|compose|review|repair> [--style rock]
  request-schema
  generate --request brief.json [--data-dir directory]
  status <run-id> [--data-dir directory]
  cancel <run-id> [--data-dir directory]
  resume <run-id> [--data-dir directory]
  validate --input composition.json
  validate-fragment --plan plan.json --input fragment.json [--theme]
  context --input composition.json --stage compose --track lead --phrase verse
  context --input composition.json --stage review --phrase verse
  assemble --input composition.json --output <new-directory>
  check-revision --before old.atex --after new.atex --scope scope.json

generate/resume run in the foreground; Ctrl-C cancels while retaining checkpoints.
instructions/validate/assemble/check-revision do not require a model API.
scope.json: [{"partId":0,"startBar":1,"endBar":8}] (inclusive, 1-based bars).
`;

async function json(path: string) {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}
function required(value: string | undefined, option: string) {
  if (!value) throw new Error(`缺少 ${option}；使用 --help 查看命令`);
  return value;
}

export async function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      request: { type: "string" },
      input: { type: "string" },
      output: { type: "string" },
      "data-dir": { type: "string" },
      before: { type: "string" },
      after: { type: "string" },
      scope: { type: "string" },
      plan: { type: "string" },
      theme: { type: "boolean" },
      stage: { type: "string" },
      style: { type: "string" },
      track: { type: "string" },
      phrase: { type: "string" },
    },
  });
  const [command, argument] = positionals;
  if (values.help || !command) {
    console.log(help);
    return;
  }
  if (positionals.length > 2) throw new Error("命令包含多余的位置参数");
  if (values.style !== undefined && !isMusicStyleId(values.style))
    throw new Error("未知音乐风格；使用 styles 查看可用风格");
  if (command === "styles") {
    console.log(JSON.stringify({ styles: MUSIC_STYLES, instruments: BAND_INSTRUMENTS, defaultInstruments: DEFAULT_BAND_INSTRUMENTS }, null, 2));
    return;
  }
  if (command === "instructions") {
    if (!stages.includes(argument as GenerationStage))
      throw new Error(`指定阶段: ${stages.join(", ")}`);
    console.log(
      JSON.stringify(
        getStageInstructions(argument as GenerationStage, values.style),
        null,
        2,
      ),
    );
    return;
  }
  if (command === "request-schema") {
    console.log(
      JSON.stringify(
        {
          request: z.toJSONSchema(CompositionRequestSchema),
          composition: z.toJSONSchema(AuthoredCompositionSchema),
        },
        null,
        2,
      ),
    );
    return;
  }
  if (command === "context") {
    const composition = AuthoredCompositionSchema.parse(
      await json(required(values.input, "--input")),
    );
    const phraseId = required(values.phrase, "--phrase");
    if (!composition.plan.phrases.some((p) => p.id === phraseId))
      throw new Error("未知乐句");
    const state = {
      request: composition.request,
      plan: composition.plan,
      drafts: composition.tracks,
    };
    let context;
    if (values.stage === "compose") {
      const trackId = required(values.track, "--track");
      if (!composition.plan.tracks.some((t) => t.id === trackId))
        throw new Error("未知声部");
      context = compositionContext(state, { trackId, phraseId });
    } else if (values.stage === "review") {
      context = reviewContext({
        ...state,
        round: 0,
        reviews: [],
        reviewIndex: composition.plan.phrases.findIndex(
          (p) => p.id === phraseId,
        ),
      });
    } else throw new Error("context --stage 必须为 compose 或 review");
    console.log(JSON.stringify(context, null, 2));
    return;
  }
  if (command === "validate" || command === "assemble") {
    const composition = AuthoredCompositionSchema.parse(
      await json(required(values.input, "--input")),
    );
    const { report } = assembleComposition(
      composition.plan,
      composition.tracks,
      composition.request,
    );
    if (command === "validate") console.log(JSON.stringify(report, null, 2));
    else {
      // Offline mode has no trusted automatic reviewer. Preserve author reviews
      // but never label an unreviewed manual bundle aesthetically accepted.
      console.log(
        JSON.stringify(
          await publishComposition(
            composition,
            required(values.output, "--output"),
            "needs_review",
          ),
          null,
          2,
        ),
      );
    }
    return;
  }
  if (command === "validate-fragment") {
    const plan = BlueprintSchema.parse(
      await json(required(values.plan, "--plan")),
    );
    const fragment = TrackDraftSchema.parse(
      await json(required(values.input, "--input")),
    );
    const part = validateFragment(plan, fragment, values.theme);
    console.log(
      JSON.stringify({
        valid: true,
        trackId: fragment.trackId,
        phraseId: fragment.phraseId,
        measures: part.measures.length,
      }),
    );
    return;
  }
  if (command === "check-revision") {
    const [before, after, scope] = await Promise.all([
      readFile(required(values.before, "--before"), "utf8"),
      readFile(required(values.after, "--after"), "utf8"),
      json(required(values.scope, "--scope")),
    ]);
    const ranges = z
      .array(
        z.object({
          partId: z.number().int(),
          startBar: z.number().int().positive(),
          endBar: z.number().int().positive(),
        }),
      )
      .min(1)
      .parse(scope);
    assertRevisionScope(
      compileAlphaTex(before).song,
      compileAlphaTex(after).song,
      ranges,
    );
    console.log(JSON.stringify({ unchangedOutsideScope: true }));
    return;
  }
  if (!["generate", "resume", "status", "cancel"].includes(command))
    throw new Error(`未知命令 ${command}`);
  const service = await createMusicGenerationService({
    directory: values["data-dir"],
  });
  let id: string | undefined;
  const interrupt = () => {
    if (id) void service.cancel(id).catch(() => {});
  };
  try {
    if (command === "status") {
      console.log(
        JSON.stringify(
          await service.get(required(argument, "run-id")),
          null,
          2,
        ),
      );
      return;
    }
    if (command === "cancel") {
      console.log(
        JSON.stringify(
          await service.cancel(required(argument, "run-id")),
          null,
          2,
        ),
      );
      return;
    }
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", interrupt);
    const record =
      command === "generate"
        ? await service.create(
            await json(required(values.request, "--request")),
          )
        : await service.resume(required(argument, "run-id"));
    id = record.id;
    console.error(`run ${id}`);
    let previous = "";
    let reading = false;
    const progress = setInterval(async () => {
      if (reading) return;
      reading = true;
      try {
        const current = await service.get(id!);
        const next = JSON.stringify(current.progress);
        if (next && next !== previous) {
          console.error(next);
          previous = next;
        }
      } catch {
        /* The final wait reports any task/storage error. */
      } finally {
        reading = false;
      }
    }, 500);
    try {
      const result = await service.wait(id);
      console.log(JSON.stringify(result, null, 2));
      if (result.status !== "completed")
        process.exitCode = result.status === "cancelled" ? 130 : 1;
    } finally {
      clearInterval(progress);
    }
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    await service.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
