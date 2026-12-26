import { afterEach, describe, expect, it, vi } from "vitest";
import { IndependentAudioPlayer } from "../packages/engine/src/independent/audio";
import type {
  AudioEnvelope,
  AudioReply,
  AudioRequest,
  AudioResponse,
} from "../packages/engine/src/independent/audio-protocol";
import { compilePerformance } from "../packages/engine/src/independent/performance";
import type { SongDocument } from "../packages/engine/src/model/score";

const score = (): SongDocument => ({
  songId: 1,
  revisionId: 1,
  title: "Transport regression",
  artist: "test",
  defaultTrack: 1,
  source: "file",
  parts: [
    {
      partId: 1,
      name: "Bass",
      instrumentId: 33,
      strings: 4,
      tuning: [43, 38, 33, 28],
      measures: [
        {
          signature: [4, 4],
          voices: [
            {
              beats: [
                { type: 1, duration: [1, 1], notes: [{ string: 0, fret: 0 }] },
              ],
            },
          ],
        },
      ],
      automations: { tempo: [{ measure: 0, position: 0, bpm: 120, type: 4 }] },
    },
  ],
});

function ensemble(): SongDocument {
  const song = score();
  const guitar = song.parts[0];
  guitar.name = "Guitar";
  guitar.instrumentId = 25;
  const bass = {
    ...structuredClone(guitar),
    partId: 2,
    name: "Bass",
    instrumentId: 33,
  };
  const drums = {
    ...structuredClone(guitar),
    partId: 3,
    name: "Drums",
    instrumentId: 1024,
    tuning: [],
  };
  drums.measures[0].voices[0].beats[0].notes = [{ fret: 38 }];
  song.parts.push(bass, drums);
  return song;
}

const players: IndependentAudioPlayer[] = [];
afterEach(async () => {
  await Promise.all(players.splice(0).map((player) => player.destroy()));
  vi.unstubAllGlobals();
});

function harness(sampleRate = 48000) {
  const requests: AudioRequest[] = [];
  const outputs: {
    port: {
      onmessage: ((event: MessageEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    };
    disconnect: ReturnType<typeof vi.fn>;
    onprocessorerror?: () => void;
  }[] = [];
  const pending: (() => void)[] = [];
  const preparationErrors: (() => void)[] = [];
  let holdPrepare = false;
  let renderedCountIn = 0;
  let workerFailed = false;
  let renderError = false;
  const listeners: ((event: MessageEvent<AudioReply>) => void)[] = [];
  const errors: ((event: ErrorEvent) => void)[] = [];
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate = sampleRate;
      state = "suspended";
      destination = {};
      audioWorklet = { addModule: async () => {} };
      async resume() {
        this.state = "running";
      }
      async close() {
        this.state = "closed";
      }
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = {
        onmessage: null as ((event: MessageEvent) => void) | null,
        postMessage: vi.fn(),
        close: vi.fn(),
      };
      disconnect = vi.fn();
      onprocessorerror?: () => void;
      constructor() {
        outputs.push(this);
      }
      connect() {}
    },
  );
  const endpoint = {
    addEventListener(
      type: "message" | "error",
      listener:
        | ((event: MessageEvent<AudioReply>) => void)
        | ((event: ErrorEvent) => void),
    ) {
      if (type === "message")
        listeners.push(listener as (event: MessageEvent<AudioReply>) => void);
      else errors.push(listener as (event: ErrorEvent) => void);
    },
    postMessage({ id, request }: AudioEnvelope) {
      requests.push(request);
      if (workerFailed) return;
      const reply = () => {
        if (request.type === "render" && renderError) {
          for (const listener of listeners)
            listener({
              data: { id, error: "render failed" },
            } as MessageEvent<AudioReply>);
          return;
        }
        let result: AudioResponse = null;
        if (request.type === "compile")
          result = {
            type: "compiled",
            session: request.session,
            revision: request.revision,
            plan: compilePerformance(request.song ?? score()),
          };
        if (request.type === "start")
          renderedCountIn = request.playback.countIn ? 2000 : 0;
        if (request.type === "render")
          result = {
            left: new Float32Array(request.frames),
            right: new Float32Array(request.frames),
            finished: false,
            songPosition: 0,
            countInMilliseconds: renderedCountIn,
          };
        for (const listener of listeners)
          listener({ data: { id, result } } as MessageEvent<AudioReply>);
      };
      if (request.type === "prepare" && holdPrepare) {
        pending.push(reply);
        preparationErrors.push(() => {
          for (const listener of listeners)
            listener({
              data: { id, error: "preparation cancelled" },
            } as MessageEvent<AudioReply>);
        });
      } else queueMicrotask(reply);
    },
    terminate: vi.fn(),
  };
  const player = new IndependentAudioPlayer({
    soundfont: { name: "Test", sf2Url: "test.sf2", gain: 0.6 },
    samples: { counts: [] },
    playbackWorklet: "worklet.js",
    createIndependentAudioWorker: () => endpoint,
  });
  players.push(player);
  return {
    player,
    requests,
    outputs,
    endpoint,
    pending,
    holdPreparation() {
      holdPrepare = true;
    },
    flushPreparation() {
      holdPrepare = false;
      pending.splice(0).forEach((reply) => reply());
      preparationErrors.splice(0);
    },
    cancelPreparation() {
      pending.splice(0);
      preparationErrors.splice(0).forEach((reject) => reject());
    },
    failRender() {
      renderError = true;
    },
    failWorker() {
      workerFailed = true;
      errors.forEach((listener) =>
        listener({ message: "worker crashed" } as ErrorEvent),
      );
    },
    position(frames: number) {
      outputs.at(-1)!.port.onmessage!({
        data: { type: "position", frames },
      } as MessageEvent);
    },
    starts() {
      return requests.filter((request) => request.type === "start");
    },
  };
}

async function flushMicrotasks() {
  for (let index = 0; index < 20; index++) await Promise.resolve();
}

describe("independent host transport", () => {
  it.each(["play", "passage"])("propagates a scheduled preparation failure to %s once and can retry", async action => {
    vi.useFakeTimers();
    try {
      const h = harness();
      const backgroundError = vi.fn();
      h.player.addEventListener("error", backgroundError);
      await h.player.setSong(score());
      h.holdPreparation();
      await vi.advanceTimersByTimeAsync(200);
      expect(h.requests.filter(item => item.type === "prepare")).toHaveLength(1);
      const start = () => action === "play" ? h.player.play() : h.player.playMeasureLoop(0, 0);
      const result = start();
      await flushMicrotasks();
      h.cancelPreparation();
      await expect(result).rejects.toThrow("preparation cancelled");
      expect(h.player.starting).toBe(false);
      expect(h.player.playing).toBe(false);
      expect(backgroundError).not.toHaveBeenCalled();
      h.flushPreparation();
      await start();
      expect(h.starts()).toHaveLength(1);
      expect(h.player.playing).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("removes deleted solo tracks and their banks before preparing the replacement", async () => {
    const h = harness();
    await h.player.setSong(ensemble());
    await h.player.configure({
      mix: h.player.mix.map((track, index) => ({ ...track, solo: index === 0 })),
      trackSoundfonts: {
        1: { name: "Guitar", sf2Url: "guitar.sf2", gain: 0.6, bank: 0, program: 25 },
        2: { name: "Bass", sf2Url: "bass.sf2", gain: 0.6, bank: 0, program: 33 },
      },
    });
    const replacement = ensemble();
    replacement.parts.shift();
    replacement.defaultTrack = 2;
    await h.player.updateSong(replacement);
    expect(h.player.mix).toEqual([
      { volume: 125, muted: false, solo: false },
      { volume: 85, muted: false, solo: false },
    ]);
    expect(Object.keys(h.player.trackSoundfonts)).toEqual(["2"]);
    await expect(h.player.configure({ mix: h.player.mix })).resolves.toBeUndefined();
    await h.player.play();
    const configuration = h.requests.filter((request) => request.type === "prepare").at(-1)!.configuration;
    expect(configuration.mix).toHaveLength(2);
    expect(configuration.mix.some((track) => track.solo || track.muted)).toBe(false);
    expect(Object.keys(configuration.trackSoundfonts)).toEqual(["2"]);
  });

  it("resets reused track IDs when the replacement assigns them to different instruments", async () => {
    const h = harness();
    await h.player.setSong(ensemble());
    await h.player.configure({
      mix: h.player.mix.map(() => ({ volume: 44, muted: true, solo: true })),
      trackSoundfonts: {
        1: { name: "Guitar", sf2Url: "guitar.sf2", gain: 0.6, bank: 0, program: 25 },
        2: { name: "Bass", sf2Url: "bass.sf2", gain: 0.6, bank: 0, program: 33 },
      },
    });
    const replacement = ensemble();
    replacement.parts[0].instrumentId = 34;
    replacement.parts[0].midiVolume = 122;
    replacement.parts[1].instrumentId = 1024;
    replacement.parts[1].midiVolume = 88;
    replacement.parts[2].instrumentId = 19;
    replacement.parts[2].midiVolume = 60;
    await h.player.updateSong(replacement);
    expect(h.player.mix).toEqual([
      { volume: 122, muted: false, solo: false },
      { volume: 88, muted: false, solo: false },
      { volume: 60, muted: false, solo: false },
    ]);
    expect(h.player.trackSoundfonts).toEqual({});
    await h.player.selectTrack(3, false);
    expect(h.player.mix.map((track) => track.volume)).toEqual([122, 88, 60]);
  });

  it.each(["strings", "tuning"] as const)("resets the mix and bank when a reused track changes %s", async (field) => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.configure({
      mix: [{ volume: 42, muted: true, solo: true }],
      trackSoundfonts: { 1: { name: "Bass", sf2Url: "bass.sf2", gain: 0.6, bank: 0, program: 33 } },
    });
    const replacement = score();
    if (field === "strings") replacement.parts[0].strings = 5;
    else replacement.parts[0].tuning![0] = 45;
    await h.player.updateSong(replacement);
    expect(h.player.mix).toEqual([{ volume: 125, muted: false, solo: false }]);
    expect(h.player.trackSoundfonts).toEqual({});
  });

  it("preserves per-track settings through note edits, renaming and reordering", async () => {
    const h = harness();
    const original = ensemble();
    await h.player.setSong(original);
    await h.player.configure({
      mix: h.player.mix.map((track, index) => ({
        ...track,
        volume: index === 0 ? 61 : track.volume,
        muted: index === 0,
        solo: index === 1,
      })),
      trackSoundfonts: {
        1: { name: "Guitar", sf2Url: "guitar.sf2", gain: 0.6, bank: 0, program: 25 },
        2: { name: "Bass", sf2Url: "bass.sf2", gain: 0.6, bank: 0, program: 33 },
      },
    });
    const priorMix = structuredClone(h.player.mix);
    const priorFonts = h.player.trackSoundfonts;
    const edited = structuredClone(original);
    edited.parts[0].measures[0].voices[0].beats[0].notes[0].fret = 5;
    await h.player.updateSong(edited);
    expect(h.player.mix).toEqual(priorMix);
    expect(h.player.trackSoundfonts).toEqual(priorFonts);
    const reordered = structuredClone(edited);
    reordered.parts[0].name = "Renamed guitar";
    reordered.parts.reverse();
    await h.player.updateSong(reordered);
    expect(h.player.mix).toEqual([...priorMix].reverse());
    expect(h.player.trackSoundfonts).toEqual(priorFonts);
    await h.player.selectTrack(2);
    expect(h.player.mix).toEqual([
      { volume: 85, muted: false, solo: false },
      { volume: 125, muted: false, solo: true },
      { volume: 61, muted: true, solo: false },
    ]);
  });

  it("follows changed score gains while retaining manually adjusted volumes", async () => {
    const h = harness();
    const original = ensemble();
    original.parts[0].midiVolume = 84;
    original.parts[1].midiVolume = 92;
    await h.player.setSong(original);
    await h.player.configure({
      mix: h.player.mix.map((track, index) => ({ ...track, volume: index === 0 ? 66 : track.volume })),
    });
    const edited = structuredClone(original);
    edited.parts[0].midiVolume = 100;
    edited.parts[1].midiVolume = 120;
    edited.parts[2].midiVolume = 64;
    await h.player.updateSong(edited);
    expect(h.player.mix.map((track) => track.volume)).toEqual([66, 120, 64]);
    const automatic = structuredClone(edited);
    delete automatic.parts[1].midiVolume;
    await h.player.updateSong(automatic);
    expect(h.player.mix.map((track) => track.volume)).toEqual([66, 75, 64]);
    await h.player.selectTrack(2);
    expect(h.player.mix.map((track) => track.volume)).toEqual([66, 125, 64]);
  });

  it("removes automatic instrument focus for the full ensemble while retaining explicit mix choices", async () => {
    const h = harness();
    const song = ensemble();
    song.parts[0].midiVolume = 84;
    await h.player.setSong(song);
    await h.player.selectTrack(2);
    expect(h.player.mix.map((track) => track.volume)).toEqual([84, 125, 85]);
    await h.player.configure({ mix: h.player.mix.map((track, index) => ({ ...track, volume: index === 1 ? 66 : track.volume, solo: index === 1 })) });
    await h.player.configure({ countIn: true });
    await h.player.play();
    h.position(120000);
    await h.player.selectTrack(2, false);
    expect(h.player.playing).toBe(true);
    expect(h.player.cursor).toBe(500);
    expect(h.starts().at(-1)!.playback).toMatchObject({ position: 500, countIn: false });
    expect(h.player.mix).toEqual([
      { volume: 84, muted: false, solo: false },
      { volume: 66, muted: false, solo: true },
      { volume: 100, muted: false, solo: false },
    ]);
    await h.player.selectTrack(3, false);
    expect(h.player.mix.map((track) => track.volume)).toEqual([84, 66, 100]);
  });

  it("follows selected instrument gains while preserving explicit and manual mix ownership", async () => {
    const h = harness();
    await h.player.setSong(ensemble());
    expect(h.player.mix.map((track) => track.volume)).toEqual([100, 75, 85]);
    await h.player.selectTrack(2);
    expect(h.player.mix.map((track) => track.volume)).toEqual([75, 125, 85]);
    await h.player.configure({
      mix: h.player.mix.map((track, index) => ({
        ...track,
        volume: index === 0 ? 61 : track.volume,
        muted: index === 1,
        solo: index === 2,
      })),
    });
    await h.player.selectTrack(3);
    expect(h.player.mix).toEqual([
      { volume: 61, muted: false, solo: false },
      { volume: 75, muted: true, solo: false },
      { volume: 100, muted: false, solo: true },
    ]);
    await h.player.selectTrack(1);
    expect(h.player.mix.map((track) => track.volume)).toEqual([61, 75, 85]);
    const imported = ensemble();
    imported.parts[0].midiVolume = 52.6;
    imported.parts[0].volume = 99;
    imported.parts[1].volume = 88.7;
    await h.player.setSong(imported);
    await h.player.selectTrack(2);
    expect(h.player.mix.map((track) => track.volume)).toEqual([53, 89, 85]);
    const legacy = structuredClone(imported);
    legacy.source = "legacy-external";
    await h.player.setSong(legacy);
    await h.player.selectTrack(2);
    expect(h.player.mix.map((track) => track.volume)).toEqual([53, 125, 85]);
  });

  it("sends focused bass gain to synthesis during playback without seeking or recounting", async () => {
    const h = harness();
    await h.player.setSong(ensemble());
    await h.player.configure({ countIn: true });
    await h.player.play();
    h.position(120000);
    await h.player.selectTrack(2);
    expect(h.player.playing).toBe(true);
    expect(h.player.cursor).toBe(500);
    expect(h.starts()).toHaveLength(2);
    expect(h.starts().at(-1)!.playback).toMatchObject({
      position: 500,
      countIn: false,
    });
    const preparation = h.requests
      .filter((request) => request.type === "prepare")
      .at(-1)!;
    expect(preparation.configuration.mix.map((track) => track.volume)).toEqual([
      75, 125, 85,
    ]);
    const requestCount = h.requests.length;
    await h.player.selectTrack(2);
    expect(h.requests).toHaveLength(requestCount);
  });

  it("keeps the latest selected track when an earlier live preparation is cancelled", async () => {
    const h = harness();
    await h.player.setSong(ensemble());
    await h.player.play();
    h.position(24000);
    h.holdPreparation();
    const first = h.player.selectTrack(2);
    await flushMicrotasks();
    expect(h.pending).toHaveLength(1);
    const second = h.player.selectTrack(3);
    await flushMicrotasks();
    h.cancelPreparation();
    await flushMicrotasks();
    h.flushPreparation();
    await Promise.all([first, second]);
    expect(h.player.playing).toBe(true);
    expect(h.player.mix.map((track) => track.volume)).toEqual([75, 75, 100]);
    const preparation = h.requests
      .filter((request) => request.type === "prepare")
      .at(-1)!;
    expect(preparation.configuration.mix).toEqual(h.player.mix);
    expect(h.starts().at(-1)!.playback).toMatchObject({
      position: 500,
      countIn: false,
    });
  });

  it("counts in explicit play but does not count again for a live mix, speed, soundfont change or seek", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.configure({ countIn: true });
    await h.player.play();
    h.position(120000);
    expect(h.player.cursor).toBe(500);
    await h.player.configure({
      mix: [{ volume: 70, muted: false, solo: false }],
    });
    expect(h.starts().at(-1)!.playback).toMatchObject({
      position: 500,
      countIn: false,
    });
    await h.player.configure({ speed: 150 });
    await h.player.configure({
      soundfont: { name: "Another", sf2Url: "another.sf2", gain: 0.6 },
    });
    await h.player.seek(750);
    expect(
      h
        .starts()
        .slice(1)
        .every((request) => !request.playback.countIn),
    ).toBe(true);
    expect(h.starts().at(-1)!.playback.position).toBe(750);
    h.player.pause();
    await h.player.play();
    expect(h.starts().at(-1)!.playback.countIn).toBe(true);
  });

  it("reuses prepared banks across tempo, metronome and loop changes, but updates a new mix", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.play();
    const prepares = () => h.requests.filter(request => request.type === "prepare");
    await h.player.configure({ speed: 150 });
    await h.player.configure({ metronome: true });
    await h.player.configure({ loop: [200, 600] });
    expect(h.starts().at(-1)!.playback).toMatchObject({ speed: 150, metronome: true, loop: [200, 600] });
    expect(prepares()).toHaveLength(1);
    await h.player.configure({ mix: [{ volume: 55, muted: false, solo: false }] });
    expect(prepares()).toHaveLength(2);
    expect(prepares()[1].configuration.mix[0].volume).toBe(55);
  });

  it("changes the next count-in without interrupting a playing passage or restarting for unchanged options", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.play();
    h.position(24000);
    const before = h.requests.length;
    await h.player.configure({ countIn: true });
    await h.player.configure({ speed: 100, metronome: false });
    expect(h.requests).toHaveLength(before);
    expect(h.outputs).toHaveLength(1);
    expect(h.player.cursor).toBe(500);
    h.player.pause();
    await h.player.play();
    expect(h.starts().at(-1)!.playback.countIn).toBe(true);
  });

  it("does not cancel a paused bank download to edit transport options", async () => {
    const h = harness();
    await h.player.setSong(score());
    h.holdPreparation();
    const preparing = h.player.prepareAudio();
    await flushMicrotasks();
    const before = h.requests.length;
    await h.player.configure({ speed: 75, countIn: true, metronome: true });
    await h.player.configure({ loop: [100, 500] });
    expect(h.requests).toHaveLength(before);
    h.flushPreparation();
    await preparing;
    await h.player.play();
    expect(h.requests.filter(request => request.type === "prepare")).toHaveLength(1);
    expect(h.starts()[0].playback).toMatchObject({ speed: 75, countIn: true, metronome: true, loop: [100, 500] });
  });

  it.each(["play", "selection", "seek", "repeat play"])("reuses a pending bank download for %s", async action => {
    const h = harness();
    await h.player.setSong(score());
    h.holdPreparation();
    const preparing = h.player.prepareAudio();
    await flushMicrotasks();
    if (action === "seek") await h.player.seek(500);
    const start = action === "selection" ? h.player.playMeasureLoop(0, 0) : h.player.play();
    const second = action === "repeat play" && h.player.play();
    await flushMicrotasks();
    h.flushPreparation();
    await Promise.all([preparing, start, second]);
    expect(h.requests.map(message => message.type).filter(type => type !== "render")).toEqual(["compile", "prepare", "start"]);
    expect(h.starts()[0].playback.position).toBe(action === "seek" ? 500 : 0);
    expect(h.starts()[0].playback.loop).toEqual(action === "selection" ? [0, 2000] : null);
    expect(h.player.playing).toBe(true);
  });

  it("prepares again if the actual audio output differs from the prewarmed sample rate", async () => {
    const h = harness(44100);
    await h.player.setSong(score());
    h.holdPreparation();
    const preparing = h.player.prepareAudio();
    await flushMicrotasks();
    const start = h.player.play();
    h.flushPreparation();
    await Promise.all([preparing, start]);
    expect(h.requests.filter(message => message.type === "prepare").map(message => message.sampleRate)).toEqual([48000, 44100]);
    expect(h.starts()[0].playback.sampleRate).toBe(44100);
  });

  it("keeps playback requested through overlapping configuration while preparation is pending", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.play();
    h.holdPreparation();
    const first = h.player.configure({ speed: 150, mix: [{ volume: 75, muted: false, solo: false }] });
    await flushMicrotasks();
    expect(h.pending).toHaveLength(1);
    const second = h.player.configure({ metronome: true });
    h.flushPreparation();
    await Promise.all([first, second]);
    expect(h.player.playing).toBe(true);
    expect(h.starts().at(-1)!.playback).toMatchObject({
      speed: 150,
      metronome: true,
    });
  });

  it("puts an out-of-range cursor at loop start in paused and playing states", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.seek(1500);
    await h.player.configure({ loop: [500, 1000] });
    expect(h.player.cursor).toBe(500);
    await h.player.seek(1000);
    expect(h.player.cursor).toBe(500);
    await h.player.play();
    await h.player.seek(1500);
    expect(h.starts().at(-1)!.playback.position).toBe(500);
  });

  it("loops full selected bars including a rest and the final bar, then restores unrestricted playback", async () => {
    const h = harness();
    const song = ensemble();
    for (const part of song.parts) {
      part.measures.push({
        signature: [4, 4],
        voices: [{ beats: [{ type: 0, duration: [1, 1], notes: [] }] }],
      }, structuredClone(part.measures[0]));
    }
    await h.player.setSong(song);
    await h.player.configure({
      mix: h.player.mix.map((track, index) => ({ ...track, muted: index === 1 })),
    });
    const mix = structuredClone(h.player.mix);
    await h.player.seek(4500);
    await h.player.playMeasureLoop(1, 2);
    expect(h.player.playing).toBe(true);
    expect(h.player.cursor).toBe(2000);
    expect(h.starts().at(-1)!.playback).toMatchObject({ position: 2000, loop: [2000, 6000] });
    expect(h.player.duration).toBe(6000);
    expect(h.player.mix).toEqual(mix);
    h.position(192000);
    expect(h.player.cursor).toBe(2000);
    h.position(204000);
    expect(h.player.cursor).toBe(2250);

    await h.player.configure({ loop: null });
    expect(h.player.playing).toBe(true);
    expect(h.starts().at(-1)!.playback).toMatchObject({ position: 2250, loop: null });
    await h.player.seek(500);
    expect(h.player.cursor).toBe(500);
  });

  it("keeps the selected loop and cursor at each practice speed without repeating the count-in", async () => {
    const h = harness();
    const song = score();
    const measures = song.parts[0].measures;
    measures.push(structuredClone(measures[0]), structuredClone(measures[0]));
    await h.player.setSong(song);
    await h.player.configure({ speed: 85, countIn: true, metronome: true });
    await h.player.playMeasureLoop(1, 2);
    expect(h.starts().at(-1)!.playback).toMatchObject({
      speed: 85, position: 2000, loop: [2000, 6000], countIn: true, metronome: true,
    });
    h.position(144000);
    const cursor = h.player.cursor;
    expect(cursor).toBeGreaterThan(2000);
    for (const speed of [90, 95, 100, 95, 100]) {
      await h.player.configure({ speed });
      expect(h.player.playing).toBe(true);
      expect(h.starts().at(-1)!.playback).toMatchObject({
        speed, position: cursor, loop: [2000, 6000], countIn: false, metronome: true,
      });
    }
  });

  it("applies a saved passage speed on the first start and keeps changes local until the loop is cleared", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.configure({ speed: 95, metronome: true, countIn: true });
    await h.player.playMeasureLoop(0, 0, 75);
    expect(h.starts()).toHaveLength(1);
    expect(h.starts()[0]!.playback).toMatchObject({ speed: 75, loop: [0, 2000], countIn: true, metronome: true });
    expect(h.player.speedIsLoopOnly).toBe(true);
    await h.player.configure({ speed: 80 });
    expect(h.player.speed).toBe(80);
    expect(h.starts().at(-1)!.playback).toMatchObject({ speed: 80, countIn: false, loop: [0, 2000] });
    h.player.pause();
    await h.player.play();
    expect(h.starts().at(-1)!.playback.speed).toBe(80);
    await h.player.configure({ loop: null });
    expect(h.player.speedIsLoopOnly).toBe(false);
    expect(h.player.speed).toBe(95);
    expect(h.starts().at(-1)!.playback).toMatchObject({ speed: 95, loop: null, countIn: false });
  });

  it("returns to the project speed on an ordinary loop, a manual loop or document replacement", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.configure({ speed: 90 });
    await h.player.playMeasureLoop(0, 0, 125);
    await h.player.playMeasureLoop(0, 0);
    expect(h.starts().at(-1)!.playback.speed).toBe(90);
    expect(h.player.speedIsLoopOnly).toBe(false);
    await h.player.playMeasureLoop(0, 0, 100);
    await h.player.configure({ loop: [0, 500] });
    expect(h.player.speed).toBe(90);
    await h.player.playMeasureLoop(0, 0, 50);
    await h.player.updateSong(score(), { session: 2 });
    expect(h.player.speed).toBe(90);
    expect(h.player.speedIsLoopOnly).toBe(false);
  });

  it("rejects invalid passage speeds before stopping and restores the previous override on failure", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.configure({ speed: 95 });
    await h.player.playMeasureLoop(0, 0, 85);
    for (const invalid of [0, 24, 201, NaN, Infinity]) {
      await expect(h.player.playMeasureLoop(0, 0, invalid)).rejects.toThrow('播放速度');
      expect(h.player.playing).toBe(true);
      expect(h.player.speed).toBe(85);
    }
    h.failRender();
    await expect(h.player.playMeasureLoop(0, 0, 150)).rejects.toThrow('render failed');
    expect(h.player.speed).toBe(85);
    expect(h.player.speedIsLoopOnly).toBe(true);
    await h.player.configure({ loop: null });
    expect(h.player.speed).toBe(95);
  });

  it("uses the first consecutive occurrence of the selected measures in a repeat", async () => {
    const h = harness();
    const song = score();
    const part = song.parts[0];
    const bar = part.measures[0];
    part.measures = [
      { ...structuredClone(bar), repeatStart: true },
      { ...structuredClone(bar), repeat: 2 },
      structuredClone(bar),
    ];
    await h.player.setSong(song);
    await h.player.playMeasureLoop(0, 1);
    expect(h.starts().at(-1)!.playback).toMatchObject({ position: 0, loop: [0, 4000] });
    await h.player.playMeasureLoop(1, 2);
    expect(h.starts().at(-1)!.playback).toMatchObject({ position: 6000, loop: [6000, 10000] });
  });

  it("positions a comparison loop while paused and resumes it without another count-in", async () => {
    const h = harness();
    const song = score();
    const part = song.parts[0];
    part.measures.push(structuredClone(part.measures[0]));
    await h.player.setSong(song);
    await h.player.configure({ countIn: true });
    await h.player.restoreMeasureLoop(1, 1, 0.25, false);
    expect(h.player.position).toEqual({ cursor: 2500, loopStart: 2000, loopEnd: 4000 });
    expect(h.player.playing).toBe(false);
    expect(h.starts()).toEqual([]);

    await h.player.restoreMeasureLoop(1, 1, 0.75, true);
    expect(h.player.playing).toBe(true);
    expect(h.starts().at(-1)!.playback).toMatchObject({ position: 3500, loop: [2000, 4000], countIn: false });
  });

  it("rejects incompatible alternate endings without interrupting the current loop", async () => {
    const h = harness();
    const song = score();
    const part = song.parts[0];
    const bar = part.measures[0];
    part.measures = [
      { ...structuredClone(bar), repeatStart: true },
      { ...structuredClone(bar), repeat: 2, alternateEnding: [1] },
      { ...structuredClone(bar), alternateEnding: [2] },
      structuredClone(bar),
    ];
    await h.player.setSong(song);
    await h.player.playMeasureLoop(2, 3);
    expect(h.starts().at(-1)!.playback).toMatchObject({ position: 6000, loop: [6000, 10000] });
    await expect(h.player.playMeasureLoop(1, 2)).rejects.toThrow("无法连续播放");
    expect(h.player.playing).toBe(true);
    expect(h.starts()).toHaveLength(1);
    expect(h.player.position).toMatchObject({ loopStart: 6000, loopEnd: 10000 });
  });

  it("restores the previous cursor and loop if a new measure loop cannot start", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.configure({ loop: [250, 1250] });
    await h.player.seek(750);
    h.failRender();
    await expect(h.player.playMeasureLoop(0, 0)).rejects.toThrow("render failed");
    expect(h.player.playing).toBe(false);
    expect(h.player.position).toEqual({ cursor: 750, loopStart: 250, loopEnd: 1250 });
    await h.player.updateSong(score(), { session: 2 });
    await h.player.synchronizeTimeline();
    expect(h.player.position).toMatchObject({ loopStart: 250, loopEnd: 1250 });
  });

  it("clears the selected-measure loop when the score is replaced while retaining manual loop behavior", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.playMeasureLoop(0, 0);
    await h.player.updateSong(score(), { session: 2 });
    await h.player.synchronizeTimeline();
    expect(h.player.playing).toBe(false);
    expect(h.player.position).toMatchObject({ loopStart: 0, loopEnd: 0 });

    await h.player.configure({ loop: [250, 1000] });
    await h.player.updateSong(score(), { session: 3 });
    await h.player.synchronizeTimeline();
    expect(h.player.position).toMatchObject({ loopStart: 250, loopEnd: 1000 });
  });

  it.each(["another bookmark", "score speed", "clear loop"] as const)(
    "starts only the latest playback after replacing a pending bookmark with %s", async action => {
      const h = harness();
      const song = score();
      song.parts[0].measures.push(structuredClone(song.parts[0].measures[0]));
      await h.player.setSong(song);
      await h.player.configure({ speed: 95, countIn: true });
      h.holdPreparation();
      const first = h.player.playMeasureLoop(0, 0, 75);
      await flushMicrotasks();
      expect(h.pending).toHaveLength(1);
      const clear = action === "clear loop";
      const speed = action === "another bookmark" ? 125 : undefined;
      const next = clear ? h.player.configure({ loop: null }) : h.player.playMeasureLoop(1, 1, speed);
      await flushMicrotasks();
      h.cancelPreparation();
      await flushMicrotasks();
      h.flushPreparation();
      await Promise.all([first, next]);
      expect(h.starts()).toHaveLength(1);
      expect(h.starts()[0].playback).toMatchObject({
        loop: clear ? null : [2000, 4000], speed: speed ?? 95, countIn: !clear,
      });
      expect(h.player.speedIsLoopOnly).toBe(speed !== undefined);
      expect(h.player.scoreSpeed).toBe(95);
    },
  );

  it("does not resume the selected passage if paused during audio preparation", async () => {
    const h = harness();
    await h.player.setSong(score());
    h.holdPreparation();
    const pending = h.player.playMeasureLoop(0, 0);
    await flushMicrotasks();
    expect(h.pending).toHaveLength(1);
    h.player.pause();
    h.flushPreparation();
    await pending;
    expect(h.player.playing).toBe(false);
    expect(h.starts()).toHaveLength(0);
    expect(h.player.position).toEqual({ cursor: 0, loopStart: 0, loopEnd: 0 });
  });

  it("restores the previous paused practice position and speed when a new loop is cancelled during preparation", async () => {
    const h = harness();
    const song = score();
    song.parts[0].measures.push(structuredClone(song.parts[0].measures[0]));
    await h.player.setSong(song);
    await h.player.restoreMeasureLoop(0, 0, 0.25, false, { speed: 85 });
    h.holdPreparation();
    const pending = h.player.playMeasureLoop(1, 1, 125);
    await flushMicrotasks();
    expect(h.player.speed).toBe(125);
    h.player.pause();
    expect(h.player.speed).toBe(85);
    expect(h.player.position).toEqual({ cursor: 500, loopStart: 0, loopEnd: 2000 });
    h.flushPreparation();
    await pending;
    expect(h.starts()).toHaveLength(0);
    await h.player.play();
    expect(h.starts()[0].playback).toMatchObject({ speed: 85, position: 500, loop: [0, 2000] });
  });

  it.each(["releaseAudio", "destroy"] as const)("does not recreate a worker after %s races a compile reply", async action => {
    const h = harness();
    const loading = h.player.setSong(score());
    const waiting = h.player.synchronizeTimeline();
    const preparing = h.player.prepareAudio();
    // The worker replied, but its promise continuations have not yet run.
    await Promise.resolve();
    await Promise.all([h.player[action](), loading, waiting, preparing]);
    expect(h.requests.map(message => message.type)).toEqual(["compile", "stop"]);
    expect(h.endpoint.terminate).toHaveBeenCalledOnce();
    if (action === "releaseAudio") {
      await h.player.play();
      expect(h.starts()).toHaveLength(1);
    }
  });

  it("does not let a waiting prepare reacquire a worker after release", async () => {
    const h = harness();
    await h.player.setSong(score());
    h.holdPreparation();
    const first = h.player.prepareAudio();
    await flushMicrotasks();
    const second = h.player.prepareAudio();
    await h.player.releaseAudio();
    await Promise.all([first, second]);
    expect(
      h.requests.filter((request) => request.type === "compile"),
    ).toHaveLength(1);
    expect(h.endpoint.terminate).toHaveBeenCalledOnce();
  });

  it("rejects later work on a failed worker rather than leaving it pending", async () => {
    const h = harness();
    await h.player.setSong(score());
    h.failWorker();
    await expect(h.player.prepareAudio()).rejects.toThrow("worker crashed");
  });

  it("cleans up an output when initial PCM production rejects", async () => {
    const h = harness();
    await h.player.setSong(score());
    h.failRender();
    await expect(h.player.play()).rejects.toThrow("render failed");
    expect(h.player.playing).toBe(false);
    expect(h.outputs[0].disconnect).toHaveBeenCalledOnce();
    expect(h.outputs[0].port.close).toHaveBeenCalledOnce();
    expect(h.outputs[0].port.onmessage).toBeNull();
  });

  it("does not restart playback when paused during a pending configuration", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.play();
    h.holdPreparation();
    const changing = h.player.configure({ speed: 150, mix: [{ volume: 75, muted: false, solo: false }] });
    await flushMicrotasks();
    expect(h.pending).toHaveLength(1);
    h.player.pause();
    h.flushPreparation();
    await changing;
    expect(h.player.playing).toBe(false);
    expect(h.starts()).toHaveLength(1);
  });

  it("ignores a processor failure from a replaced output node", async () => {
    const h = harness();
    await h.player.setSong(score());
    await h.player.play();
    const previous = h.outputs[0];
    await h.player.configure({ speed: 150 });
    previous.onprocessorerror!();
    expect(h.player.playing).toBe(true);
  });
});

it("synchronizes an adopted document timeline without preparing banks or opening audio output", async () => {
  const h = harness(), original = score();
  original.parts[0].measures = Array.from({ length: 3 }, () => structuredClone(original.parts[0].measures[0]));
  await h.player.setSong(original);
  await h.player.seek(5000);
  await h.player.configure({ loop: [1000, 5500], mix: [{ volume: 47, muted: true, solo: false }] });
  h.requests.length = 0;
  await h.player.updateSong(score(), { session: 2 });
  await h.player.synchronizeTimeline();
  expect(h.player.duration).toBe(2000);
  expect(h.player.position).toEqual({ cursor: 2000, loopStart: 0, loopEnd: 0 });
  expect(h.player.mix).toEqual([{ volume: 47, muted: true, solo: false }]);
  expect(h.requests.filter(request => request.type === "compile")).toHaveLength(1);
  expect(h.requests.some(request => request.type === "prepare" || request.type === "start")).toBe(false);
  expect(h.outputs).toHaveLength(0);
});
