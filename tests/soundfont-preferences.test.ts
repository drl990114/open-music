import { afterEach, expect, it, vi } from "vitest";
import { automaticTrackDefaults, defaultSoundfont } from "@local-score/player-ui/soundfonts";
import { defaultTrackSoundfonts, loadTrackSoundfontPreferences, saveTrackSoundfontPreferences, trackSoundfonts } from "@local-score/player-ui/track-soundfonts";
import { clearTrackPreferences } from "@local-score/player-ui/track-preferences";
import { scoreFixture } from "./score-fixture";

afterEach(() => vi.unstubAllGlobals());

it("shares recorded playback and export defaults and preserves explicit per-track preferences", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  const song = scoreFixture();
  const automaticDefaults = automaticTrackDefaults(defaultSoundfont);
  expect(automaticDefaults).toBe(false);
  expect(loadTrackSoundfontPreferences(song, automaticDefaults)).toEqual(defaultTrackSoundfonts(song));
  expect(defaultTrackSoundfonts(song)).toEqual({});
  const chosen = { 3: { ...trackSoundfonts[1].soundfont } };
  saveTrackSoundfontPreferences(song, chosen);
  expect(loadTrackSoundfontPreferences(song, automaticDefaults)).toEqual(chosen);
  saveTrackSoundfontPreferences(song, {});
  expect(loadTrackSoundfontPreferences(song, true)).toEqual({});
});

it("uses legacy soundfont choices until a project saves its own and clears only that project", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const song = scoreFixture();
  const legacy = { 3: { ...trackSoundfonts[1].soundfont } };
  const chosen = { 3: { ...trackSoundfonts[2].soundfont } };
  saveTrackSoundfontPreferences(song, legacy);
  expect(loadTrackSoundfontPreferences(song, false, "one")).toEqual(legacy);
  saveTrackSoundfontPreferences(song, chosen, "one");
  saveTrackSoundfontPreferences(song, {}, "two");
  expect(loadTrackSoundfontPreferences({ ...song, title: "Renamed" }, false, "one")).toEqual(chosen);
  const replaced = { ...song, parts: [{ ...song.parts[0], instrumentId: 34 }] };
  expect(loadTrackSoundfontPreferences(replaced, false, "one")).toEqual({});
  expect(loadTrackSoundfontPreferences(song, false, "two")).toEqual({});
  clearTrackPreferences("one");
  expect(loadTrackSoundfontPreferences(song, false, "one")).toEqual(legacy);
  expect(loadTrackSoundfontPreferences(song, false, "two")).toEqual({});
});

it("keeps playback available when local preference storage cannot be accessed", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => { throw new Error("Storage disabled"); },
    setItem: () => { throw new Error("Storage disabled"); },
  });
  const song = scoreFixture();
  expect(loadTrackSoundfontPreferences(song, automaticTrackDefaults(defaultSoundfont))).toEqual({});
  expect(() => saveTrackSoundfontPreferences(song, {})).not.toThrow();
});
