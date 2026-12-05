import { readFile, readdir, access, stat } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { FileMatcher } from "app-builder-lib/out/fileMatcher.js";
import { SoundBankLoader, SpessaLog } from "spessasynth_core";
import { createScorePlayer } from "@local-score/engine";
import { createScorePlayer as independentPlayer } from "@local-score/engine/independent";
import { IndependentSynthesizer } from "@local-score/engine/independent/synthesis";
import type { PerformancePlan } from "@local-score/engine/independent/performance";
import { createIndependentPlayerAssets } from "@local-score/player-ui/independent-assets";
import { defaultSoundfont } from "@local-score/player-ui/soundfonts";
import { trackSoundfonts } from "@local-score/player-ui/track-soundfonts";
import { renderScoreWav } from "@local-score/score-tools/exporter";
import { scoreFixture } from "./score-fixture";

const root = resolve(import.meta.dirname, "..");
async function files(directory: string): Promise<string[]> {
  return (await Promise.all((await readdir(directory, { withFileTypes: true })).map((entry) => entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]))).flat();
}
it("defaults the public engine to independent playback and includes every approved local asset", async () => {
  expect(createScorePlayer).toBe(independentPlayer);
  const assets = createIndependentPlayerAssets("owned-worklet");
  expect(assets.soundfont).toEqual(defaultSoundfont);
  const locations = [assets.fontUrl!, ...assets.samples.counts, defaultSoundfont.sf2Url, ...trackSoundfonts.map((item) => item.soundfont.sf2Url)];
  const { build } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const resource = build.extraResources.find((item: { from: string }) => item.from === "public");
  const publicDir = join(root, "public");
  const include = new FileMatcher(publicDir, resource.to, pattern => pattern, resource.filter).createFilter();
  for (const location of locations) {
    const path = join(publicDir, location);
    expect(include(path, await stat(path)), location).toBe(true);
  }
  for (const path of await files(join(publicDir, "sample"))) expect(include(path, await stat(path)), path).toBe(false);
});
it("ships the verified complete recorded bank and renders it through the real playback synthesizer", async () => {
  const directory = join(root, "public/soundfont/recorded-gm");
  const manifest = JSON.parse(await readFile(join(directory, "source.json"), "utf8"));
  const bytes = await readFile(join(directory, manifest.filename));
  expect(`/soundfont/recorded-gm/${manifest.filename}`).toBe(defaultSoundfont.sf2Url);
  expect(bytes.byteLength).toBe(manifest.bytes);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(manifest.sha256);
  expect(manifest.version).toBe("1.0.1");
  for (const name of ["CC-BY-3.0.txt", "CC-BY-4.0.txt", "musescore/MuseScore_General_HQ_License.md"])
    await expect(access(join(directory, "licenses", name))).resolves.toBeUndefined();

  SpessaLog.setLogLevel(false, false, false);
  const bank = SoundBankLoader.fromArrayBuffer(new Uint8Array(bytes).buffer);
  const programs = bank.presets.filter((preset) => !preset.isDrum && preset.bankMSB === 0 && preset.bankLSB === 0).map((preset) => preset.program);
  expect(new Set(programs)).toEqual(new Set(Array.from({ length: 128 }, (_, index) => index)));
  expect(bank.presets.some((preset) => preset.isGMGSDrum && preset.program === 0)).toBe(true);
  expect(bank.samples.length).toBeGreaterThan(0);

  const rendered = await renderScoreWav(scoreFixture(), { soundfont: bytes, sampleRate: 22050, gain: defaultSoundfont.gain, tailSeconds: 0 });
  const pcm = new DataView(rendered.bytes.buffer, rendered.bytes.byteOffset, rendered.bytes.byteLength);
  expect(new TextDecoder().decode(rendered.bytes.subarray(0, 4))).toBe("RIFF");
  expect(pcm.getUint16(22, true)).toBe(2);
  expect(pcm.getUint32(24, true)).toBe(22050);
  expect(pcm.getUint32(40, true)).toBe(rendered.bytes.byteLength - 44);
  const frames = (rendered.bytes.byteLength - 44) / 4;
  expect(frames).toBeGreaterThanOrEqual(22050 * 4);
  let leftEnergy = 0, rightEnergy = 0;
  for (let frame = 0; frame < frames; frame++) {
    leftEnergy += (pcm.getInt16(44 + frame * 4, true) / 32768) ** 2;
    rightEnergy += (pcm.getInt16(46 + frame * 4, true) / 32768) ** 2;
  }
  expect(Math.sqrt(leftEnergy / frames)).toBeGreaterThan(0.0001);
  expect(Math.sqrt(rightEnergy / frames)).toBeGreaterThan(0.0001);
});
it("decodes each specialist recording with the current playback synthesizer and recovers after a failed bank load", async () => {
  const font = defaultSoundfont;
  const bytes = new Uint8Array(await readFile(join(root, "public", font.sf2Url))).buffer;
  const synth = new IndependentSynthesizer({ fetchBytes: async (url) => {
    if (url !== font.sf2Url) throw new Error("Unavailable bank");
    return bytes;
  } });
  const configuration = { soundfont: font, trackSoundfonts: {}, mix: [{ volume: 100, muted: false, solo: false }], countSamples: [], soundfontCache: "active" as const, soundfontCacheBytes: 256 * 1024 * 1024 };
  const planFor = (program: number, key: number, drums: boolean): PerformancePlan => ({
    events: [
      { type: "program", tick: 0, partId: 1, channel: 0, program },
      { type: "note", tick: 0, endTick: 960, partId: 1, channel: 0, key, velocity: 100 },
    ],
    tempos: [{ tick: 0, bpm: 120, milliseconds: 0 }], duration: 500, endTick: 960,
    partIds: [1], drumPartIds: drums ? [1] : [], beats: [], bars: [], beatsByPart: {}, firstBySource: {},
  });
  try {
    synth.setPlan(planFor(0, 60, false));
    await expect(synth.prepare({ ...configuration, soundfont: { ...font, sf2Url: "/unavailable.sf3" } }, 22050)).rejects.toThrow("Unavailable bank");
    for (const [program, key, drums] of [
      [0, 60, false], [24, 60, false], [27, 60, false], [30, 60, false],
      [33, 43, false], [34, 43, false], [46, 60, false], [71, 60, false],
      [74, 74, false], [0, 38, true],
    ] as const) {
      synth.setPlan(planFor(program, key, drums));
      await synth.prepare(configuration, 22050);
      await synth.start({ position: 0, speed: 100, loop: null, metronome: false, countIn: false, sampleRate: 22050 });
      const pcm = synth.render(8192);
      expect(pcm.left.every(Number.isFinite)).toBe(true);
      expect(pcm.right.every(Number.isFinite)).toBe(true);
      expect(pcm.left.reduce((sum, sample) => sum + sample * sample, 0), `${drums ? "drums" : "program"} ${program}`).toBeGreaterThan(0.001);
      expect(synth.groupCount).toBe(1);
    }
  } finally { synth.release(); }
});
it("ships no archived engine modules, binary locations or third-party score samples", async () => {
  const engine = await files(join(root, "packages/engine/src"));
  for (const filename of engine) {
    expect(filename).not.toMatch(/\/src\/(vendor|layout|notation|audio|midi|playback)\//);
    const source = await readFile(filename, "utf8");
    expect(source).not.toMatch(/\bstatic\d*\.[\w-]+(?:\.[\w-]+)+\b|fluidsynthWasm|stretchWasm|notation\.css/);
  }
  const publicFiles = await files(join(root, "public"));
  expect(publicFiles.some((name) => /(?:fusion|SGM|97-r9034417|master-of-puppets|\.opus$)/i.test(name))).toBe(false);
  // Source-specific license names remain intact; no redundant MuseScore bank
  // or upstream comparison recordings are shipped alongside the combined SF3.
  expect(publicFiles.some((name) => /(?:MuseScore_General.*\.sf[23]|musescore-source)/i.test(name))).toBe(false);
  expect(publicFiles.some((name) => /(?:GeneralUser-GS\.sf2|watertower-last-train\.mp3)$/i.test(name))).toBe(false);
  expect(publicFiles.some((name) => name.includes("/recorded-gm/previews/"))).toBe(false);
});

it.each([
  ["percussion.ts", "packages/engine/src/core/percussion.ts"],
  ["alphatab-core-export.patch", "patches/@coderline+alphatab+1.8.4.patch"],
])("ships the current %s alongside its notice", async (distributedPath, sourcePath) => {
  const [distributed, source] = await Promise.all([
    readFile(join(root, "public/notices/independent", distributedPath)),
    readFile(join(root, sourcePath)),
  ]);
  expect(distributed.equals(source)).toBe(true);
});
