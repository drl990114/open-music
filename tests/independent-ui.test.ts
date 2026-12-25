import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerOptions, SongDocument } from "@local-score/engine";
import { TrackPreferences } from "@local-score/player-ui/track-preferences";
import { createIndependentScorePlayer } from "../packages/engine/src/independent/player.ts";
import type { IndependentAudioPlayer } from "../packages/engine/src/independent/audio.ts";
import type { IndependentNotationView } from "../packages/engine/src/independent/notation.ts";
import { bindInput } from "../packages/player-ui/src/ui/input-controls.ts";
import { bindPlayback } from "../packages/player-ui/src/ui/playback-controls.ts";
import { bindTracks } from "../packages/player-ui/src/ui/tracks.ts";
import { createShell } from "../packages/player-ui/src/ui/shell.ts";
import type { PlayerHost, PlayerRecordingPlayback } from "../packages/player-ui/src/host.ts";
import { createPlayerFixtureScore } from "./independent-score-fixture.ts";
import { createWelcomeScore, WELCOME_SCORE_TITLES } from "@local-score/engine/welcome-score";
import { loadSnapshot } from "../packages/player-ui/src/input";
import { defaultSoundfont } from "../packages/player-ui/src/soundfonts.ts";
import { mountPlayer } from "../packages/player-ui/src/mount-player.ts";
import { createIndependentPlayerAssets } from "../packages/player-ui/src/independent-assets.ts";



vi.mock("@floating-ui/dom", () => ({
  autoUpdate: (
    _trigger: HTMLElement,
    _menu: HTMLElement,
    update: () => void,
  ) => {
    update();
    return () => {};
  },
  computePosition: async () => ({ x: 0, y: 0 }),
  flip: vi.fn(),
  shift: vi.fn(),
  offset: vi.fn(),
  size: vi.fn(),
}));

// Exercise the real SDK, shared shell and playback controls with only device
// adapters faked. Drag geometry is covered by the notation tests.
let dom: JSDOM;
const cleanup: Array<() => Promise<void> | void> = [];
beforeEach(() => {
  dom = new JSDOM("<body></body>", {
    url: "https://localhost/player",
    pretendToBeVisual: true,
  });
  for (const name of [
    "window",
    "document",
    "Node",
    "Element",
    "HTMLElement",
    "AbortController",
    "File",
  ] as const)
    vi.stubGlobal(name, name === "window" ? dom.window : dom.window[name]);
  vi.stubGlobal("ResizeObserver", undefined);
  vi.stubGlobal("indexedDB", undefined);
  dom.window.matchMedia = (query) =>
    ({
      matches: query.includes("min-width"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList;
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new dom.window.Event("close"));
  };
});
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
  dom.window.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function fixture({ load = true, withInput = false, withPlayback = false, host, contextSelection }: { load?: boolean; withInput?: boolean; withPlayback?: boolean; host?: PlayerHost; contextSelection?: boolean } = {}) {
  const root = document.createElement("div");
  document.body.append(root);
  const shell = createShell(root, { contextSelection, host });
  class Audio extends dom.window.EventTarget {
    cursor = 0;
    duration = 10000;
    playing = false;
    speed = 100;
    metronome = false;
    countIn = false;
    mix: Array<{ volume: number; solo: boolean; muted: boolean }> = [];
    position = { cursor: 0, loopStart: 0, loopEnd: 0 };
    outputLevel = 0;
    soundfont = { ...defaultSoundfont };
    trackSoundfonts = {};
    status = "ready";
    setSong = vi.fn(async (song: SongDocument) => {
      this.mix = song.parts.map(() => ({
        volume: 100,
        solo: false,
        muted: false,
      }));
    });
    updateSong = vi.fn(async (_song: SongDocument, _changes: unknown) => {});
    synchronizeTimeline = vi.fn(async () => {});
    configure = vi.fn(async ({ mix }: PlayerOptions) => {
      if (mix) {
        this.mix = structuredClone(mix);
        this.dispatchEvent(new dom.window.Event("change"));
      }
    });
    selectTrack = vi.fn(async () => {});
    pause = vi.fn(() => {
      this.playing = false;
    });
    play = vi.fn(async () => {
      this.playing = true;
    });
    seek = vi.fn(async (value: number) => {
      this.cursor = value;
    });
    prepareAudio = vi.fn(async () => {});
    releaseAudio = vi.fn(async () => {});
    destroy = vi.fn(async () => {});
    positionAt = () => undefined;
    timeAt = ({ measure, beat }: { measure: number; beat: number }) =>
      measure * 2000 + beat * 500;
  }
  const audio = new Audio();
  const view = {
    render: vi.fn(async () => ({ lineCount: 1, diagnostics: [] })),
    setContextSelection: vi.fn(),
    setTheme: vi.fn(),
    moveCursor: vi.fn(),
    destroy: vi.fn(),
  };
  const player = createIndependentScorePlayer(
    {
      container: shell.element("score"),
      contextSelection,
      assets: {
        soundfont: audio.soundfont,
        playbackWorklet: "/pcm.js",
        samples: {
          counts: Array.from({ length: 8 }, (_, index) => `/count${index}.wav`),
        },
      },
    },
    {
      audio: () => audio as unknown as IndependentAudioPlayer,
      notation: () => view as unknown as IndependentNotationView,
    },
  );
  const input = withInput ? bindInput(shell, player, vi.fn(), { host }) : undefined;
  const playback = withPlayback ? bindPlayback(shell, player, host?.recording, !!host?.mountRecordingView) : undefined;
  let disposed = false;
  const destroy = async () => {
    if (disposed) return;
    disposed = true;
    playback?.destroy();
    input?.destroy();
    shell.destroy();
    await player.destroy();
    root.remove();
  };
  cleanup.push(destroy);
  if (load) {
    if (input) await input.loadSample("demo");
    else await player.load(createPlayerFixtureScore());
  }
  return { root, shell, player, audio, view, input, destroy };
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
function key(
  target: HTMLElement,
  key: string,
  options: KeyboardEventInit = {},
) {
  const event = new dom.window.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(event);
  target.dispatchEvent(
    new dom.window.KeyboardEvent("keyup", { key, bubbles: true, ...options }),
  );
  return event;
}
describe("project playback preferences", () => {
  beforeEach(() => { vi.stubGlobal("localStorage", dom.window.localStorage); });

  async function open(song: SongDocument, projectId = "original", preview = false) {
    const trackPreferences = new TrackPreferences(projectId, preview);
    const pane = await fixture({ load: false, withInput: true, host: { trackPreferences } });
    cleanup.push(bindTracks(pane.shell, pane.player, trackPreferences));
    await pane.input!.load(song);
    const row = (id: number) => pane.root.querySelector<HTMLElement>(`.track[data-part-id="${id}"]`)!;
    const select = (id: number) => row(id).querySelector<HTMLButtonElement>(".track-select")!.click();
    const toggle = () => pane.shell.element<HTMLInputElement>("full-score").click();
    return { ...pane, select, toggle, row };
  }

  it("restores single and multi-track choices on the first render without modifying the song", async () => {
    const song = createPlayerFixtureScore();
    const first = await open(song);
    await first.player.play();
    first.select(0);
    first.toggle();
    first.select(0);
    await settle();
    const reopened = await open(song);
    expect(reopened.view.render).toHaveBeenCalledExactlyOnceWith(expect.anything(), 0, expect.objectContaining({ scoreView: "track" }));
    expect(reopened.audio.selectTrack).toHaveBeenCalledExactlyOnceWith(0, true);
    expect(reopened.player.getState()).toMatchObject({ editor: { revision: 0 }, scoreView: "track", trackId: 0 });
    reopened.toggle();
    expect(reopened.player.getState()).toMatchObject({ scoreView: "full", visibleTrackIds: [1] });
    const full = await open(song);
    expect(full.view.render).toHaveBeenCalledExactlyOnceWith(expect.anything(), 0, expect.objectContaining({ scoreView: "full", visibleTrackIds: [1] }));
    expect(full.audio.selectTrack).toHaveBeenCalledExactlyOnceWith(0, false);
    full.toggle();
    expect(full.player.getState()).toMatchObject({ scoreView: "track", trackId: 0 });
    expect(song).toEqual(createPlayerFixtureScore());
  });

  it("keeps preview changes, automatic passage reveals and an identical copy out of the original's choices", async () => {
    const song = createPlayerFixtureScore();
    const original = await open(song);
    original.toggle();
    original.select(1);
    await settle();
    original.player.setContextSelection({ partId: 0, startMeasure: 0, endMeasure: 0 });
    expect(original.player.getState().trackId).toBe(0);
    const preview = await open(song, "original", true);
    expect(preview.player.getState().trackId).toBe(1);
    preview.toggle();
    preview.row(0).querySelector<HTMLButtonElement>('[data-mix="solo"]')!.click();
    const copy = await open(song, "copy");
    expect(copy.player.getState()).toMatchObject({ scoreView: "full", visibleTrackIds: [0, 1] });
    copy.select(1);
    const reopened = await open(song);
    expect(reopened.player.getState()).toMatchObject({ scoreView: "track", trackId: 1, song: { defaultTrack: 0 } });
    expect(reopened.player.getState().mix.every(track => !track.solo)).toBe(true);
  });

  it("keeps only manual gain overrides, mute and solo by part across reordering and mixer reset", async () => {
    const song = createPlayerFixtureScore();
    const first = await open(song);
    first.audio.mix[0].volume = 75;
    first.row(0).querySelector<HTMLButtonElement>('[data-mix="solo"]')!.click();
    first.row(1).querySelector<HTMLButtonElement>('[data-mix="muted"]')!.click();
    const slider = first.row(1).querySelector<HTMLInputElement>('input[type="range"]')!;
    slider.value = "42";
    slider.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    await new Promise<void>(resolve => dom.window.requestAnimationFrame(() => resolve()));
    const reordered = { ...song, title: "New title", parts: [...song.parts].reverse() };
    const reopened = await open(reordered);
    expect(reopened.player.getState().mix).toEqual([
      { volume: 42, muted: true, solo: false }, { volume: 100, muted: false, solo: true },
    ]);
    reopened.shell.element("reset-mix").click();
    const reset = await open(song);
    expect(reset.player.getState().mix).toEqual([
      { volume: 100, muted: false, solo: false }, { volume: 42, muted: false, solo: false },
    ]);
  });

  it("drops incompatible instruments and falls back to the default view if no selection survives", async () => {
    const song = createPlayerFixtureScore();
    song.parts.push({ ...structuredClone(song.parts[0]), partId: 7 });
    const first = await open(song);
    first.select(1);
    first.row(0).querySelector<HTMLButtonElement>('[data-mix="solo"]')!.click();
    song.parts[0].instrumentId = 29;
    const next = await open(song);
    expect(next.player.getState().visibleTrackIds).toEqual([7]);
    expect(next.player.getState().mix[0].solo).toBe(false);
    song.parts.pop();
    expect((await open(song)).player.getState().visibleTrackIds).toEqual([0, 1]);
  });

  it("continues playing with missing or unusable preference storage", async () => {
    const song = createPlayerFixtureScore();
    const first = await open(song);
    first.select(0);
    localStorage.setItem(localStorage.key(0)!, "{");
    const next = await open(song);
    expect(next.player.getState().visibleTrackIds).toEqual([0, 1]);
    vi.stubGlobal("localStorage", { getItem() { throw new Error("Denied"); }, setItem() { throw new Error("Full"); } });
    const blocked = await open(song);
    blocked.select(0);
    blocked.toggle();
    blocked.toggle();
    expect(blocked.player.getState().visibleTrackIds).toEqual([1]);
    await blocked.player.play();
    expect(blocked.player.getState().playing).toBe(true);
  });
});

describe("independent SDK with the selectable player UI", () => {
  it.each(["", "demo", "stairwell-dust", "watertower-last-train"])("opens the one bundled score from the player URL %s", async oldSample => {
    window.history.replaceState(null, "", oldSample ? `?sample=${oldSample}&import=1` : "?import=1");
    const { shell, player, input } = await fixture({ withInput: true, load: false });
    await input!.start();
    const picker = shell.element<HTMLSelectElement>("samples");
    expect([...picker.options].filter(option => !option.disabled).map(option => option.value)).toEqual(["demo"]);
    expect(picker.value).toBe("demo");
    expect(player.getState().song?.title).toBe(WELCOME_SCORE_TITLES["zh-CN"]);
    expect(player.getState().song?.parts).toEqual(createWelcomeScore().parts);
    expect(new URL(window.location.href).searchParams.get("sample")).toBe("demo");
    expect(new URL(window.location.href).searchParams.has("import")).toBe(true);
    shell.i18n.setLocale("en");
    expect(picker.selectedOptions[0].textContent).toBe(WELCOME_SCORE_TITLES.en);
    expect(shell.element("title").textContent).toBe(WELCOME_SCORE_TITLES.en);
  });

  it("keeps imported copies distinct from a built-in opened by an older host", async () => {
    const { shell, input } = await fixture({ withInput: true, load: false });
    await input!.loadSample("watertower-last-train");
    const picker = shell.element<HTMLSelectElement>("samples");
    expect(picker.value).toBe("demo");
    shell.i18n.setLocale("en");
    const trigger = shell.element("samples-trigger");
    expect(trigger.textContent).toBe(WELCOME_SCORE_TITLES.en);
    expect(trigger.dataset.tooltip).toBe("Local scores · Daybreak");
    const saved = createWelcomeScore();
    const bytes = new TextEncoder().encode(JSON.stringify(saved));
    const file = Object.assign(new File([bytes], "my-score.json"), { arrayBuffer: async () => bytes.buffer });
    await input!.load(file);
    expect(picker.value).toBe("");
    expect(shell.element("title").textContent).toBe(saved.title);
    expect(picker.selectedOptions[0].textContent).toBe("Imported score");
    expect(trigger.getAttribute("aria-label")).toBe("Local scores");
    expect(trigger.textContent).toBe("Imported score");
    expect(trigger.dataset.tooltip).toBe("Local scores · Imported score");
  });

  it("preserves promise-based snapshot loading for new and legacy callers", async () => {
    await expect(loadSnapshot("stairwell-dust").then(song => song.title)).resolves.toBe(WELCOME_SCORE_TITLES["zh-CN"]);
    await expect(loadSnapshot("unknown")).rejects.toThrow("未找到这份本地曲谱");
  });
  it("uses the recorded bank after an upgrade and leaves saved soundfont preferences intact", async () => {
    const { player, root } = await fixture({ load: false });
    const storage = dom.window.localStorage;
    vi.stubGlobal("localStorage", storage);
    storage.setItem("open-music.soundfont", "generaluser-gs");
    const mountRoot = document.createElement("div");
    root.after(mountRoot);
    const createPlayer = vi.fn(() => player);
    const mounted = mountPlayer(mountRoot, {
      assets: createIndependentPlayerAssets("/pcm.js"), createPlayer,
      host: { deferInitialLoad: true },
    });
    cleanup.push(() => { mounted.destroy(); mountRoot.remove(); });
    await mounted.ready;
    expect(createPlayer).toHaveBeenCalledWith(expect.objectContaining({
      assets: expect.objectContaining({ soundfont: defaultSoundfont }),
    }));
    expect(storage.getItem("open-music.soundfont")).toBe("generaluser-gs");
    expect(mountRoot.querySelector("#soundfont")).toBeNull();
    expect(mountRoot.querySelector("#mobile-soundfont")).not.toBeNull();
  });

  it("uses the original recording for the existing transport and preserves the score preview", async () => {
    const listeners = new Set<() => void>();
    const state: ReturnType<PlayerRecordingPlayback["getState"]> = {
      available: true, mode: "recording", playing: false, loading: false, position: 2000, duration: 55000,
    };
    const update = (change: Partial<typeof state>) => {
      Object.assign(state, change);
      listeners.forEach(listener => listener());
    };
    const recording = {
      getState: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      select: vi.fn((mode: typeof state.mode) => update({ mode, playing: false })),
      play: vi.fn(async () => update({ playing: true })),
      pause: vi.fn(() => update({ playing: false })),
      seek: vi.fn(async (position: number) => update({ position })),
    } satisfies PlayerRecordingPlayback;
    const { shell, audio, destroy } = await fixture({ withPlayback: true, host: { recording, mountRecordingView: vi.fn() } });
    const selector = shell.element<HTMLSelectElement>("recording-source");
    const seek = shell.element<HTMLInputElement>("seek");
    const score = shell.element("score");
    const recordingPane = shell.element("recording-pane");
    const scoreViewport = shell.element("viewport");
    expect(selector.value).toBe("recording");
    expect(recordingPane.hidden).toBe(false);
    expect(scoreViewport.inert).toBe(true);
    expect(shell.element("recording-source-field").hidden).toBe(false);
    expect(shell.element("speed-field").hidden).toBe(true);
    expect(shell.element("open-practice").hidden).toBe(true);
    expect(shell.element("time").textContent).toBe("0:02 / 0:55");
    expect(seek.max).toBe("55000");
    shell.i18n.setLocale("en");
    expect(shell.element("recording-source-trigger").textContent).toContain("Original recording");
    expect(shell.element("recording-source-trigger").getAttribute("aria-label")).toBe("Playback source");

    shell.element("play").click();
    expect(recording.play).toHaveBeenCalledOnce();
    expect(audio.play).not.toHaveBeenCalled();
    expect(key(score, " ", { code: "Space" }).defaultPrevented).toBe(true);
    expect(recording.pause).toHaveBeenCalledOnce();
    expect(key(score, "ArrowRight").defaultPrevented).toBe(true);
    expect(recording.seek).toHaveBeenLastCalledWith(7000);
    seek.value = "18000";
    seek.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(recording.seek).toHaveBeenLastCalledWith(18000);
    expect(shell.element("time").textContent).toBe("0:18 / 0:55");
    shell.element("rewind").click();
    expect(recording.seek).toHaveBeenLastCalledWith(0);
    expect(audio.seek).not.toHaveBeenCalled();

    selector.value = "score";
    selector.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(recording.select).toHaveBeenLastCalledWith("score");
    expect(recordingPane.hidden).toBe(true);
    expect(scoreViewport.inert).toBe(false);
    expect(shell.element("speed-field").hidden).toBe(false);
    expect(seek.max).toBe("10000");
    shell.element("play").click();
    await settle();
    expect(audio.play).toHaveBeenCalledOnce();
    selector.value = "recording";
    selector.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(recording.select).toHaveBeenLastCalledWith("recording");
    expect(audio.playing).toBe(false);
    update({ available: false });
    expect(recordingPane.hidden).toBe(true);
    expect(scoreViewport.inert).toBe(false);
    expect(shell.element("recording-source-field").hidden).toBe(true);
    expect(seek.max).toBe("10000");
    await destroy();
    expect(listeners.size).toBe(0);
  });

  it("keeps count-in and metronome in the desktop practice panel at wide window sizes", () => {
    const desktopRoot = document.createElement("div");
    desktopRoot.className = "om-player-root";
    document.body.append(desktopRoot);
    const shell = createShell(desktopRoot);
    cleanup.push(shell.destroy);

    expect(shell.element("practice-quick-dock").children).toHaveLength(0);
    for (const id of ["count-in", "metronome"]) {
      expect(shell.element("practice-dialog").contains(shell.element(id))).toBe(true);
    }
  });

  it("keeps Space on track visibility controls native while applying multi-track choices through the real SDK", async () => {
    const { root, shell, player, audio } = await fixture({ withPlayback: true });
    const song = structuredClone(player.getState().song!) as SongDocument;
    song.parts.push({ ...structuredClone(song.parts[0]), partId: 7, name: "Another instrument" });
    await player.load(song);
    const off = bindTracks(shell, player); cleanup.push(off);
    const originalMix = structuredClone(player.getState().mix);
    shell.element("open-tracks").click();
    const switchControl = shell.element<HTMLInputElement>("full-score");
    expect(switchControl.checked).toBe(true);
    const choice = root.querySelector<HTMLButtonElement>('.track[data-part-id="7"] .track-select')!;
    choice.focus();
    expect(key(choice, " ", { code: "Space" }).defaultPrevented).toBe(false);
    expect(audio.play).not.toHaveBeenCalled();
    // JSDOM does not synthesize the native click generated by keyboard activation.
    choice.click(); await settle();
    expect(player.getState().visibleTrackIds).toEqual(song.parts.filter(part => part.partId !== 7).map(part => part.partId));
    expect(player.getState().scoreView).toBe("full");
    expect(shell.element<HTMLDialogElement>("tracks-dialog").open).toBe(true);
    switchControl.focus();
    expect(key(switchControl, " ", { code: "Space" }).defaultPrevented).toBe(false);
    switchControl.click(); await settle();
    expect(player.getState().scoreView).toBe("track");
    switchControl.click(); await settle();
    expect(player.getState().visibleTrackIds).toEqual(song.parts.map(part => part.partId));
    expect(player.getState().mix).toEqual(originalMix);
    expect(audio.play).not.toHaveBeenCalled();
  });

  it("shows the full score's standard notation without changing the part preference, then restores that preference", async () => {
    const { player, shell } = await fixture({ withPlayback: true });
    await player.configure({ notation: "tab", scoreView: "full" });
    const notation = shell.element<HTMLSelectElement>("notation");
    const trigger = shell.element<HTMLButtonElement>("notation-trigger");
    expect(player.getState().notation).toBe("tab");
    expect(notation.value).toBe("std");
    expect(trigger.textContent).toContain("标准记谱");
    expect(notation.disabled).toBe(true);
    expect(trigger.disabled).toBe(true);
    const configure = vi.spyOn(player, "configure");
    notation.value = "tab";
    notation.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(configure).not.toHaveBeenCalled();
    expect(notation.value).toBe("std");
    await player.selectTrack(player.getState().trackId);
    expect(notation.value).toBe("tab");
    expect(trigger.textContent).toContain("六线谱 / 鼓谱");
    expect(notation.disabled).toBe(false);
    expect(trigger.disabled).toBe(false);
  });

  it("offers five-point speed steps up to full speed without replacing the active practice loop", async () => {
    const { audio, player, shell } = await fixture({ withPlayback: true });
    const speed = shell.element<HTMLSelectElement>("speed");
    expect(Array.from(speed.options, option => Number(option.value))).toEqual([
      25, 50, 75, 80, 85, 90, 95, 100, 125, 150, 200,
    ]);
    expect(speed.value).toBe("100");
    audio.position = { cursor: 2000, loopStart: 2000, loopEnd: 6000 };
    audio.configure.mockImplementation(async options => {
      if (options.speed !== undefined) audio.speed = options.speed;
      audio.dispatchEvent(new dom.window.Event("change"));
    });
    for (const percent of [80, 85, 90, 95, 100]) {
      speed.value = String(percent);
      speed.dispatchEvent(new dom.window.Event("change"));
      await settle();
      expect(audio.configure).toHaveBeenLastCalledWith({ speed: percent });
      expect(player.getState().speed).toBe(percent);
      expect(shell.element("speed-trigger").textContent).toBe(percent + "%");
      expect(shell.element("loop-times").textContent).toBe("0:02 — 0:06");
    }
  });

  it("clears an active playback loop and accepts manual A/B points through the practice controls", async () => {
    const { audio, player, shell } = await fixture({ withPlayback: true });
    audio.position = { cursor: 2000, loopStart: 2000, loopEnd: 6000 };
    audio.dispatchEvent(new dom.window.Event("change"));

    shell.element("open-practice").click();
    expect(shell.element("loop-times").textContent).toBe("0:02 — 0:06");
    audio.cursor = 5000;
    shell.element("loop-b").click();
    await settle();
    expect(audio.configure).toHaveBeenLastCalledWith({ loop: [2000, 5000] });

    audio.configure.mockImplementationOnce(async () => {
      audio.position = { ...audio.position, loopStart: 0, loopEnd: 0 };
      audio.dispatchEvent(new dom.window.Event("change"));
    });
    shell.element("loop-clear").click();
    await settle();

    expect(audio.configure).toHaveBeenLastCalledWith({ loop: null });
    expect(player.getState().position).toMatchObject({ loopStart: 0, loopEnd: 0 });
    expect(shell.element("loop-times").textContent).toBe("未设置循环");

    audio.cursor = 1000;
    shell.element("loop-a").click();
    await settle();
    expect(shell.element("loop-times").textContent).toBe("A 0:01");
    audio.cursor = 5000;
    shell.element("loop-b").click();
    await settle();
    expect(audio.configure).toHaveBeenLastCalledWith({ loop: [1000, 5000] });
  });

  it("exposes a selectable score without manual editing controls or editing shortcuts", async () => {
    const { root, shell, player, audio } = await fixture({ withPlayback: true });
    expect(root.querySelector('[id^="editor-"]')).toBeNull();
    expect(shell.element("score").getAttribute("aria-label")).toBe("曲谱，可拖选片段");
    const before = structuredClone(player.getState().song);
    const revision = player.getState().editor?.revision;
    const score = shell.element("score");
    score.focus();
    for (const action of ["e", "7", "Delete", "r", "+", "-"]) key(score, action);
    expect(player.getState().song).toEqual(before);
    expect(player.getState().editor?.revision).toBe(revision);
    expect(key(score, " ", { code: "Space" }).defaultPrevented).toBe(true);
    await settle();
    expect(audio.play).toHaveBeenCalledOnce();
  });

  it("labels passive previews without promising drag selection, including after changing locale", async () => {
    const { shell } = await fixture({ contextSelection: false });
    const score = shell.element("score");
    expect(score.getAttribute("aria-label")).toBe("曲谱预览");
    shell.i18n.setLocale("en");
    expect(score.getAttribute("aria-label")).toBe("Score preview");
    shell.i18n.setLocale("zh-CN");
    expect(score.getAttribute("aria-label")).toBe("曲谱预览");
  });

  it("updates the embedded score heading after a replacement while the host owns the window title", async () => {
    document.title = "My project — OpenMusic";
    const { shell, player } = await fixture({ withInput: true, host: { managesPersistence: true } });
    expect(shell.element("title").textContent).toBe(player.getState().song!.title);

    await player.replaceDocument({ ...createPlayerFixtureScore(), title: "Revised arrangement" });

    expect(shell.element("title").textContent).toBe("Revised arrangement");
    expect(document.title).toBe("My project — OpenMusic");
  });

  it("creates and exports an unedited blank score through the existing host flow", async () => {
    const exportSong = vi.fn(async (_song: SongDocument) => {});
    const { shell, player } = await fixture({ withInput: true, withPlayback: true, host: { exportSong } });
    shell.element("new-score").click();
    await settle();
    expect(player.getState().song?.title).toBe("Untitled");
    expect(player.getState().editor?.revision).toBe(0);
    expect(player.getState().editor).not.toHaveProperty("active");
    expect(shell.element<HTMLButtonElement>("export").disabled).toBe(false);
    shell.element("export").click();
    await settle();
    expect(exportSong).toHaveBeenCalledExactlyOnceWith(player.getState().song);
  });
});
