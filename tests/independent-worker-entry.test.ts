import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NotationLayout } from "../packages/engine/src/independent/notation-renderer.ts";
import type { AudioReply } from "../packages/engine/src/independent/audio-protocol.ts";
import type { SongDocument } from "../packages/engine/src/model/score.ts";

const workers = new Set<Worker>();
afterEach(async () => {
  await Promise.all([...workers].map((worker) => worker.terminate()));
  workers.clear();
});

async function start(entry: string, listeners: number) {
  const worker = new Worker(
    new URL("./independent-worker-thread.mjs", import.meta.url),
    { workerData: { entry }, execArgv: ["--experimental-transform-types"] },
  );
  workers.add(worker);
  expect((await once(worker, "message"))[0]).toEqual({
    ready: true,
    listeners,
  });
  return worker;
}

async function request<T>(worker: Worker, message: unknown): Promise<T> {
  const reply = once(worker, "message");
  worker.postMessage(message);
  return (await reply)[0];
}

const song: SongDocument = {
  title: "Worker entry regression",
  artist: "",
  songId: 1,
  revisionId: 1,
  defaultTrack: 1,
  source: "file",
  parts: [
    {
      partId: 1,
      name: "Guitar",
      instrumentId: 25,
      strings: 6,
      tuning: [64, 59, 55, 50, 45, 40],
      measures: [
        {
          signature: [4, 4],
          voices: [
            {
              beats: [
                { type: 1, duration: [1, 1], notes: [{ string: 0, fret: 3 }] },
              ],
            },
          ],
        },
      ],
    },
  ],
};

describe("independent Worker entry isolation", () => {
  it("consumes only the final PCM view and reports end exactly once, even for an empty score", async () => {
    class Processor {
      port = { postMessage: vi.fn(), onmessage: (_event: { data: unknown }) => {} };
    }
    type Sink = Processor & { process(input: Float32Array[][], output: Float32Array[][]): boolean };
    let SinkClass!: new () => Sink;
    vi.stubGlobal("sampleRate", 48000);
    vi.stubGlobal("AudioWorkletProcessor", Processor);
    vi.stubGlobal("registerProcessor", (_name: string, sink: typeof SinkClass) => { SinkClass = sink; });
    try {
      await import("../packages/engine/src/independent/playback-worklet.ts");
      const starving = new SinkClass();
      const feed = () => starving.port.onmessage({ data: {
        type: "block", left: new Float32Array(1024).fill(0.5), right: new Float32Array(1024),
      } });
      feed();
      starving.port.onmessage({ data: { type: "begin" } });
      const consume = () => starving.process([], [[new Float32Array(128), new Float32Array(128)]]);
      for (let i = 0; i < 32; i++) consume();
      const reports = () => starving.port.postMessage.mock.calls.map(([message]) => message);
      expect(reports()).toEqual([
        { type: "credit" }, { type: "position", frames: 1024, peak: 0.5 }, { type: "position", frames: 1024, peak: 0 },
      ]);
      feed();
      for (let i = 0; i < 8; i++) consume();
      expect(reports().at(-1)).toEqual({ type: "position", frames: 2048, peak: 0.5 });
      for (const frames of [0, 4, 1024, 4096]) {
        const sink = new SinkClass();
        const left = new Float32Array(4096).subarray(0, frames);
        const right = new Float32Array(4096).subarray(0, frames);
        const data = structuredClone({ type: "block", left, right, finished: true }, {
          transfer: [left.buffer, right.buffer],
        });
        sink.port.onmessage({ data });
        sink.port.onmessage({ data: { type: "begin" } });
        const output = [[new Float32Array(128), new Float32Array(128)]];
        for (let i = 0; i < 34; i++) sink.process([], output);
        const messages = sink.port.postMessage.mock.calls.map(([message]) => message);
        expect(messages.filter(message => message.type === "end")).toEqual([{ type: "end", frames }]);
        expect(messages.at(-1)).toEqual({ type: "end", frames });
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it("engraves through the actual entry without installing alphaTab Worker handlers", async () => {
    const worker = await start(
      new URL(
        "../packages/engine/src/independent/notation-worker.ts",
        import.meta.url,
      ).href,
      0,
    );
    const layout = await request<{ id: number; result: NotationLayout }>(
      worker,
      {
        id: 1,
        type: "layout",
        input: {
          song,
          partId: 1,
          width: 900,
          scale: 1,
          notation: "tab",
          revision: 0,
        },
      },
    );
    expect(layout.id).toBe(1);
    expect(layout.result.beats).toHaveLength(1);
    expect(layout.result.fragments.length).toBeGreaterThan(0);
    const fragment = await request<{ id: number; result: string }>(worker, {
      id: 2,
      type: "fragment",
      fragment: layout.result.fragments[0].id,
      revision: 0,
    });
    expect(fragment.id).toBe(2);
    expect(fragment.result).toContain("<svg");
  });

  it("compiles and releases through the actual audio entry using only the project protocol", async () => {
    const worker = await start(
      new URL(
        "../packages/engine/src/independent/audio-worker.ts",
        import.meta.url,
      ).href,
      1,
    );
    const compiled = await request<AudioReply>(worker, {
      id: 1,
      request: { type: "compile", song, session: 1, revision: 0 },
    });
    expect(compiled).toMatchObject({
      id: 1,
      result: { type: "compiled", session: 1, revision: 0 },
    });
    if (compiled.result && "plan" in compiled.result) {
      expect(compiled.result.plan.duration).toBeGreaterThan(0);
    }
    expect(
      await request<AudioReply>(worker, {
        id: 2,
        request: { type: "release" },
      }),
    ).toEqual({ id: 2, result: null });
  });
});
