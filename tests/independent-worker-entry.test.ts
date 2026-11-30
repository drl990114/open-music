import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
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
