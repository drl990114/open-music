import { afterEach, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { createIndependentScorePlayer } from "../packages/engine/src/independent/player.ts";
import type { IndependentAudioPlayer } from "../packages/engine/src/independent/audio.ts";
import type { IndependentNotationView } from "../packages/engine/src/independent/notation.ts";
import { createPlayerFixtureScore } from "./independent-score-fixture.ts";
import type { ScorePlayer, ScoreSelection, SongDocument, TrackMix } from "@local-score/engine";
import type { IndependentNotationConfiguration } from "../packages/engine/src/independent/notation.ts";

const players: ScorePlayer[] = [];
function ensemble() {
  const song = createPlayerFixtureScore();
  song.parts.push({ ...structuredClone(song.parts[0]), partId: 8, name: "Second guitar" });
  return song;
}
afterEach(async () => {
  await Promise.all(players.splice(0).map((player) => player.destroy()));
  vi.unstubAllGlobals();
});
function setup(readOnly = false) {
  const dom = new JSDOM("<main/>", { url: "https://local.example/" });
  vi.stubGlobal("ResizeObserver", undefined);
  class Audio extends EventTarget {
    cursor = 0;
    duration = 1000;
    playing = false;
    speed = 100;
    metronome = false;
    countIn = false;
    mix: TrackMix[] = [];
    position = { cursor: 0, loopStart: 0, loopEnd: 0 };
    outputLevel = 0;
    soundfont = { name: "test", sf2Url: "/font.sf2", gain: 1 };
    trackSoundfonts = {};
    status = "ready";
    setSong = vi.fn(async (_song: SongDocument) => {});
    updateSong = vi.fn(async (_song: SongDocument, _change: unknown) => {});
    configure = vi.fn(async () => {});
    selectTrack = vi.fn(async () => {});
    pause = vi.fn(() => {
      this.playing = false;
    });
    play = vi.fn(async () => {
      this.playing = true;
    });
    playMeasureLoop = vi.fn(async (_startMeasure: number, _endMeasure: number) => {});
    seek = vi.fn(async (value: number) => {
      this.cursor = value;
    });
    prepareAudio = vi.fn(async () => {});
    synchronizeTimeline = vi.fn(async () => {});
    releaseAudio = vi.fn(async () => {});
    destroy = vi.fn(async () => {});
    positionAt = vi.fn((_milliseconds: number, _partId: number): ScoreSelection | undefined => undefined);
    timeAt = vi.fn((_selection: ScoreSelection) => 0);
  }
  const audio = new Audio();
  const view = {
    render: vi.fn(async () => ({ lineCount: 1, diagnostics: [] })),
    setContextSelection: vi.fn(),
    setTheme: vi.fn(),
    moveCursor: vi.fn(),
    destroy: vi.fn(),
  };
  let notationConfiguration!: IndependentNotationConfiguration;
  const player = createIndependentScorePlayer(
    {
      container: dom.window.document.querySelector("main")!,
      readOnly,
      assets: {
        soundfont: audio.soundfont,
        playbackWorklet: "/pcm.js",
        samples: {
          counts: Array.from({ length: 8 }, (_, i) => `/count${i}.wav`),
        },
      },
    },
    {
      audio: () => audio as unknown as IndependentAudioPlayer,
      notation: (options) => {
        notationConfiguration = options;
        return view as unknown as IndependentNotationView;
      },
    },
  );
  players.push(player);
  return { player, audio, view, notationConfiguration };
}

it("applies follow toggles before another audio position update", async () => {
  const { player, audio, view } = setup();
  await player.load(createPlayerFixtureScore());
  audio.playing = true;
  view.moveCursor.mockClear();
  const off = player.configure({ follow: false });
  const on = player.configure({ follow: true });
  expect(view.moveCursor.mock.calls.map((call) => call[1])).toEqual([
    false,
    true,
  ]);
  await Promise.all([off, on]);
});

it("resolves fixed loop endpoints once during cursor ticks and refreshes them on track or timeline changes", async () => {
  const { player, audio, view } = setup();
  const song = ensemble();
  await player.load(song);
  const ids = song.parts.map(part => part.partId);
  let measure = 0;
  audio.positionAt.mockImplementation((ms, partId) => ({
    partId, measure, voice: 0, beat: ms === 100 ? 0 : 1, string: 0,
  }));
  audio.position = { cursor: 250, loopStart: 100, loopEnd: 800 };
  audio.positionAt.mockClear();
  for (let tick = 0; tick < 10; tick++) {
    audio.cursor = 250 + tick;
    audio.dispatchEvent(new Event("position"));
  }
  expect(audio.positionAt).toHaveBeenCalledTimes(12);
  expect(view.moveCursor.mock.lastCall![2].start).toMatchObject({ partId: ids[0], measure: 0 });
  await player.configure({ visibleTrackIds: [ids[1]] });
  expect(view.moveCursor.mock.lastCall![2].end).toMatchObject({ partId: ids[1] });
  measure = 1;
  audio.dispatchEvent(new Event("change"));
  expect(view.moveCursor.mock.lastCall![2].start).toMatchObject({ partId: ids[1], measure });
  audio.position.loopEnd = audio.position.loopStart = 0;
  audio.dispatchEvent(new Event("position"));
  expect(view.moveCursor.mock.lastCall![2]).toBeUndefined();
});

it("a superseded layout reply cannot replace current geometry or document", async () => {
  const { player, view } = setup();
  let resolve!: (value: { lineCount: number; diagnostics: [] }) => void;
  view.render.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const first = player.load(createPlayerFixtureScore());
  const next = createPlayerFixtureScore();
  next.title = "second session";
  await player.load(next);
  resolve({ lineCount: 500, diagnostics: [] });
  await first;
  expect(player.getState().song?.title).toBe(next.title);
  expect(player.getState().lineCount).toBe(1);
});

it("destroy is idempotent and releases per-instance adapters", async () => {
  const first = setup(),
    second = setup();
  await first.player.destroy();
  await first.player.destroy();
  expect(first.audio.destroy).toHaveBeenCalledTimes(1);
  expect(first.view.destroy).toHaveBeenCalledTimes(1);
  await expect(first.player.load(createPlayerFixtureScore())).rejects.toThrow("已销毁");
  await second.player.load(createPlayerFixtureScore());
  expect(second.player.getState().phase).toBe("ready");
});

it("a slow earlier audio configuration cannot overwrite later presentation settings", async () => {
  const { player, audio } = setup();
  await player.load(createPlayerFixtureScore());
  let resolve!: () => void;
  audio.configure.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
  );
  const pending = player.configure({ scale: 1.2, theme: "dark", speed: 90 });
  await player.configure({ scale: 1.4, theme: "light" });
  resolve();
  await pending;
  expect(player.getState()).toMatchObject({ scale: 1.4, theme: "light" });
});

it("restores the selected non-default track consistently in the editor, notation and audio", async () => {
  const { player, view, audio } = setup();
  const song = createPlayerFixtureScore();
  const partId = song.parts[1].partId;
  const selection = { partId, measure: 1, voice: 0, beat: 0, string: 2 };
  await player.load(song, { selection });
  const state = player.getState();
  expect(state.trackId).toBe(partId);
  expect(state.editor?.selection).toEqual(selection);
  expect(view.render).toHaveBeenLastCalledWith(
    state.song,
    partId,
    expect.anything(),
  );
  expect(audio.selectTrack).toHaveBeenLastCalledWith(partId, false);
});

it("filters multi-track notation in score order without changing audio, the document or playback position", async () => {
  const { player, audio, view } = setup();
  await player.load(ensemble());
  const before = player.getState();
  const ids = before.song!.parts.map((part) => part.partId);
  expect(before.visibleTrackIds).toEqual(ids);
  audio.cursor = 350;
  audio.playing = true;
  audio.mix = ids.map((_id, index) => ({ volume: 90 - index, muted: index === 0, solo: index === 1 }));
  const mix = structuredClone(audio.mix);
  audio.position = { cursor: 350, loopStart: 100, loopEnd: 800 };
  audio.selectTrack.mockClear(); audio.configure.mockClear(); audio.pause.mockClear();
  const selected = [ids[2], ids[1]];
  await player.configure({ scoreView: "full", visibleTrackIds: selected });
  selected.pop();
  expect(player.getState()).toMatchObject({
    scoreView: "full", visibleTrackIds: [ids[1], ids[2]], cursor: 350, playing: true, mix,
  });
  expect(player.getState().song).toBe(before.song);
  expect(player.getState().editor?.revision).toBe(before.editor?.revision);
  expect(view.render).toHaveBeenLastCalledWith(before.song, before.trackId,
    expect.objectContaining({ scoreView: "full", visibleTrackIds: [ids[1], ids[2]] }));
  expect(audio.positionAt).toHaveBeenCalledWith(350, ids[1]);
  expect(audio.positionAt).toHaveBeenCalledWith(100, ids[1]);
  expect(audio.positionAt).toHaveBeenCalledWith(800, ids[1]);
  expect(audio.selectTrack).not.toHaveBeenCalled();
  expect(audio.configure).not.toHaveBeenCalled();
  expect(audio.pause).not.toHaveBeenCalled();
  await player.configure({ visibleTrackIds: [ids[2]] });
  expect(player.getState()).toMatchObject({ scoreView: "full", visibleTrackIds: [ids[2]] });
  expect(() => (player.getState().visibleTrackIds as number[]).push(ids[0])).toThrow();
});

it("rejects empty, duplicate and unknown visibility selections before changing presentation or audio", async () => {
  const { player, audio, view } = setup();
  await expect(player.configure({ visibleTrackIds: [0] })).rejects.toThrow("曲谱尚未载入");
  await player.load(createPlayerFixtureScore());
  const before = player.getState();
  audio.configure.mockClear(); audio.selectTrack.mockClear(); view.render.mockClear();
  for (const ids of [[], [-999], [before.trackId, before.trackId], [before.trackId + 0.5], Array<number>(1)]) {
    await expect(player.configure({ visibleTrackIds: ids, scoreView: "track", scale: 1.5, speed: 70 })).rejects.toThrow("可见音轨");
    expect(player.getState()).toMatchObject({ scoreView: "full", visibleTrackIds: before.visibleTrackIds, scale: 1 });
  }
  expect(view.render).not.toHaveBeenCalled();
  expect(audio.configure).not.toHaveBeenCalled();
  expect(audio.selectTrack).not.toHaveBeenCalled();
});

it("retains the multi-track subset across isolated-track presentation", async () => {
  const { player, audio } = setup();
  await player.load(ensemble());
  const ids = player.getState().song!.parts.map((part) => part.partId);
  await player.configure({ visibleTrackIds: [ids[2], ids[1]] });
  audio.cursor = 600;
  await player.configure({ scoreView: "track" });
  expect(player.getState()).toMatchObject({ scoreView: "track", trackId: ids[1], visibleTrackIds: [ids[1]], cursor: 600 });
  expect(player.getState().editor?.selection.partId).toBe(ids[1]);
  await player.selectTrack(ids[2]);
  await player.configure({ scoreView: "full" });
  expect(player.getState().visibleTrackIds).toEqual([ids[1], ids[2]]);
  await player.configure({ scoreView: "full" });
  expect(player.getState()).toMatchObject({ scoreView: "full", visibleTrackIds: [ids[1], ids[2]] });
});

it("keeps a short visible part's playhead and seek on the padded score timeline", async () => {
  const { player, audio, view, notationConfiguration } = setup();
  const song = createPlayerFixtureScore();
  const short = song.parts[1];
  short.measures = short.measures.slice(0, 1);
  await player.load(song);
  await player.configure({ visibleTrackIds: [short.partId] });
  const selection = { partId: short.partId, measure: 2, voice: 0, beat: 0, string: 0 };
  audio.positionAt.mockImplementation((_milliseconds, id) => ({
    ...selection, partId: id, measure: id === short.partId ? 0 : 2,
  }));
  audio.cursor = 700;
  await player.configure({ follow: true });
  expect(view.moveCursor).toHaveBeenLastCalledWith(selection, false, undefined);
  audio.timeAt.mockReturnValue(700);
  notationConfiguration.onSeek(selection);
  expect(audio.timeAt).toHaveBeenLastCalledWith({ ...selection, partId: song.parts[0].partId });
  expect(audio.seek).toHaveBeenLastCalledWith(700);
});


it("publishes context selection independently of score revision, playback and notation work", async () => {
  const { player, audio, view, notationConfiguration } = setup();
  await player.load(createPlayerFixtureScore());
  const before = player.getState(), selected = vi.fn();
  player.on("selection", selected);
  audio.pause.mockClear(); audio.seek.mockClear(); view.render.mockClear();
  const selection = { partId: before.song!.parts[0].partId, startMeasure: 0, endMeasure: 1 };
  notationConfiguration.onContextSelection!(selection);
  expect(player.getState().contextSelection).toEqual(selection);
  expect(selected).toHaveBeenLastCalledWith(selection);
  selection.endMeasure = 2;
  expect(player.getState().contextSelection?.endMeasure).toBe(1);
  expect(player.getState().song).toBe(before.song);
  expect(player.getState().editor?.revision).toBe(before.editor?.revision);
  expect(audio.pause).not.toHaveBeenCalled(); expect(audio.seek).not.toHaveBeenCalled(); expect(view.render).not.toHaveBeenCalled();
  expect(view.setContextSelection).toHaveBeenLastCalledWith(expect.objectContaining({ endMeasure: 1 }), true);
  player.setContextSelection(undefined);
  expect(selected).toHaveBeenLastCalledWith(undefined);
  expect(player.getState().contextSelection).toBeUndefined();
});

it("preserves keyboard focus through layout but explicitly locating the same passage reveals its start", async () => {
  const { player, notationConfiguration, view } = setup();
  await player.load(createPlayerFixtureScore());
  const selection = { partId: player.getState().trackId, startMeasure: 0, endMeasure: 2 };
  notationConfiguration.onContextSelection!(selection, { measure: 2 });
  expect(view.setContextSelection).toHaveBeenLastCalledWith(selection, { measure: 2 });
  let finish!: (result: { lineCount: number; diagnostics: [] }) => void;
  view.render.mockImplementationOnce(() => new Promise(done => { finish = done; }));
  const resize = player.configure({ scale: 1.2 });
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  view.setContextSelection.mockClear();
  const next = { ...selection, endMeasure: 1 };
  notationConfiguration.onContextSelection!(next, { measure: 1 });
  expect(view.setContextSelection).not.toHaveBeenCalled();
  finish({ lineCount: 2, diagnostics: [] });
  await resize;
  expect(view.setContextSelection).toHaveBeenLastCalledWith(next, { measure: 1 });
  player.setContextSelection(next);
  expect(view.setContextSelection).toHaveBeenLastCalledWith(next, true);
});

it("rejects invalid context ranges without replacing the valid selection", async () => {
  const { player } = setup();
  await player.load(createPlayerFixtureScore());
  const partId = player.getState().trackId, selection = { partId, startMeasure: 0, endMeasure: 0 };
  player.setContextSelection(selection);
  for (const invalid of [{ ...selection, partId: -999 }, { ...selection, startMeasure: -1 }, { ...selection, startMeasure: .5 }, { ...selection, endMeasure: 9999 }, { ...selection, startMeasure: 1 }]) {
    expect(() => player.setContextSelection(invalid)).toThrow("小节范围");
    expect(player.getState().contextSelection).toEqual(selection);
  }
});

it("starts a loop for the selected score passage on demand and clears the available selection on replacement", async () => {
  const { player, audio } = setup();
  const song = createPlayerFixtureScore();
  await player.load(song);
  await expect(player.playContextSelectionLoop()).rejects.toThrow("请先选择");

  const selection = { partId: song.defaultTrack, startMeasure: 1, endMeasure: 2 };
  player.setContextSelection(selection);
  expect(audio.playMeasureLoop).not.toHaveBeenCalled();
  await player.playContextSelectionLoop();
  expect(audio.playMeasureLoop).toHaveBeenCalledExactlyOnceWith(1, 2);
  expect(player.getState().contextSelection).toEqual(selection);

  await player.replaceDocument(song);
  await expect(player.playContextSelectionLoop()).rejects.toThrow("请先选择");
  expect(audio.playMeasureLoop).toHaveBeenCalledTimes(1);
});

it("validates a requested bookmark before playing and retains the requested range during preparation", async () => {
  const { player, audio } = setup();
  const song = ensemble();
  await player.load(song);
  const saved = { partId: 8, startMeasure: 0, endMeasure: 1 };
  for (const target of [{ ...saved, partId: -1 }, { ...saved, endMeasure: 999 }, { ...saved, startMeasure: 0.5 }]) {
    await expect(player.playContextSelectionLoop(target, 75)).rejects.toThrow("请选择有效的小节范围");
  }
  expect(audio.playMeasureLoop).not.toHaveBeenCalled();
  const pending = player.playContextSelectionLoop(saved, 75);
  saved.startMeasure = 1;
  await pending;
  expect(player.getState().contextSelection).toEqual({ partId: 8, startMeasure: 0, endMeasure: 1 });
  expect(audio.playMeasureLoop).toHaveBeenCalledExactlyOnceWith(0, 1, 75);
});

it.each(["selection", "view", "document", "pause", "release", "clear", "another loop"] as const)(
  "does not reveal an older bookmark after a newer %s", async action => {
    const { player, audio } = setup();
    const song = ensemble();
    await player.load(song);
    const original = { partId: song.defaultTrack, startMeasure: 0, endMeasure: 0 };
    const target = { partId: 8, startMeasure: 1, endMeasure: 2 };
    player.setContextSelection(original);
    let resolve!: () => void;
    audio.playMeasureLoop.mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
    const pending = player.playContextSelectionLoop(target, 85);
    expect(player.getState().contextSelection).toEqual(original);
    if (action === "selection") player.setContextSelection(undefined);
    if (action === "view") await player.configure({ visibleTrackIds: [song.defaultTrack] });
    if (action === "document") await player.replaceDocument(ensemble());
    if (action === "pause") player.pause();
    if (action === "release") await player.releaseAudio();
    if (action === "clear") await player.configure({ loop: null });
    if (action === "another loop") await player.playContextSelectionLoop({ ...original, endMeasure: 1 }, 100);
    const before = player.getState();
    resolve();
    await pending;
    expect(player.getState().contextSelection).toEqual(before.contextSelection);
    expect(player.getState().visibleTrackIds).toEqual(before.visibleTrackIds);
  },
);

it("locates a hidden passage in isolated-track view after layout without changing playback or the saved multi-track subset", async () => {
  const { player, audio, view } = setup();
  await player.load(ensemble());
  const ids = player.getState().song!.parts.map(part => part.partId);
  await player.configure({ visibleTrackIds: [ids[1], ids[2]] });
  await player.selectTrack(ids[2]);
  audio.cursor = 450; audio.playing = true;
  audio.mix = ids.map((_, index) => ({ volume: 70 + index, muted: index === 1, solo: index === 2 }));
  const before = player.getState();
  let finish!: (result: { lineCount: number; diagnostics: [] }) => void;
  view.render.mockImplementationOnce(() => new Promise(done => { finish = done; }));
  view.setContextSelection.mockClear(); view.moveCursor.mockClear();
  audio.pause.mockClear(); audio.seek.mockClear(); audio.configure.mockClear(); audio.selectTrack.mockClear();
  const selection = { partId: ids[0], startMeasure: 1, endMeasure: 2 };
  player.setContextSelection(selection);
  expect(player.getState()).toMatchObject({ scoreView: "track", trackId: ids[0], visibleTrackIds: [ids[0]], contextSelection: selection });
  expect(view.setContextSelection).not.toHaveBeenCalled();
  expect(audio.selectTrack).not.toHaveBeenCalled();
  finish({ lineCount: 3, diagnostics: [] });
  await vi.waitFor(() => expect(view.setContextSelection).toHaveBeenLastCalledWith(selection, true));
  expect(view.setContextSelection.mock.invocationCallOrder.at(-1)).toBeGreaterThan(view.moveCursor.mock.invocationCallOrder.at(-1)!);
  expect(player.getState()).toMatchObject({ cursor: 450, playing: true, mix: before.mix });
  expect(player.getState().song).toBe(before.song);
  expect(player.getState().editor?.revision).toBe(before.editor?.revision);
  expect(audio.pause).not.toHaveBeenCalled(); expect(audio.seek).not.toHaveBeenCalled(); expect(audio.configure).not.toHaveBeenCalled();
  await player.configure({ scoreView: "full" });
  expect(player.getState().visibleTrackIds).toEqual([ids[1], ids[2]]);
});

it("locates the same passage again after its multi-track part was hidden, retaining other visible tracks and audio", async () => {
  const { player, audio, view } = setup();
  await player.load(ensemble());
  const ids = player.getState().song!.parts.map(part => part.partId);
  const selection = { partId: ids[0], startMeasure: 0, endMeasure: 1 };
  player.setContextSelection(selection);
  await player.configure({ visibleTrackIds: [ids[2]] });
  const before = player.getState();
  audio.selectTrack.mockClear(); audio.configure.mockClear(); audio.pause.mockClear(); audio.seek.mockClear();
  view.setContextSelection.mockClear();
  player.setContextSelection(selection);
  expect(player.getState()).toMatchObject({ scoreView: "full", visibleTrackIds: [ids[0], ids[2]], contextSelection: selection });
  await vi.waitFor(() => expect(view.setContextSelection).toHaveBeenLastCalledWith(selection, true));
  expect(view.render).toHaveBeenLastCalledWith(before.song, before.trackId, expect.objectContaining({ scoreView: "full", visibleTrackIds: [ids[0], ids[2]] }));
  expect(player.getState().song).toBe(before.song);
  expect(player.getState().editor?.revision).toBe(before.editor?.revision);
  expect(audio.selectTrack).not.toHaveBeenCalled(); expect(audio.configure).not.toHaveBeenCalled();
  expect(audio.pause).not.toHaveBeenCalled(); expect(audio.seek).not.toHaveBeenCalled();
});

it("does not restore a cleared passage when a pending locate layout completes", async () => {
  const { player, view } = setup();
  await player.load(ensemble());
  const ids = player.getState().song!.parts.map(part => part.partId);
  await player.configure({ visibleTrackIds: [ids[2]] });
  let finish!: (result: { lineCount: number; diagnostics: [] }) => void;
  view.render.mockImplementationOnce(() => new Promise(done => { finish = done; }));
  view.setContextSelection.mockClear();
  player.setContextSelection({ partId: ids[0], startMeasure: 0, endMeasure: 1 });
  player.setContextSelection(undefined);
  finish({ lineCount: 3, diagnostics: [] });
  await vi.waitFor(() => expect(player.getState().lineCount).toBe(3));
  expect(player.getState().contextSelection).toBeUndefined();
  expect(view.setContextSelection.mock.calls.every(([selection]) => selection === undefined)).toBe(true);
});

it("keeps passive preview gestures disabled while allowing historical context highlighting", async () => {
  const { player, notationConfiguration } = setup(true);
  await player.load(createPlayerFixtureScore());
  const original = player.getState().song;
  player.setContextSelection({ partId: player.getState().trackId, startMeasure: 0, endMeasure: 0 });
  expect(notationConfiguration.contextSelection).toBe(false);
  expect(player.getState().contextSelection).toEqual({ partId: player.getState().trackId, startMeasure: 0, endMeasure: 0 });
  expect(player.getState().song).toBe(original);
  for (const method of ["setEditing", "selectNote", "moveSelection", "edit", "copyBeat", "undo", "redo"]) expect(method in player).toBe(false);
});

it("loads saved revision metadata and clears stale context when a new document is adopted", async () => {
  const { player, audio } = setup();
  await player.load(createPlayerFixtureScore());
  const before = player.getState();
  player.setContextSelection({ partId: before.trackId, startMeasure: 0, endMeasure: 1 });
  const song = structuredClone(before.song) as SongDocument; song.title = "AI candidate";
  const selection = vi.fn(); player.on("selection", selection);
  await player.load(song, { documentIdentity: before.documentIdentity, documentRevision: 4, selection: before.editor?.selection });
  expect(player.getState().song?.title).toBe("AI candidate");
  expect(player.getState().documentIdentity).toEqual(before.documentIdentity);
  expect(player.getState().editor).toMatchObject({ revision: 4 });
  expect(player.getState().contextSelection).toBeUndefined();
  expect(selection).toHaveBeenLastCalledWith(undefined);
  expect(audio.setSong).toHaveBeenCalledTimes(2);
  await expect(player.load(song, { documentRevision: -1 })).rejects.toThrow("版本无效");
  expect(player.getState().editor?.revision).toBe(4);
});

it("adopts candidate documents through audio reconciliation while retaining compatible presentation and user mixing", async () => {
  const { player, audio, view } = setup();
  const original = ensemble();
  await player.load(original);
  const ids = original.parts.map(part => part.partId);
  await player.configure({ visibleTrackIds: [ids[1], ids[2]], theme: "dark", scale: 1.2, follow: false });
  await player.selectTrack(ids[2]);
  await player.configure({ scoreView: "full" });
  const before = player.getState();
  audio.mix = ids.map((_, index) => ({ volume: 80 + index, muted: index === 1, solo: index === 2 }));
  const mix = structuredClone(audio.mix);
  const fonts = { [ids[2]]: { name: "Custom bass", sf2Url: "https://local.example/custom.sf2", gain: .8 } };
  audio.trackSoundfonts = fonts;
  audio.cursor = 450;
  audio.position = { cursor: 450, loopStart: 100, loopEnd: 800 };
  const next = structuredClone(original); next.title = "AI revision";
  player.setContextSelection({ partId: ids[2], startMeasure: 0, endMeasure: 1 });
  await player.replaceDocument(next, { documentIdentity: before.documentIdentity, documentRevision: 9 });
  expect(audio.setSong).toHaveBeenCalledOnce();
  expect(audio.updateSong).toHaveBeenLastCalledWith(player.getState().song, expect.objectContaining({ session: expect.any(Number) }));
  expect(audio.synchronizeTimeline).toHaveBeenCalledOnce();
  expect(audio.prepareAudio).not.toHaveBeenCalled();
  expect(player.getState()).toMatchObject({ scoreView: "full", visibleTrackIds: [ids[1], ids[2]], trackId: ids[2], theme: "dark", scale: 1.2, follow: false, mix, trackSoundfonts: fonts, cursor: 450, editor: { revision: 9 } });
  expect(player.getState().sourceIdentity).toEqual(before.sourceIdentity);
  expect(player.getState().contextSelection).toBeUndefined();
  expect(view.render).toHaveBeenLastCalledWith(player.getState().song, ids[2], expect.objectContaining({ scoreView: "full", visibleTrackIds: [ids[1], ids[2]] }));

  next.parts = next.parts.filter(part => part.partId !== ids[1]);
  await player.replaceDocument(next);
  expect(player.getState().visibleTrackIds).toEqual([ids[2]]);
  expect(player.getState().trackId).toBe(ids[2]);
  await player.load(original);
  expect(player.getState().visibleTrackIds).toEqual(ids);
  expect(audio.setSong).toHaveBeenCalledTimes(2);
});
