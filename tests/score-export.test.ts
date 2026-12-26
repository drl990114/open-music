import { readFile } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { IndependentSynthesizer } from "@local-score/engine/independent/synthesis";
import { importGuitarPro } from "@local-score/importers/guitar-pro";
import { exportScore, renderScoreWav } from "@local-score/score-tools/exporter";
import { scoreFixture } from "./score-fixture";
import { compilePerformance, tickToMilliseconds } from "@local-score/engine/independent/performance";
import { BasicMIDI } from "spessasynth_core";

it("exports current edits to GP, MIDI and lossless JSON without regenerating the old alphaTex", async () => {
  const song = scoreFixture();
  song.title = "Latest revision";
  song.parts[0].measures[0].voices[0].beats[0].notes[0].fret = 9;
  Object.assign(song.parts[0], { customExtension: { preserved: true } });
  const json = exportScore(song, { format: "json" });
  expect(JSON.parse(new TextDecoder().decode(json.bytes))).toEqual(song);
  const gp = exportScore(song, { format: "gp" });
  const loaded = await importGuitarPro(gp.bytes);
  expect(loaded.title).toBe("Latest revision");
  expect(loaded.parts[0].measures[0].voices[0].beats[0].notes[0].fret).toBe(9);
  expect(new TextDecoder().decode(exportScore(song, { format: "mid" }).bytes.slice(0, 4))).toBe("MThd");
});

it("encodes a short 3/32 measure without a rounding frame and stops silence at the exact threshold", async () => {
  const soundfont = new Uint8Array(await readFile(new URL("../public/soundfont/freepats/Finger_Bass_YR.sf2", import.meta.url)));
  const song = scoreFixture();
  const part = song.parts[0];
  part.automations!.tempo![0].bpm = 175;
  part.measures = [{ signature: [3, 32], voices: [{ beats: [0, 1, 2].map(fret =>
    ({ type: 32, duration: [1, 32], notes: [{ string: 0, fret }] })) }] }];
  const render = (tailSeconds: number) => renderScoreWav(song, { soundfont, sampleRate: 22050, tailSeconds,
    mix: [{ partId: 3, volume: 100, muted: true, solo: false }] });
  const frames = (bytes: Uint8Array) => (bytes.length - 44) / 4;
  expect(frames((await render(0)).bytes)).toBe(2835);
  const tail = await render(1);
  expect(frames(tail.bytes)).toBe(2835 + 11025);
  expect(new DataView(tail.bytes.buffer).getUint32(40, true)).toBe(tail.bytes.length - 44);
  expect(tail.warnings).toEqual([]);
});

it("honors cancellation during the final yield and releases the offline synthesizer", async () => {
  const soundfont = new Uint8Array(await readFile(new URL("../public/soundfont/freepats/Finger_Bass_YR.sf2", import.meta.url)));
  const controller = new AbortController();
  const release = vi.spyOn(IndependentSynthesizer.prototype, "release");
  const original = IndependentSynthesizer.prototype.renderTail;
  const tail = vi.spyOn(IndependentSynthesizer.prototype, "renderTail").mockImplementationOnce(function (this: IndependentSynthesizer, frames) {
    queueMicrotask(() => controller.abort());
    return original.call(this, frames);
  });
  try {
    await expect(renderScoreWav(scoreFixture(), { soundfont, signal: controller.signal, tailSeconds: 1 / 44100 }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(release).toHaveBeenCalledOnce();
  } finally { tail.mockRestore(); release.mockRestore(); }
});

it("renders real stereo PCM, honors mix and gain without normalization, and drains releases", async () => {
  const soundfont = new Uint8Array(await readFile(new URL("../public/soundfont/freepats/Finger_Bass_YR.sf2", import.meta.url)));
  const song = scoreFixture();
  song.parts[0].measures = song.parts[0].measures.slice(0, 1);
  const render = (gain: number, muted = false) => renderScoreWav(song, { soundfont, sampleRate: 22050, gain, tailSeconds: 1, mix: [{ partId: 3, volume: 100, muted, solo: false }], trackSoundfonts: { 3: { bytes: soundfont, gain, bank: 0, program: 0 } } });
  const low = await render(0.05), high = await render(0.1), muted = await render(0.1, true);
  function levels(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let left = 0, right = 0;
    const frames = (bytes.length - 44) / 4;
    for (let index = 0; index < frames; index++) { left += (view.getInt16(44 + index * 4, true) / 32768) ** 2; right += (view.getInt16(46 + index * 4, true) / 32768) ** 2; }
    return [Math.sqrt(left / frames), Math.sqrt(right / frames)];
  }
  expect(new TextDecoder().decode(high.bytes.slice(0, 4))).toBe("RIFF");
  expect(new DataView(high.bytes.buffer).getUint32(24, true)).toBe(22050);
  expect(high.bytes.length).toBeGreaterThan(44 + 22050 * 2 * 4);
  const a = levels(low.bytes), b = levels(high.bytes);
  expect(b[0]).toBeGreaterThan(0.0001);
  expect(b[1]).toBeGreaterThan(0.0001);
  expect(b[0] / a[0]).toBeCloseTo(2, 1);
  expect(levels(muted.bytes)).toEqual([0, 0]);
  const aborted = new AbortController(); aborted.abort();
  await expect(renderScoreWav(song, { soundfont, signal: aborted.signal })).rejects.toBeDefined();
});

it("preserves performed pitches, rhythm, tempo changes and repeats through actual GP and MIDI exports", async () => {
  const song = scoreFixture();
  song.parts[0].measures[0].repeatStart = true;
  song.parts[0].measures[1].repeat = 2;
  song.parts[0].automations!.tempo!.push({ measure: 1, position: 0, bpm: 90, type: 4 });
  song.parts[0].measures[0].voices[0].beats[0] = { type: 8, duration: [1, 8], notes: [{ fret: 7, string: 0 }] };
  song.parts[0].measures[0].voices[0].beats[1] = { type: 4, duration: [3, 8], dots: 1, notes: [{ fret: 9, string: 1 }] };
  const events = (source: typeof song) => {
    const plan = compilePerformance(source);
    return plan.events.flatMap((event) => event.type === "note" ? [{ pitch: event.key, start: Number((tickToMilliseconds(plan.tempos, event.tick) / 1000).toFixed(5)), length: Number(((tickToMilliseconds(plan.tempos, event.endTick) - tickToMilliseconds(plan.tempos, event.tick)) / 1000).toFixed(5)) }] : []).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  };
  const expected = events(song);
  expect(expected).toHaveLength(16);
  expect(expected[0]).toEqual({ pitch: 50, start: 0, length: 0.25 });
  expect(expected[1]).toEqual({ pitch: 47, start: 0.25, length: 0.75 });
  const loaded = await importGuitarPro(exportScore(song, { format: "gp" }).bytes);
  expect(events(loaded)).toEqual(expected);
  const midiBytes = exportScore(song, { format: "midi" }).bytes;
  const parsed = BasicMIDI.fromArrayBuffer(new Uint8Array(midiBytes).buffer);
  const actual = parsed.getNoteTimes().flat().map((note) => ({ pitch: note.midiNote, start: Number(note.start.toFixed(5)), length: Number(note.length.toFixed(5)) })).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  expect(actual).toHaveLength(expected.length);
  actual.forEach((event, index) => {
    expect(event.pitch).toBe(expected[index].pitch);
    // SMF stores tempo as integer microseconds/quarter; fractional BPM timing
    // accumulates a few microseconds over repeats, unlike the floating timeline.
    expect(Math.abs(event.start - expected[index].start)).toBeLessThan(0.00005);
    expect(Math.abs(event.length - expected[index].length)).toBeLessThan(0.00005);
  });
  expect(new Set(parsed.tempoChanges.map((item) => Math.round(item.tempo)))).toEqual(new Set([90, 120]));
});

it("uses 44.1 kHz by default and excludes other tracks when one track is solo", async () => {
  const soundfont = new Uint8Array(await readFile(new URL("../public/soundfont/freepats/Finger_Bass_YR.sf2", import.meta.url)));
  const single = scoreFixture(); single.parts[0].measures = single.parts[0].measures.slice(0, 1);
  const ensemble = structuredClone(single);
  const other = structuredClone(ensemble.parts[0]); other.partId = 8;
  other.measures[0].voices[0].beats.forEach((beat) => { beat.notes[0].fret = (beat.notes[0].fret ?? 0) + 5; });
  ensemble.parts.push(other);
  const bank = { bytes: soundfont, bank: 0, program: 0, gain: 0.1 };
  const reference = await renderScoreWav(single, { soundfont, tailSeconds: 0, trackSoundfonts: { 3: bank }, mix: [{ partId: 3, volume: 100, muted: false, solo: false }] });
  const solo = await renderScoreWav(ensemble, { soundfont, tailSeconds: 0, trackSoundfonts: { 3: bank, 8: bank }, mix: [{ partId: 3, volume: 100, muted: false, solo: true }, { partId: 8, volume: 127, muted: false, solo: false }] });
  expect(new DataView(solo.bytes.buffer).getUint32(24, true)).toBe(44100);
  expect(solo.bytes).toEqual(reference.bytes);
});
