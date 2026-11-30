import {
  MusicRunError,
  type MusicRuns,
  type RunRecord,
  type RunUsage,
} from "@local-score/music-generation/runs";
export { MusicRunError } from "@local-score/music-generation/runs";
export type { RunRecord, RunUsage } from "@local-score/music-generation/runs";
import { modelFingerprint } from "./configuration.ts";
import { randomUUID } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  rm,
  truncate,
  writeFile,
} from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { lock, check } from "proper-lockfile";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import {
  CompositionRequestSchema,
  type GenerationStage,
} from "@local-score/music-generation/types";
import { createCompositionWorkflow } from "@local-score/music-generation/workflow";
import {
  createLanguageModel,
  createSdkCompositionModel,
  readModelSettings,
  type CompositionModel,
  type ModelUsage,
} from "@local-score/music-generation/model";
import { atomicJson, publishComposition } from "./artifacts.ts";

interface ModelRuntime {
  fingerprint: string;
  create: (options: {
    usedCalls: number;
    onAttempt: (stage: GenerationStage) => Promise<void>;
    onUsage: (usage: ModelUsage) => Promise<void>;
  }) => CompositionModel;
}
function configuredRuntime(
  env: Record<string, string | undefined>,
): ModelRuntime {
  const settings = readModelSettings(env);
  const maxCalls = Number(env.MUSIC_AI_MAX_CALLS ?? 256);
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 4096)
    throw new Error("MUSIC_AI_MAX_CALLS 必须在 1–4096 之间");
  return {
    fingerprint: modelFingerprint(settings),
    create: (callbacks) =>
      createSdkCompositionModel({
        ...callbacks,
        maxCalls,
        models: {
          planner: createLanguageModel(settings.planner),
          composer: createLanguageModel(settings.composer),
          reviewer: createLanguageModel(settings.reviewer),
        },
        modes: {
          planner: settings.planner.mode,
          composer: settings.composer.mode,
          reviewer: settings.reviewer.mode,
        },
      }),
  };
}

export class MusicGenerationService implements MusicRuns {
  readonly directory: string;
  private saver: SqliteSaver;
  private resolveModel: () => ModelRuntime;
  private active = new Map<
    string,
    { controller: AbortController; task: Promise<void> }
  >();

  constructor(
    directory: string,
    saver: SqliteSaver,
    resolveModel: () => ModelRuntime,
  ) {
    this.directory = directory;
    this.saver = saver;
    this.resolveModel = resolveModel;
  }

  private runPath(id: string) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
    )
      throw new MusicRunError("任务 ID 无效", 400);
    return join(this.directory, "runs", id);
  }
  private async record(id: string): Promise<RunRecord> {
    try {
      const record = JSON.parse(
        await readFile(join(this.runPath(id), "run.json"), "utf8"),
      ) as RunRecord;
      if (record.version !== 1 || record.id !== id)
        throw new MusicRunError("不支持的任务版本", 409);
      return record;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        throw new MusicRunError("生成任务不存在", 404);
      throw error;
    }
  }
  private async usage(id: string): Promise<RunUsage> {
    const usage: RunUsage = { calls: 0, inputTokens: 0, outputTokens: 0 };
    const lines = await readFile(
      join(this.runPath(id), "usage.jsonl"),
      "utf8",
    ).catch((e) => {
      if (e.code === "ENOENT") return "";
      throw e;
    });
    // Ignore an interrupted final append only; complete records must parse.
    for (const line of lines.split("\n").slice(0, -1)) {
      const entry = JSON.parse(line);
      if (entry.kind === "attempt") usage.calls++;
      else if (entry.kind === "usage") {
        usage.inputTokens += entry.inputTokens;
        usage.outputTokens += entry.outputTokens;
      }
    }
    return usage;
  }
  async get(id: string): Promise<RunRecord & { usage: RunUsage }> {
    const record = await this.record(id);
    if (
      (record.status === "running" || record.status === "created") &&
      !this.active.has(id) &&
      !(await check(this.runPath(id), { stale: 10_000 }))
    )
      record.status = "interrupted";
    return { ...record, usage: await this.usage(id) };
  }
  async create(input: unknown) {
    const request = CompositionRequestSchema.parse(input);
    const runtime = this.resolveModel();
    const id = randomUUID();
    const directory = this.runPath(id);
    await mkdir(directory);
    const now = new Date().toISOString();
    const record: RunRecord = {
      version: 1,
      id,
      request,
      modelFingerprint: runtime.fingerprint,
      status: "created",
      createdAt: now,
      updatedAt: now,
    };
    await atomicJson(join(directory, "run.json"), record);
    await this.launch(record, runtime);
    return this.get(id);
  }
  async resume(id: string) {
    const record = await this.record(id);
    if (record.status === "completed")
      throw new MusicRunError("任务已完成，请创建新任务进行修改", 409);
    const runtime = this.resolveModel();
    if (runtime.fingerprint !== record.modelFingerprint)
      throw new MusicRunError(
        "模型或端点配置已变化，不能沿用此任务；请恢复原配置或创建新任务",
        409,
      );
    await this.launch(record, runtime);
    return this.get(id);
  }
  private async launch(record: RunRecord, runtime: ModelRuntime) {
    const directory = this.runPath(record.id);
    if (this.active.has(record.id))
      throw new MusicRunError("任务正在执行", 409);
    const controller = new AbortController();
    let release: () => Promise<void>;
    try {
      release = await lock(directory, {
        stale: 10_000,
        update: 2000,
        retries: 0,
        onCompromised: (error) => controller.abort(error),
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ELOCKED")
        throw new MusicRunError("任务正在另一个进程中执行", 409);
      throw error;
    }
    try {
      // A process can die during appendFile. Trim only the unfinished record
      // while holding the run lock, before any new event is appended.
      const ledger = join(directory, "usage.jsonl");
      const bytes = await readFile(ledger).catch((error) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (bytes?.length && bytes.at(-1) !== 10)
        await truncate(ledger, bytes.lastIndexOf(10) + 1);
      await rm(join(directory, "cancel.request"), { force: true });
      record.status = "running";
      delete record.error;
      record.updatedAt = new Date().toISOString();
      await atomicJson(join(directory, "run.json"), record);
    } catch (error) {
      await release();
      throw error;
    }
    const task = Promise.resolve().then(() =>
      this.execute(record, runtime, controller, release),
    );
    this.active.set(record.id, { controller, task });
    // Keep background failures handled; wait() still observes the original task.
    void task.catch((error) => {
      console.error(
        `Music run ${record.id}:`,
        error instanceof Error ? error.message : String(error),
      );
    });
  }
  private async execute(
    record: RunRecord,
    runtime: ModelRuntime,
    controller: AbortController,
    release: () => Promise<void>,
  ) {
    const directory = this.runPath(record.id);
    let polling = false;
    const timer = setInterval(async () => {
      if (polling || controller.signal.aborted) return;
      polling = true;
      try {
        await readFile(join(directory, "cancel.request"));
        controller.abort(new Error("用户取消生成"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
          controller.abort(error);
      } finally {
        polling = false;
      }
    }, 200);
    timer.unref();
    const save = async () => {
      record.updatedAt = new Date().toISOString();
      await atomicJson(join(directory, "run.json"), record);
    };
    const log = (event: object) =>
      appendFile(
        join(directory, "usage.jsonl"),
        `${JSON.stringify({ ...event, at: new Date().toISOString() })}\n`,
      );
    try {
      const model = runtime.create({
        usedCalls: (await this.usage(record.id)).calls,
        onAttempt: (stage) => log({ kind: "attempt", stage }),
        onUsage: (usage) => log({ kind: "usage", ...usage }),
      });
      const graph = createCompositionWorkflow({
        model,
        checkpointer: this.saver,
        publish: (composition, quality) =>
          publishComposition(
            composition,
            join(directory, "artifacts"),
            quality,
          ),
        signal: controller.signal,
        onProgress: async (progress) => {
          record.progress = progress;
          await save();
        },
      });
      const config = {
        configurable: { thread_id: record.id },
        signal: controller.signal,
        recursionLimit: 4096,
      };
      const previous = await graph.getState(config);
      const state = await graph.invoke(
        previous.values.request ? null : { request: record.request },
        config,
      );
      if (!state.result) throw new Error("工作流结束但没有完整产物");
      record.result = state.result;
      record.status = "completed";
      await save();
    } catch (error) {
      record.status = controller.signal.aborted ? "cancelled" : "failed";
      record.error = (
        error instanceof Error ? error.message : String(error)
      ).slice(0, 4000);
      await save();
    } finally {
      clearInterval(timer);
      try {
        await release();
      } finally {
        this.active.delete(record.id);
      }
    }
  }
  async wait(id: string) {
    await this.active.get(id)?.task;
    return this.get(id);
  }
  async cancel(id: string) {
    const record = await this.record(id);
    if (record.status === "completed")
      throw new MusicRunError("任务已完成", 409);
    await writeFile(join(this.runPath(id), "cancel.request"), "cancel\n");
    this.active.get(id)?.controller.abort(new Error("用户取消生成"));
    return { id, cancellationRequested: true };
  }
  async artifact(id: string, name: string) {
    const record = await this.record(id);
    if (basename(name) !== name || !record.result?.files.includes(name))
      throw new MusicRunError("产物不存在", 404);
    return readFile(join(this.runPath(id), "artifacts", name));
  }
  async close() {
    for (const active of this.active.values())
      active.controller.abort(new Error("执行器关闭"));
    await Promise.allSettled([...this.active.values()].map((a) => a.task));
    this.saver.db.close();
  }
}

export function defaultMusicDirectory(cwd = process.cwd()) {
  const root = ["apps", "apis", "packages"].includes(
    basename(resolve(cwd, "..")),
  )
    ? resolve(cwd, "../..")
    : cwd;
  return resolve(root, ".cache/music-generation");
}

export async function createMusicGenerationService(
  options: {
    directory?: string;
    resolveModel?: () => ModelRuntime;
    env?: Record<string, string | undefined>;
  } = {},
) {
  const env = options.env ?? process.env;
  const directory = resolve(
    options.directory ?? env.MUSIC_DATA_DIR ?? defaultMusicDirectory(),
  );
  await mkdir(join(directory, "runs"), { recursive: true });
  const saver = SqliteSaver.fromConnString(
    join(directory, "checkpoints.sqlite"),
  );
  saver.db.pragma("journal_mode = WAL");
  saver.db.pragma("busy_timeout = 5000");
  return new MusicGenerationService(
    directory,
    saver,
    options.resolveModel ?? (() => configuredRuntime(env)),
  );
}
