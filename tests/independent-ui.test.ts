import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerOptions, SongDocument } from "@local-score/engine";
import { clearTrackPreferences, TrackPreferences } from "@local-score/player-ui/track-preferences";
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
    configure = vi.fn(async ({ mix, speed, metronome, countIn }: PlayerOptions) => {
      if (mix) this.mix = structuredClone(mix);
      if (speed !== undefined) this.speed = speed;
      if (metronome !== undefined) this.metronome = metronome;
      if (countIn !== undefined) this.countIn = countIn;
      if (mix || speed !== undefined || metronome !== undefined || countIn !== undefined) {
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
  const playback = withPlayback ? bindPlayback(shell, player, host) : undefined;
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
    const pane = await fixture({ load: false, withInput: true, withPlayback: true, host: { trackPreferences } });
    cleanup.push(bindTracks(pane.shell, pane.player, trackPreferences));
    await pane.input!.load(song);
    const row = (id: number) => pane.root.querySelector<HTMLElement>(`.track[data-part-id="${id}"]`)!;
    const select = (id: number) => row(id).querySelector<HTMLButtonElement>(".track-select")!.click();
    const toggle = () => pane.shell.element<HTMLInputElement>("full-score").click();
    const setSpeed = (percent: number) => {
      const trigger = pane.shell.element("speed-trigger");
      trigger.click();
      const options = document.querySelectorAll<HTMLElement>('#speed-listbox:not([hidden]) [role="option"]');
      Array.from(options).find(option => option.textContent === percent + "%")!.click();
      expect(trigger.textContent).toBe(percent + "%");
    };
    return { ...pane, select, toggle, row, setSpeed };
  }

  it("restores practice controls with the mix after reopening and saves explicit resets", async () => {
    const song = createPlayerFixtureScore();
    const first = await open(song);
    first.row(1).querySelector<HTMLButtonElement>('[data-mix="muted"]')!.click();
    first.setSpeed(85);
    first.shell.element("metronome").click();
    first.shell.element("count-in").click();
    first.shell.element("follow").click();
    await first.destroy();

    const reopened = await open({ ...song, title: "Renamed" });
    expect(reopened.player.getState()).toMatchObject({
      speed: 85, metronome: true, countIn: true, follow: true, playing: false, editor: { revision: 0 },
    });
    expect(reopened.player.getState().mix[1].muted).toBe(true);
    expect(reopened.shell.element("speed-trigger").textContent).toBe("85%");
    expect(reopened.shell.element<HTMLInputElement>("metronome").checked).toBe(true);
    expect(reopened.shell.element<HTMLInputElement>("count-in").checked).toBe(true);
    expect(reopened.shell.element("open-practice").dataset.selected).toBe("true");
    reopened.setSpeed(100);
    reopened.shell.element("count-in").click();
    reopened.shell.element("metronome").click();
    await reopened.destroy();
    expect((await open(song)).player.getState()).toMatchObject({ speed: 100, metronome: false, countIn: false });
    expect(song).toEqual(createPlayerFixtureScore());
  });

  it("keeps practice settings separate for copies, previews and deleted projects", async () => {
    const song = createPlayerFixtureScore();
    const original = await open(song);
    original.setSpeed(90);
    original.shell.element("count-in").click();
    await original.destroy();
    const preview = await open(song, "original", true);
    expect(preview.player.getState()).toMatchObject({ speed: 90, countIn: true });
    preview.setSpeed(125);
    preview.shell.element("score").focus();
    key(preview.shell.element("score"), "]");
    expect(preview.player.getState().speed).toBe(150);
    preview.shell.element("metronome").click();
    await preview.destroy();
    const copy = await open(song, "copy");
    expect(copy.player.getState()).toMatchObject({ speed: 100, metronome: false, countIn: false });
    copy.setSpeed(50);
    await copy.destroy();
    expect((await open(song)).player.getState()).toMatchObject({ speed: 90, metronome: false, countIn: true });
    clearTrackPreferences("original");
    expect((await open(song)).player.getState()).toMatchObject({ speed: 100, countIn: false });
    expect((await open(song, "copy")).player.getState().speed).toBe(50);
  });

  it("preserves a newer score speed when a different player practices a bookmark", async () => {
    const song = createPlayerFixtureScore();
    const first = await open(song);
    first.setSpeed(90);
    const other = await open(song);
    first.setSpeed(95);
    Object.assign(other.audio, { speedIsLoopOnly: true, speed: 75 });
    other.setSpeed(80);
    other.shell.element("metronome").click();
    other.row(1).querySelector<HTMLButtonElement>('[data-mix="muted"]')!.click();
    other.toggle();
    other.select(0);
    await settle();
    expect(other.player.getState().scoreView).toBe("track");
    expect(other.player.getState().speed).toBe(80);
    expect(new TrackPreferences("original").practice()).toMatchObject({ speed: 95, metronome: true });
    first.shell.element("count-in").click();
    const reopened = await open(song);
    expect(reopened.player.getState()).toMatchObject({ speed: 95, metronome: true, countIn: true, scoreView: "track", trackId: 0 });
    expect(reopened.player.getState().mix[1].muted).toBe(true);
  });

  it("does not restore a cleared practice speed from a stale player or replace unreadable preferences", () => {
    const source = new TrackPreferences("original");
    source.rememberPractice({ speed: 85 });
    const other = new TrackPreferences("original");
    clearTrackPreferences("original");
    other.rememberPractice({ metronome: true });
    expect(new TrackPreferences("original").practice()).toEqual({ metronome: true });
    const key = localStorage.key(0)!;
    localStorage.setItem(key, "{");
    other.rememberPractice({ countIn: true });
    expect(localStorage.getItem(key)).toBe("{");
    expect(other.practice().countIn).toBe(true);
  });

  it("saves keyboard speed changes from the focused score, including its notation shadow root", async () => {
    const song = createPlayerFixtureScore();
    const first = await open(song);
    first.setSpeed(90);
    const score = first.shell.element("score");
    const notation = document.createElement("div");
    notation.tabIndex = 0;
    score.attachShadow({ mode: "open" }).append(notation);
    notation.focus();
    first.audio.position = { cursor: 2500, loopStart: 2000, loopEnd: 6000 };
    expect(key(notation, "[", { composed: true }).defaultPrevented).toBe(true);
    expect(first.player.getState().speed).toBe(85);
    expect(first.shell.element("speed-trigger").textContent).toBe("85%");
    expect(first.shell.element("loop-times").textContent).toBe("0:02 — 0:06");
    expect(first.audio.configure).toHaveBeenLastCalledWith({ speed: 85 });
    expect(score.shadowRoot?.activeElement).toBe(notation);
    await first.destroy();

    const reopened = await open(song);
    expect(reopened.player.getState().speed).toBe(85);
    const surface = reopened.shell.element("score");
    surface.focus();
    key(surface, "]");
    expect(reopened.player.getState().speed).toBe(90);
    key(surface, "0");
    expect(reopened.shell.element("speed-trigger").textContent).toBe("100%");
    expect(reopened.audio.play).not.toHaveBeenCalled();
    expect((await open(song)).player.getState().speed).toBe(100);
  });

  it("accepts only known speed presets and boolean practice values from saved settings", async () => {
    const song = createPlayerFixtureScore();
    const storageKey = "openmusic.track-preferences.v1.original";
    localStorage.setItem(storageKey, JSON.stringify({
      mode: "full", multiple: ["0:27"],
      practice: { speed: 87, metronome: "false", countIn: true, loop: [5, 6], follow: false },
    }));
    const pane = await open(song);
    expect(pane.player.getState()).toMatchObject({
      speed: 100, metronome: false, countIn: true, follow: true, visibleTrackIds: [0],
    });
    expect(pane.audio.configure.mock.lastCall?.[0]).not.toHaveProperty("loop");
    await pane.player.configure({ speed: 125 });
    pane.shell.element("metronome").click();
    await pane.destroy();
    expect((await open(song)).player.getState()).toMatchObject({ speed: 100, metronome: true, countIn: true });
  });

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
    blocked.setSpeed(75);
    blocked.shell.element("metronome").click();
    expect(blocked.player.getState()).toMatchObject({ speed: 75, metronome: true });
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

  it("releases subscriptions if a host rejects the mounted player during onReady", async () => {
    const { player, root } = await fixture({ load: false });
    const mountRoot = document.createElement("div");
    root.after(mountRoot);
    const offRecording = vi.fn();
    const onError = vi.fn();
    const previous = Reflect.get(window, "openMusicPlayer");
    const rejection = new Error("host declined");
    const mounted = mountPlayer(mountRoot, {
      assets: createIndependentPlayerAssets("/pcm.js"), createPlayer: () => player,
      host: {
        recording: {
          getState: () => ({ available: false, mode: "score", playing: false, loading: false, position: 0, duration: 0 }),
          subscribe: () => offRecording, select: vi.fn(), play: vi.fn(), pause: vi.fn(), seek: vi.fn(),
        },
        onReady() { throw rejection; }, onError,
      },
    });
    cleanup.push(() => { mounted.destroy(); mountRoot.remove(); });
    await mounted.ready;
    expect(onError).toHaveBeenCalledExactlyOnceWith(rejection);
    expect(mountRoot.childElementCount).toBe(0);
    expect(Reflect.get(window, "openMusicPlayer")).toBe(previous);
    expect(offRecording).toHaveBeenCalledOnce();
    mounted.destroy();
    expect(offRecording).toHaveBeenCalledOnce();
  });

  it("keeps late failures from writing to a newly mounted shell", async () => {
    const { root, shell, destroy } = await fixture({ withPlayback: true });
    await destroy();
    document.body.append(root);
    const fresh = createShell(root);
    cleanup.push(() => { fresh.destroy(); root.remove(); });
    shell.fail(new Error("previous player"));
    expect(root.textContent).not.toContain("previous player");
  });

  it("clears the meter on underflow during the throttle window without rewriting repeated silence", async () => {
    const { shell, audio } = await fixture({ withPlayback: true });
    const meter = shell.element<HTMLMeterElement>("output-level");
    const clock = vi.spyOn(performance, "now").mockReturnValue(500);
    audio.outputLevel = 0.5;
    audio.dispatchEvent(new dom.window.Event("change"));
    expect(meter.value).toBeCloseTo(-6.02, 2);
    const write = vi.spyOn(meter, "value", "set");
    clock.mockReturnValue(501);
    audio.outputLevel = 0;
    audio.dispatchEvent(new dom.window.Event("position"));
    expect(meter.value).toBe(-60);
    clock.mockReturnValue(570);
    audio.dispatchEvent(new dom.window.Event("position"));
    expect(write).toHaveBeenCalledExactlyOnceWith(-60);
    clock.mockReturnValue(630);
    audio.outputLevel = 0.25;
    audio.dispatchEvent(new dom.window.Event("position"));
    expect(meter.value).toBeCloseTo(-12.04, 2);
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
    const onScoreShortcut = vi.fn(() => true);
    const { shell, audio, player, destroy } = await fixture({ withPlayback: true, host: { recording, mountRecordingView: vi.fn(), onScoreShortcut } });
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
    player.setContextSelection({ partId: player.getState().trackId, startMeasure: 0, endMeasure: 0 });
    score.focus();
    expect(key(score, "b").defaultPrevented).toBe(false);
    expect(onScoreShortcut).not.toHaveBeenCalled();
    expect(key(score, "[").defaultPrevented).toBe(false);
    expect(audio.speed).toBe(100);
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

    seek.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
    seek.value = "9800";
    seek.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    selector.value = "score";
    selector.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(recording.select).toHaveBeenLastCalledWith("score");
    expect(recordingPane.hidden).toBe(true);
    expect(scoreViewport.inert).toBe(false);
    expect(shell.element("speed-field").hidden).toBe(false);
    expect(seek.max).toBe("10000");
    seek.value = "9800";
    seek.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(audio.seek).not.toHaveBeenCalled();
    expect(seek.value).toBe("0");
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

  it("gives Space to a speed choice or another open dialog and returns pointer focus to the actual score", async () => {
    const { audio, player, shell } = await fixture({ withPlayback: true });
    const trigger = shell.element("speed-trigger");
    trigger.focus();
    trigger.click();
    key(trigger, "ArrowUp");
    key(trigger, " ", { code: "Space" });
    expect(player.getState().speed).toBe(95);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    const score = shell.element("score");
    const notation = document.createElement("div");
    notation.tabIndex = 0;
    notation.dataset.selectable = "true";
    score.attachShadow({ mode: "open" }).append(notation);
    score.focus();
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.append(menu);
    expect(key(score, " ", { code: "Space" }).defaultPrevented).toBe(false);
    expect(audio.play).not.toHaveBeenCalled();
    menu.remove();
    shell.element("play").dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(score.shadowRoot?.activeElement).toBe(notation);
    expect(audio.play).toHaveBeenCalledOnce();
  });

  it("ignores a hidden listbox in a retained panel when handling Space on the score", async () => {
    const { shell, audio } = await fixture({ withPlayback: true });
    const panel = document.createElement("div");
    panel.hidden = true;
    const list = document.createElement("div");
    list.setAttribute("role", "listbox");
    panel.append(list);
    document.body.append(panel);
    const score = shell.element("score");
    score.focus();
    expect(key(score, " ", { code: "Space" }).defaultPrevented).toBe(true);
    expect(audio.play).toHaveBeenCalledOnce();
  });

  it("cancels a pending scrub with Escape and allows the next gesture to seek", async () => {
    const { audio, shell } = await fixture({ withPlayback: true });
    const seek = shell.element<HTMLInputElement>("seek");
    const drag = () => {
      seek.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
      seek.value = "7500";
      seek.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    };
    drag();
    expect(key(seek, "Escape").defaultPrevented).toBe(true);
    expect(seek.value).toBe("0");
    seek.value = "7800";
    seek.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    seek.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(audio.seek).not.toHaveBeenCalled();
    drag();
    seek.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(audio.seek).toHaveBeenCalledExactlyOnceWith(7500);
  });

  it("keeps the open speed menu stable across passage changes and refreshes its scope and language", async () => {
    const { audio, player, shell } = await fixture({ withPlayback: true });
    const trigger = shell.element("speed-trigger");
    await settle();
    trigger.click();
    key(trigger, "ArrowUp");
    const active = () => document.getElementById(trigger.getAttribute("aria-activedescendant")!);
    const first = active();
    expect(first?.textContent).toBe("95%");
    const rebuilds = vi.spyOn(document.getElementById("speed-listbox")!, "replaceChildren");
    for (let i = 0; i < 12; i++) {
      player.setContextSelection({ partId: 0, startMeasure: i % 2, endMeasure: i % 2 });
      await Promise.resolve();
    }
    expect(rebuilds).not.toHaveBeenCalled();
    expect(active()).toBe(first);
    key(trigger, "Enter");
    expect(player.getState().speed).toBe(95);
    Object.assign(audio, { speedIsLoopOnly: true });
    player.setContextSelection(undefined);
    shell.i18n.setLocale("en");
    await settle();
    expect(trigger.getAttribute("aria-label")).toBe("Speed for this loop");
    expect(trigger.dataset.tooltip).toBe("Speed for this loop · 95%");
    Object.assign(audio, { speedIsLoopOnly: false });
    player.setContextSelection({ partId: 0, startMeasure: 0, endMeasure: 0 });
    await settle();
    expect(trigger.getAttribute("aria-label")).toBe("Playback speed");
  });

  it("steps through the speed menu in both directions without restarting at the limits", async () => {
    const { audio, player, shell } = await fixture({ withPlayback: true });
    const score = shell.element("score");
    score.focus();
    const speeds = Array.from(shell.element<HTMLSelectElement>("speed").options, option => Number(option.value));
    await player.configure({ speed: speeds[0] });
    audio.configure.mockClear();
    key(score, "[");
    expect(audio.configure).not.toHaveBeenCalled();
    for (const next of speeds.slice(1)) {
      key(score, "]");
      expect(shell.element("speed-trigger").textContent).toBe(next + "%");
    }
    key(score, "]");
    expect(audio.configure).toHaveBeenCalledTimes(speeds.length - 1);
    for (const next of speeds.slice(0, -1).reverse()) {
      key(score, "[");
      expect(player.getState().speed).toBe(next);
    }
    key(score, "0");
    key(score, "0");
    expect(audio.configure).toHaveBeenCalledTimes(2 * (speeds.length - 1) + 1);
    expect(player.getState().speed).toBe(100);
    for (const [shortcut, expected] of [["[", 85], ["]", 90]] as const) {
      await player.configure({ speed: 87 });
      key(score, shortcut);
      expect(player.getState().speed).toBe(expected);
    }
  });

  it("dispatches host passage shortcuts only for the focused player and a live selection", async () => {
    const onScoreShortcut = vi.fn((name: string) => name === "b");
    const { shell, player } = await fixture({ withPlayback: true, host: { onScoreShortcut } });
    const score = shell.element("score");
    score.focus();
    expect(key(score, "b").defaultPrevented).toBe(false);
    player.setContextSelection({ partId: player.getState().trackId, startMeasure: 0, endMeasure: 0 });
    shell.element("play").focus();
    expect(key(score, "b").defaultPrevented).toBe(false);
    expect(key(score, "[").defaultPrevented).toBe(false);
    score.focus();
    expect(key(score, "b", { metaKey: true }).defaultPrevented).toBe(false);
    expect(onScoreShortcut).not.toHaveBeenCalled();
    expect(key(score, "b").defaultPrevented).toBe(true);
    expect(onScoreShortcut).toHaveBeenCalledExactlyOnceWith("b");
    player.setContextSelection(undefined);
    expect(key(score, "b").defaultPrevented).toBe(false);
    expect(onScoreShortcut).toHaveBeenCalledOnce();
  });

  it("leaves speed keys to editors, modifiers, dialogs and hidden players", async () => {
    const { audio, shell, root, player } = await fixture({ withPlayback: true, load: false });
    const score = shell.element("score");
    score.focus();
    expect(key(score, "[").defaultPrevented).toBe(false);
    await player.load(createPlayerFixtureScore());
    audio.configure.mockClear();
    for (const options of [
      { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true },
      { repeat: true }, { isComposing: true }, { keyCode: 229 },
    ]) expect(key(score, "[", options).defaultPrevented).toBe(false);
    const editor = document.createElement("textarea");
    root.append(editor);
    for (const target of [editor, shell.element("play"), shell.element("seek"), document.body]) {
      expect(key(target, "]").defaultPrevented).toBe(false);
    }
    shell.element("open-practice").click();
    expect(key(score, "[").defaultPrevented).toBe(false);
    shell.panels.close();
    shell.element("speed-trigger").click();
    expect(key(score, "]").defaultPrevented).toBe(false);
    key(shell.element("speed-trigger"), "Escape");
    const dialog = document.createElement("div");
    document.body.append(dialog);
    for (const role of ["dialog", "alertdialog", "menu", "listbox"]) {
      dialog.setAttribute("role", role);
      expect(key(score, "]").defaultPrevented).toBe(false);
    }
    dialog.remove();
    root.hidden = true;
    expect(key(score, "[").defaultPrevented).toBe(false);
    root.hidden = false;
    root.setAttribute("inert", "");
    expect(key(score, "[").defaultPrevented).toBe(false);
    root.removeAttribute("inert");
    const preview = await fixture({ withPlayback: true, contextSelection: false });
    preview.shell.element("score").focus();
    key(preview.shell.element("score"), "]");
    expect(preview.audio.speed).toBe(125);
    expect(audio.configure).not.toHaveBeenCalled();
    await preview.destroy();
    score.focus();
    key(score, "[");
    expect(audio.configure).toHaveBeenCalledExactlyOnceWith({ speed: 95 });
  });

  it("never publishes a new song with the old mix, even on the first loading event", async () => {
    const { audio, player } = await fixture({ withPlayback: true });
    audio.mix[0].solo = true;
    audio.mix[1].muted = true;
    const mix = audio.mix.map(track => ({ ...track }));
    await player.replaceDocument({ ...createPlayerFixtureScore(), title: "Revision" });
    expect(player.getState().mix).toEqual(mix);
    const captured: typeof mix[] = [];
    const off = player.on("state", state => {
      if (state.song?.title === "New song") captured.push(state.mix.map(track => ({ ...track })));
    });
    await player.load({ ...createPlayerFixtureScore(), title: "New song" });
    off();
    expect(captured.length).toBeGreaterThan(0);
    expect(captured.every(tracks => tracks.length === 2 && tracks.every(track => !track.muted && !track.solo))).toBe(true);
  });

  it("clears an unfinished A point on document replacement and keeps short loops legible", async () => {
    const { audio, player, shell } = await fixture({ withPlayback: true });
    audio.cursor = 9500;
    shell.element("loop-a").click();
    await settle();
    expect(shell.element("loop-a").getAttribute("aria-pressed")).toBe("true");
    await player.replaceDocument(createPlayerFixtureScore());
    expect(shell.element("loop-times").textContent).toBe("未设置循环");
    audio.cursor = 500;
    shell.element("loop-b").click();
    await settle();
    expect(audio.configure).toHaveBeenLastCalledWith({ loop: [0, 500] });
    audio.position = { cursor: 0, loopStart: 0, loopEnd: 500 };
    audio.dispatchEvent(new dom.window.Event("change"));
    expect(shell.element("loop-times").textContent).toBe("0:00 — 0:00.5");
    audio.configure.mockClear();
    audio.cursor = audio.duration;
    shell.element("loop-a").click();
    await settle();
    expect(audio.configure).not.toHaveBeenCalled();
    expect(shell.element("loop-times").textContent).toBe("0:00 — 0:00.5");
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
