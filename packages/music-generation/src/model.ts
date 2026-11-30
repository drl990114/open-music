import {
  generateText,
  Output,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  type LanguageModel,
} from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";
import { getStageInstructions } from "./prompts.ts";
import type { GenerationStage } from "./schema.ts";
import { structuredOutputSchema } from "./structured-output.ts";

export type ModelRole = "planner" | "composer" | "reviewer";
export interface GenerationCall<T> {
  stage: GenerationStage;
  /** Host instructions for constrained score edits; never executable model code. */
  instructions?: string;
  schema: z.ZodType<T>;
  context: unknown;
  signal?: AbortSignal;
  validate?: (value: T) => void;
}
export interface CompositionModel {
  generate<T>(call: GenerationCall<T>): Promise<T>;
}
export interface ModelUsage {
  stage: GenerationStage;
  inputTokens: number;
  outputTokens: number;
}
export interface ModelSettings {
  provider: "openai" | "anthropic" | "google" | "openai-compatible";
  model: string;
  apiKey?: string;
  baseURL?: string;
  mode: "schema" | "json";
}

const roleFor = (stage: GenerationStage): ModelRole =>
  stage === "review" || stage === "select"
    ? "reviewer"
    : stage === "plan"
      ? "planner"
      : "composer";

export function createLanguageModel(
  config: ModelSettings,
  fetch?: typeof globalThis.fetch,
): LanguageModel {
  const options = { apiKey: config.apiKey, baseURL: config.baseURL, fetch };
  switch (config.provider) {
    case "openai":
      return createOpenAI(options)(config.model);
    case "anthropic":
      return createAnthropic(options)(config.model);
    case "google":
      return createGoogleGenerativeAI(options)(config.model);
    case "openai-compatible":
      if (!config.baseURL)
        throw new Error("OpenAI 兼容端点需要 MUSIC_AI_BASE_URL");
      return createOpenAICompatible({
        ...options,
        name: "music-compatible",
        baseURL: config.baseURL,
        supportsStructuredOutputs: config.mode === "schema",
      })(config.model);
  }
}

export function readModelSettings(
  env: Record<string, string | undefined>,
): Record<ModelRole, ModelSettings> {
  const read = (role: ModelRole): ModelSettings => {
    const prefix = `MUSIC_AI_${role.toUpperCase()}_`;
    const value = (key: string) => env[prefix + key] ?? env["MUSIC_AI_" + key];
    const provider = value("PROVIDER") ?? "openai";
    if (
      !["openai", "anthropic", "google", "openai-compatible"].includes(provider)
    )
      throw new Error("不支持的 MUSIC_AI_PROVIDER");
    const model = value("MODEL");
    if (!model?.trim())
      throw new Error(
        "请配置 MUSIC_AI_MODEL；无 API 模式使用 music instructions / assemble",
      );
    const mode = value("OUTPUT_MODE") ?? "schema";
    if (mode !== "schema" && mode !== "json")
      throw new Error("MUSIC_AI_OUTPUT_MODE 必须是 schema 或 json");
    const config: ModelSettings = {
      provider: provider as ModelSettings["provider"],
      model,
      mode,
      apiKey:
        value("API_KEY") ??
        env[
          provider === "anthropic"
            ? "ANTHROPIC_API_KEY"
            : provider === "google"
              ? "GOOGLE_GENERATIVE_AI_API_KEY"
              : "OPENAI_API_KEY"
        ],
      baseURL: value("BASE_URL"),
    };
    if (provider === "openai-compatible" && !config.baseURL)
      throw new Error("OpenAI 兼容端点需要 MUSIC_AI_BASE_URL");
    if (provider !== "openai-compatible" && !config.apiKey)
      throw new Error(`请配置 ${role} 的模型 API key`);
    return config;
  };
  return {
    planner: read("planner"),
    composer: read("composer"),
    reviewer: read("reviewer"),
  };
}

export function createSdkCompositionModel(options: {
  models: Record<ModelRole, LanguageModel>;
  modes?: Partial<Record<ModelRole, ModelSettings["mode"]>>;
  maxCalls?: number;
  maxAttempts?: number;
  maxOutputTokens?: number;
  usedCalls?: number;
  timeoutMs?: number;
  onAttempt?: (stage: GenerationStage) => Promise<void>;
  onUsage?: (usage: ModelUsage) => Promise<void>;
}): CompositionModel {
  let calls = options.usedCalls ?? 0;
  return {
    async generate<T>(call: GenerationCall<T>): Promise<T> {
      const role = roleFor(call.stage);
      let feedback = "";
      // At most three outputs: initial attempt + two syntax/semantic repairs.
      // Each loop attempt is one HTTP request, counted before dispatch.
      // Transport failures require explicit resume; never multiply billing
      // behind the user's call budget through SDK-internal HTTP retries.
      const maxAttempts = options.maxAttempts ?? 3;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        call.signal?.throwIfAborted();
        if (++calls > (options.maxCalls ?? 256))
          throw new Error("模型调用预算已用尽");
        await options.onAttempt?.(call.stage);
        const signal = AbortSignal.any([
          AbortSignal.timeout(options.timeoutMs ?? 180_000),
          ...(call.signal ? [call.signal] : []),
        ]);
        const jsonMode = options.modes?.[role] === "json";
        let value: T;
        try {
          const result = await generateText({
            model: options.models[role],
            system: call.instructions ?? getStageInstructions(call.stage).instructions,
            prompt: JSON.stringify({
              context: call.context,
              ...(jsonMode
                ? { outputSchema: z.toJSONSchema(call.schema) }
                : {}),
              ...(feedback ? { correction: feedback } : {}),
            }),
            ...(jsonMode
              ? {}
              : { output: Output.object({ schema: structuredOutputSchema(call.schema) }) }),
            abortSignal: signal,
            maxRetries: 0,
            maxOutputTokens: options.maxOutputTokens ?? 16384,
          });
          await options.onUsage?.({
            stage: call.stage,
            inputTokens: result.totalUsage.inputTokens ?? 0,
            outputTokens: result.totalUsage.outputTokens ?? 0,
          });
          try {
            value = call.schema.parse(
              jsonMode
                ? JSON.parse(
                    result.text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""),
                  )
                : result.output,
            );
            call.validate?.(value);
          } catch (error) {
            feedback = error instanceof Error ? error.message : String(error);
            if (attempt === maxAttempts - 1)
              throw new Error(`结构或曲谱校验失败: ${feedback}`);
            continue;
          }
        } catch (error) {
          call.signal?.throwIfAborted();
          if (NoObjectGeneratedError.isInstance(error))
            await options.onUsage?.({
              stage: call.stage,
              inputTokens: error.usage?.inputTokens ?? 0,
              outputTokens: error.usage?.outputTokens ?? 0,
            });
          if (
            attempt < maxAttempts - 1 &&
            (NoObjectGeneratedError.isInstance(error) ||
              NoOutputGeneratedError.isInstance(error))
          ) {
            feedback = error.message;
            continue;
          }
          throw error;
        }
        return value;
      }
      throw new Error("模型生成未完成");
    },
  };
}
