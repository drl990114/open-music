import { modelFingerprint } from "../packages/music-generation-node/src/configuration";
import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import { stageSchemas } from "../packages/music-generation/src/prompts";
import { AiEditOperationsSchema } from "../packages/score-tools/src/edits";
import {
  createLanguageModel,
  createSdkCompositionModel,
  readModelSettings,
  type ModelSettings,
} from "../packages/music-generation/src/model";

const schema = z.object({ value: z.number().positive() });
const output = (text: string) => ({
  content: [{ type: "text" as const, text }],
  finishReason: { unified: "stop" as const, raw: "stop" },
  usage: {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 5, text: 5, reasoning: 0 },
  },
  warnings: [],
});

function assertStrictSchema(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach(assertStrictSchema);
    return;
  }
  const node = value as Record<string, unknown>;
  expect(node).not.toHaveProperty("oneOf");
  expect(node).not.toHaveProperty("discriminator");
  expect(node).not.toHaveProperty("prefixItems");
  expect(node).not.toHaveProperty("additionalItems");
  expect(Array.isArray(node.items)).toBe(false);
  if (node.type === "object") {
    expect(node.additionalProperties).toBe(false);
    expect(node.required).toEqual(Object.keys(node.properties as object));
  }
  Object.values(node).forEach(assertStrictSchema);
}

function nativeOutput(value: unknown) {
  const transport = vi.fn<typeof fetch>(async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    expect(request.text.format.type).toBe("json_schema");
    expect(request.text.format.strict).toBe(true);
    expect(request.text.format.schema.type).toBe("object");
    assertStrictSchema(request.text.format.schema);
    return Response.json({
      id: "resp-fixture", object: "response", created_at: 1,
      model: "fixture", status: "completed",
      output: [{ id: "msg-fixture", type: "message", role: "assistant", status: "completed",
        content: [{ type: "output_text", text: JSON.stringify(value), annotations: [] }] }],
      usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
    });
  });
  const model = createLanguageModel({ provider: "openai", model: "fixture", apiKey: "test-key", mode: "schema" }, transport);
  return { transport, adapter: createSdkCompositionModel({ models: { planner: model, composer: model, reviewer: model } }) };
}

const fragment = { trackId: "piano", phraseId: "a", bars: ["C4.4 E4.4 G4.4 C5.4"] };
const nativeFixtures = {
  plan: {
    title: "Study", key: "C major", concept: "A short piano theme",
    tracks: [{ id: "piano", name: "Piano", instrumentId: 0, tuning: null, range: [48, 84], role: "melody", dependsOn: [] }],
    phrases: [{ id: "a", section: "A", bars: [{ signature: [4, 4], bpm: 120, harmony: "C" }],
      intent: "theme", transition: "resolve", groove: "steady", energy: 0.5, roles: [{ trackId: "piano", instruction: "play theme" }] }],
  },
  themes: { candidates: ["first", "second"].map(id => ({ id, intent: "theme", fragment })) },
  select: { candidateId: "first", reason: "clear contour", development: [{ phraseId: "a", treatment: "state theme" }] },
  compose: fragment,
  review: { summary: "No issues", issues: [] },
  repair: fragment,
};

describe("Vercel AI SDK composition adapter", () => {
  it.each(Object.keys(stageSchemas) as (keyof typeof stageSchemas)[])(
    "sends supported strict OpenAI schemas for the actual %s stage",
    async stage => {
      const value = nativeFixtures[stage];
      const { adapter, transport } = nativeOutput(value);
      expect(await adapter.generate({ stage, schema: stageSchemas[stage] as z.ZodType<unknown>, context: {} })).toEqual(value);
      expect(transport).toHaveBeenCalledTimes(1);
      if (stage === "plan") {
        const sent = JSON.parse(String(transport.mock.calls[0][1]?.body)).text.format.schema;
        expect(sent.properties.tracks.items.properties.range).toMatchObject({ type: "array", items: { type: "integer", minimum: 0, maximum: 127 }, minItems: 2, maxItems: 2 });
        expect(sent.properties.phrases.items.properties.bars.items.properties.signature.items.anyOf).toHaveLength(2);
      }
    },
  );

  it("sends discriminated edit operations as anyOf and accepts a valid title edit", async () => {
    const value = { operations: [{ type: "setTitle", value: "Evening study" }] };
    const { adapter, transport } = nativeOutput(value);
    expect(await adapter.generate({ stage: "repair", schema: AiEditOperationsSchema, context: {} })).toEqual(value);
    const sent = JSON.parse(String(transport.mock.calls[0][1]?.body)).text.format.schema;
    expect(sent.properties.operations.items.anyOf).toHaveLength(AiEditOperationsSchema.shape.operations.element.options.length);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("still rejects overlapping exclusive branches with the original Zod validator", async () => {
    const exclusive = z.object({ operation: z.xor([
      z.object({ value: z.number() }).strict(),
      z.object({ value: z.number().min(0) }).strict(),
    ]) }).strict();
    const value = { operation: { value: 1 } };
    expect(exclusive.safeParse(value).success).toBe(false);
    const { adapter, transport } = nativeOutput(value);
    await expect(adapter.generate({ stage: "repair", schema: exclusive, context: {} })).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(3);
    const sent = JSON.parse(String(transport.mock.calls[0][1]?.body)).text.format.schema;
    expect(sent.properties.operation.anyOf).toHaveLength(2);
  });

  it("represents optional edit fields as required nullable values and restores only missing-value sentinels", async () => {
    const note = { fret: 0, string: 0, rest: false, velocity: null, tie: null, palmMute: null, letRing: null, staccato: null, ghost: null, dead: null, hp: null, vibrato: null };
    const value = { operations: [{ type: "replaceVoice", voiceId: "voice-a", beats: [{ type: 4, duration: [1, 4], notes: [note], rest: null, dots: null, tuplet: null }] }] };
    const { adapter, transport } = nativeOutput(value);
    expect(await adapter.generate({ stage: "repair", schema: AiEditOperationsSchema, context: {} })).toEqual({
      operations: [{ type: "replaceVoice", voiceId: "voice-a", beats: [{ type: 4, duration: [1, 4], notes: [{ fret: 0, string: 0, rest: false }] }] }],
    });
    expect(transport).toHaveBeenCalledTimes(1);

    const nullable = z.object({ entries: z.array(z.object({ absent: z.string().optional(), nullable: z.string().nullable().optional() })) }).strict();
    const preserved = nativeOutput({ entries: [{ absent: null, nullable: null }] });
    expect(await preserved.adapter.generate({ stage: "repair", schema: nullable, context: {} })).toEqual({ entries: [{ nullable: null }] });
  });

  it.each([
    { ...nativeFixtures.plan, tracks: [{ ...nativeFixtures.plan.tracks[0], range: [48] }] },
    { ...nativeFixtures.plan, phrases: [{ ...nativeFixtures.plan.phrases[0], bars: [{ signature: [4, 3], bpm: 120, harmony: "C" }] }] },
  ])("still rejects invalid tuple lengths and positions with the original Zod schema", async value => {
    const { adapter, transport } = nativeOutput(value);
    await expect(adapter.generate({ stage: "plan", schema: stageSchemas.plan, context: {} })).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it("uses explicit constrained-edit instructions instead of alphaTex repair instructions", async () => {
    const model = new MockLanguageModelV4({ doGenerate: output('{"value":2}') });
    const adapter = createSdkCompositionModel({ models: { planner: model, composer: model, reviewer: model } });
    await adapter.generate({ stage: 'repair', schema, context: {}, instructions: 'Only return allowed operations on the current SongDocument.' });
    expect(model.doGenerateCalls[0].prompt[0]).toEqual({ role: 'system', content: 'Only return allowed operations on the current SongDocument.' });
  });
  it("uses schema output, repairs malformed responses, and records returned usage", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        output("not JSON"),
        output('{"value":0}'),
        output('{"value":2}'),
      ],
    });
    const onAttempt = vi.fn(async () => {});
    const onUsage = vi.fn(async () => {});
    const composer = createSdkCompositionModel({
      models: { planner: model, composer: model, reviewer: model },
      onAttempt,
      onUsage,
    });
    expect(
      await composer.generate({
        stage: "plan",
        schema,
        context: { brief: "fixture" },
      }),
    ).toEqual({ value: 2 });
    expect(model.doGenerateCalls).toHaveLength(3);
    expect(onAttempt).toHaveBeenCalledTimes(3);
    expect(onUsage).toHaveBeenCalledTimes(3);
    expect(model.doGenerateCalls[0].responseFormat?.type).toBe("json");
  });

  it("uses plain JSON compatibility mode without provider schema features and stops invalid output after three attempts", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: output('```json\n{"value":2}\n```'),
    });
    const composer = createSdkCompositionModel({
      models: { planner: model, composer: model, reviewer: model },
      modes: { composer: "json" },
    });
    expect(
      await composer.generate({ stage: "compose", schema, context: {} }),
    ).toEqual({ value: 2 });
    expect(model.doGenerateCalls[0].responseFormat).toBeUndefined();
    const bad = new MockLanguageModelV4({ doGenerate: output('{"value":0}') });
    const failing = createSdkCompositionModel({
      models: { planner: bad, composer: bad, reviewer: bad },
      modes: { composer: "json" },
    });
    await expect(
      failing.generate({ stage: "compose", schema, context: {} }),
    ).rejects.toThrow("校验失败");
    expect(bad.doGenerateCalls).toHaveLength(3);
  });

  it("routes role-specific models, applies semantic validation, and honors budget and cancellation", async () => {
    const planner = new MockLanguageModelV4({
      doGenerate: output('{"value":2}'),
    });
    const reviewer = new MockLanguageModelV4({
      doGenerate: [output('{"value":2}'), output('{"value":3}')],
    });
    const adapter = createSdkCompositionModel({
      models: { planner, composer: planner, reviewer },
    });
    expect(
      await adapter.generate({
        stage: "review",
        schema,
        context: {},
        validate: (value) => {
          if (value.value !== 3) throw new Error("technical constraint");
        },
      }),
    ).toEqual({ value: 3 });
    expect(reviewer.doGenerateCalls).toHaveLength(2);
    expect(planner.doGenerateCalls).toHaveLength(0);
    const budget = createSdkCompositionModel({
      models: { planner, composer: planner, reviewer },
      usedCalls: 1,
      maxCalls: 1,
    });
    await expect(
      budget.generate({ stage: "plan", schema, context: {} }),
    ).rejects.toThrow("预算");
    await expect(
      adapter.generate({
        stage: "plan",
        schema,
        context: {},
        signal: AbortSignal.abort(new Error("cancelled")),
      }),
    ).rejects.toThrow("cancelled");
    expect(planner.doGenerateCalls).toHaveLength(0);
  });

  it("records usage for all three failed native outputs and aborts an in-flight SDK HTTP request", async () => {
    const bad = new MockLanguageModelV4({ doGenerate: output("invalid JSON") });
    const onUsage = vi.fn(async () => {});
    const failing = createSdkCompositionModel({
      models: { planner: bad, composer: bad, reviewer: bad },
      onUsage,
    });
    await expect(
      failing.generate({ stage: "plan", schema, context: {} }),
    ).rejects.toThrow();
    expect(bad.doGenerateCalls).toHaveLength(3);
    expect(onUsage).toHaveBeenCalledTimes(3);

    let started!: () => void;
    const ready = new Promise<void>((accept) => {
      started = accept;
    });
    const controller = new AbortController();
    const transport = vi.fn<typeof fetch>(async (_url, init) => {
      started();
      return new Promise<Response>((_accept, reject) => {
        const signal = init!.signal!;
        if (signal.aborted) reject(signal.reason);
        else
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
      });
    });
    const model = createLanguageModel(
      {
        provider: "openai-compatible",
        model: "fixture",
        baseURL: "https://model.invalid/v1",
        mode: "json",
      },
      transport,
    );
    const adapter = createSdkCompositionModel({
      models: { planner: model, composer: model, reviewer: model },
      modes: { planner: "json" },
    });
    const pending = adapter.generate({
      stage: "plan",
      schema,
      context: {},
      signal: controller.signal,
    });
    const rejected = expect(pending).rejects.toThrow("cancel transport");
    await ready;
    controller.abort(new Error("cancel transport"));
    await rejected;
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each(["openai", "anthropic", "google", "openai-compatible"] as const)(
    "executes %s through its real SDK adapter with a mocked HTTP transport",
    async (provider) => {
      const text = '{"value":2}';
      const payloads = {
        openai: {
          id: "resp-fixture",
          object: "response",
          created_at: 1,
          model: "fixture",
          status: "completed",
          output: [
            {
              id: "msg-fixture",
              type: "message",
              role: "assistant",
              status: "completed",
              content: [{ type: "output_text", text, annotations: [] }],
            },
          ],
          usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
        },
        anthropic: {
          id: "msg-fixture",
          type: "message",
          role: "assistant",
          model: "fixture",
          content: [
            {
              type: "tool_use",
              id: "tool-fixture",
              name: "json",
              input: { value: 2 },
            },
          ],
          stop_reason: "tool_use",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        },
        google: {
          candidates: [
            {
              content: { role: "model", parts: [{ text }] },
              finishReason: "STOP",
              index: 0,
            },
          ],
          usageMetadata: {
            promptTokenCount: 10,
            candidatesTokenCount: 5,
            totalTokenCount: 15,
          },
        },
        "openai-compatible": {
          id: "completion-fixture",
          object: "chat.completion",
          created: 1,
          model: "fixture",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: text },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        },
      };
      const transport = vi.fn<typeof fetch>(async () =>
        Response.json(payloads[provider]),
      );
      const model = createLanguageModel(
        {
          provider,
          model: "fixture",
          apiKey: "test-key",
          baseURL: "https://model.invalid/v1",
          mode: "schema",
        },
        transport,
      );
      const adapter = createSdkCompositionModel({
        models: { planner: model, composer: model, reviewer: model },
      });
      expect(
        await adapter.generate({ stage: "plan", schema, context: {} }),
      ).toEqual({ value: 2 });
      expect(transport).toHaveBeenCalledTimes(1);
      expect(String(transport.mock.calls[0][0])).toContain(
        "https://model.invalid/v1",
      );
    },
  );

  it("keeps credentials out of the resume fingerprint and permits explicit per-role overrides", () => {
    const settings = readModelSettings({
      MUSIC_AI_PROVIDER: "openai-compatible",
      MUSIC_AI_MODEL: "composer",
      MUSIC_AI_BASE_URL: "http://127.0.0.1:8080/v1",
      MUSIC_AI_API_KEY: "secret-one",
      MUSIC_AI_REVIEWER_MODEL: "critic",
      MUSIC_AI_OUTPUT_MODE: "json",
    });
    expect(settings.reviewer.model).toBe("critic");
    expect(settings.composer.mode).toBe("json");
    const rotated = Object.fromEntries(
      Object.entries(settings).map(([k, v]) => [
        k,
        { ...v, apiKey: "secret-two" },
      ]),
    ) as Record<"planner" | "composer" | "reviewer", ModelSettings>;
    expect(modelFingerprint(rotated)).toBe(modelFingerprint(settings));
    expect(() => readModelSettings({})).toThrow("MUSIC_AI_MODEL");
  });
});
