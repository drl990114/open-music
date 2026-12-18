import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerState, ScorePlayer } from "@local-score/engine";
import { createShell } from "../packages/player-ui/src/ui/shell";
import { bindTracks } from "../packages/player-ui/src/ui/tracks";
import { createI18n } from "../packages/player-ui/src/i18n";
import { scoreFixture } from "./score-fixture";

let dom: JSDOM;
const cleanup: Array<() => void> = [];
beforeEach(() => {
  dom = new JSDOM("<body></body>", { url: "https://localhost/player", pretendToBeVisual: true });
  for (const name of ["window", "document", "Node", "Element", "HTMLElement", "AbortController", "File"] as const)
    vi.stubGlobal(name, name === "window" ? dom.window : dom.window[name]);
  vi.stubGlobal("ResizeObserver", undefined);
  dom.window.matchMedia = (query) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new dom.window.Event("close")); };
});
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  dom.window.close(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
it.each(["main", "div"])("keeps a single main landmark inside a %s host", (tag) => {
  const host = document.createElement(tag);
  const root = document.createElement("div");
  host.append(root);
  document.body.append(host);
  const shell = createShell(root);
  cleanup.push(() => shell.destroy());
  expect(document.querySelectorAll("main")).toHaveLength(1);
  expect(shell.element("viewport").localName).toBe(tag === "main" ? "section" : "main");
});
function fixture(fullScore = true, trackCount = 2) {
  const root = document.createElement("div"); document.body.append(root);
  const i18n = createI18n("en");
  const shell = createShell(root, { i18n });
  const song = scoreFixture();
  song.parts.push({ ...structuredClone(song.parts[0]), partId: 8, instrumentId: 0, name: "Piano" });
  if (trackCount > 2) song.parts.push({ ...structuredClone(song.parts[0]), partId: 12, instrumentId: 33, name: "Bass" });
  const state = {
    song, trackId: song.parts[0].partId, scoreView: fullScore ? "full" : "track",
    visibleTrackIds: fullScore ? song.parts.map(part => part.partId) : [song.parts[0].partId],
    phase: "ready", mix: song.parts.map((_part, index) => ({ volume: 70 + index, solo: false, muted: false })),
    trackSoundfonts: {}, editor: { active: false, session: 1 },
  } as unknown as PlayerState;
  const listeners = new Set<(state: PlayerState) => void>();
  const emit = () => { for (const listener of listeners) listener(state); };
  const configure = vi.fn(async (options: Parameters<ScorePlayer["configure"]>[0]) => {
    if (options.scoreView) state.scoreView = options.scoreView;
    if (options.visibleTrackIds) state.visibleTrackIds = [...options.visibleTrackIds];
    if (options.scoreView === "track") {
      if (!state.visibleTrackIds?.includes(state.trackId)) state.trackId = state.visibleTrackIds?.[0] ?? song.parts[0].partId;
      state.visibleTrackIds = [state.trackId];
    }
    if (options.mix) state.mix = options.mix.map(track => ({ ...track }));
    emit();
  });
  const selectTrack = vi.fn(async (id: number) => { state.trackId = id; state.scoreView = "track"; state.visibleTrackIds = [id]; emit(); });
  const player = { getState: () => state, configure, selectTrack, on: (_name: string, listener: (state: PlayerState) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } } as unknown as ScorePlayer;
  const off = bindTracks(shell, player);
  cleanup.push(() => { off(); shell.destroy(); root.remove(); });
  return { root, shell, state, song, i18n, configure, selectTrack, emit };
}

describe("multi-track score selection", () => {
  it("starts with every track visibly checked and keeps single-instrument shortcuts unavailable", () => {
    const { root, shell, state } = fixture();
    expect(shell.element("track-trigger-name").textContent).toBe("Multi-track");
    expect(shell.element("track-trigger-detail").textContent).toBe("2 tracks selected");
    expect(shell.element("open-tracks").getAttribute("aria-label")).toContain("Multi-track: 2 tracks selected");
    expect(shell.element("current-track-caption").textContent).toBe("Multi-track · 2 tracks selected");
    expect(root.querySelectorAll('.track-select[role="checkbox"][aria-checked="true"]')).toHaveLength(2);
    expect(root.querySelectorAll(".track.selected")).toHaveLength(2);
    expect(shell.element<HTMLInputElement>("full-score").checked).toBe(true);
    expect(shell.element("full-score").getAttribute("role")).toBe("switch");
    expect(shell.element<HTMLButtonElement>("track-solo").disabled).toBe(true);
    expect(shell.element<HTMLButtonElement>("track-mute").disabled).toBe(true);
    expect(shell.element("current-soundfont-field").hidden).toBe(true);
    expect(shell.element("detail").textContent).toContain("2 tracks");
    expect(state.mix[1].solo).toBe(false);
  });

  it("toggles visible rows without closing the panel, changing the active track or altering the mix", async () => {
    const { root, shell, state, configure, selectTrack } = fixture();
    state.mix[1].solo = true;
    state.mix[0].muted = true;
    const originalMix = structuredClone(state.mix);
    shell.element("open-tracks").click();
    const piano = root.querySelector<HTMLButtonElement>('.track[data-part-id="8"] .track-select')!;
    piano.click(); await settle();
    expect(configure).toHaveBeenLastCalledWith({ scoreView: "full", visibleTrackIds: [3] });
    expect(shell.element<HTMLDialogElement>("tracks-dialog").open).toBe(true);
    expect(piano.getAttribute("aria-checked")).toBe("false");
    expect(shell.element("track-selection-count").textContent).toBe("1 track selected");
    expect(shell.element("track-trigger-detail").textContent).toBe("1 track selected · Custom mix");
    expect(shell.element("current-track-caption").textContent).toBe("Multi-track · 1 track selected");
    const remaining = root.querySelector<HTMLButtonElement>('.track[data-part-id="3"] .track-select')!;
    expect(remaining.disabled).toBe(true);
    expect(remaining.getAttribute("aria-describedby")).toBe("track-selection-help");
    expect(shell.element("track-selection-help").textContent).toContain("Keep at least one track visible");
    remaining.click(); expect(configure).toHaveBeenCalledTimes(1);
    piano.click(); await settle();
    expect(configure).toHaveBeenLastCalledWith({ scoreView: "full", visibleTrackIds: [3, 8] });
    expect(remaining.disabled).toBe(false);
    expect(piano.getAttribute("aria-checked")).toBe("true");
    expect(state.trackId).toBe(3); expect(selectTrack).not.toHaveBeenCalled();
    expect(state.mix).toEqual(originalMix);
  });

  it("uses the latest state for rapid consecutive selections and refreshes the count when only visibility changes", async () => {
    const { root, shell, state, configure } = fixture(true, 3);
    root.querySelector<HTMLButtonElement>('.track[data-part-id="8"] .track-select')!.click();
    root.querySelector<HTMLButtonElement>('.track[data-part-id="12"] .track-select')!.click();
    await settle();
    expect(configure.mock.calls.map(([options]) => options.visibleTrackIds)).toEqual([[3, 12], [3]]);
    expect(state.trackId).toBe(3); expect(state.scoreView).toBe("full");
    expect(shell.element("track-trigger-detail").textContent).toBe("1 track selected");
  });

  it("keeps the full song's bar count when only a shorter part is visible", () => {
    const { shell, state, song, emit } = fixture();
    song.parts[1].measures = song.parts[1].measures.slice(0, 1);
    state.visibleTrackIds = [8]; emit();
    expect(shell.element("detail").textContent).toBe(`1 track · ${state.song!.parts[0].measures.length} bars`);
  });

  it("switches to single-track selection without closing, and selecting a part then closes the panel", async () => {
    const { root, shell, state, configure, selectTrack } = fixture();
    const originalMix = structuredClone(state.mix);
    shell.element("open-tracks").click();
    root.querySelector<HTMLButtonElement>('.track[data-part-id="3"] .track-select')!.click();
    shell.element("full-score").click(); await settle();
    expect(configure).toHaveBeenLastCalledWith({ scoreView: "track" });
    expect(shell.element<HTMLDialogElement>("tracks-dialog").open).toBe(true);
    expect(state.trackId).toBe(8);
    expect(shell.element<HTMLInputElement>("full-score").checked).toBe(false);
    expect(root.querySelectorAll('.track-select[role="checkbox"]')).toHaveLength(0);
    const guitar = root.querySelector<HTMLButtonElement>('.track[data-part-id="3"] .track-select')!;
    expect(guitar.disabled).toBe(false);
    guitar.click(); await settle();
    expect(selectTrack).toHaveBeenCalledExactlyOnceWith(3);
    expect(shell.element<HTMLDialogElement>("tracks-dialog").open).toBe(false);
    expect(guitar.getAttribute("aria-current")).toBe("true");
    expect(state.mix).toEqual(originalMix);
  });

  it("selects every track when multi-track is enabled again, preserving explicit mixer choices and the score", async () => {
    const { root, shell, state, song, configure, selectTrack } = fixture(false);
    state.mix[1].solo = true;
    const originalMix = structuredClone(state.mix);
    expect(root.querySelectorAll(".track.selected")).toHaveLength(1);
    shell.element("full-score").click(); await settle();
    expect(configure).toHaveBeenCalledExactlyOnceWith({ scoreView: "full", visibleTrackIds: [3, 8] });
    expect(state.song).toBe(song); expect(state.mix).toEqual(originalMix);
    expect(root.querySelectorAll(".track.selected")).toHaveLength(2);
    expect(shell.element("track-trigger-detail").textContent).toBe("2 tracks selected · Custom mix");
    const piano = root.querySelector<HTMLButtonElement>('.track[data-part-id="8"] .track-select')!;
    piano.click(); await settle();
    shell.element("full-score").click(); await settle();
    shell.element("full-score").click(); await settle();
    expect(configure).toHaveBeenLastCalledWith({ scoreView: "full", visibleTrackIds: [3, 8] });
    expect(selectTrack).not.toHaveBeenCalled();
    expect(root.querySelectorAll(".track.selected")).toHaveLength(2);
    expect(state.mix).toEqual(originalMix);
  });

  it("keeps mute, solo and volume independent from which tracks are visible", async () => {
    const { root, state, configure } = fixture();
    const piano = root.querySelector<HTMLElement>('.track[data-part-id="8"]')!;
    piano.querySelector<HTMLButtonElement>('.track-select')!.click(); await settle();
    configure.mockClear();
    piano.querySelector<HTMLButtonElement>('[data-mix="solo"]')!.click(); await settle();
    piano.querySelector<HTMLButtonElement>('[data-mix="muted"]')!.click(); await settle();
    const volume = piano.querySelector<HTMLInputElement>('input[type="range"]')!;
    volume.value = "23"; volume.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(state.visibleTrackIds).toEqual([3]);
    expect(state.mix[1]).toEqual({ volume: 23, solo: true, muted: true });
    expect(configure.mock.calls.every(([options]) => Object.keys(options).join() === "mix")).toBe(true);
  });

  it("falls back to all tracks for older player states and updates labels and checked state across languages", () => {
    const { root, shell, state, i18n, emit } = fixture();
    delete state.visibleTrackIds; emit();
    expect(root.querySelectorAll('.track-select[aria-checked="true"]')).toHaveLength(2);
    i18n.setLocale("zh-CN");
    expect(shell.element("track-trigger-name").textContent).toBe("多轨");
    expect(shell.element("full-score").closest("label")!.textContent).toBe("多轨");
    expect(shell.element("track-selection-count").textContent).toBe("已选择 2 音轨");
    expect(root.querySelector('.track[data-part-id="8"] .track-select')!.getAttribute("aria-label")).toBe("显示 Piano");
    state.song = undefined; emit();
    expect(shell.element<HTMLButtonElement>("open-tracks").disabled).toBe(true);
    expect(shell.element<HTMLInputElement>("full-score").disabled).toBe(true);
  });

  it("restores the switch state when configuring the view fails", async () => {
    const { shell, configure, state } = fixture();
    configure.mockRejectedValueOnce(new Error("Layout unavailable"));
    shell.element("full-score").click(); await settle();
    expect(state.scoreView).toBe("full");
    expect(shell.element<HTMLInputElement>("full-score").checked).toBe(true);
  });
});
