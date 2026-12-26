import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { SoundBankLoader, SpessaSynthProcessor } from 'spessasynth_core';
import { decodeCountSample, IndependentSynthesizer, type SynthesisDependencies } from '@local-score/engine/independent/synthesis';
import type { PerformancePlan } from '@local-score/engine/independent/performance';
import type { AudioConfiguration } from '../packages/engine/src/independent/audio-protocol';

const configuration: AudioConfiguration = {
  soundfont: { sf2Url: 'bass', name: 'Bass', gain: 0.1 },
  trackSoundfonts: {}, mix: [], countSamples: [], soundfontCache: 'active', soundfontCacheBytes: 0,
};
const playback = { position: 0, speed: 100, loop: null, metronome: false, countIn: false, sampleRate: 22050 };
const plan: PerformancePlan = {
  events: [{ type: 'note', partId: 1, channel: 0, key: 43, velocity: 80, tick: 0, endTick: 960 }],
  tempos: [{ tick: 0, bpm: 120, milliseconds: 0 }], partIds: [1], drumPartIds: [],
  duration: 500, endTick: 960, beats: [], bars: [], beatsByPart: {}, firstBySource: {},
};
let bank: ArrayBuffer;
let count: ArrayBuffer;
let synth: IndependentSynthesizer;

beforeAll(async () => {
  const bytes = async (path: string) => new Uint8Array(await readFile(new URL(path, import.meta.url))).buffer;
  bank = await bytes('../public/soundfont/freepats/Finger_Bass_YR.sf2');
  count = await bytes('../public/audio/count-in/1.wav');
});

function setup(dependencies: SynthesisDependencies = {}, timeline = plan) {
  synth = new IndependentSynthesizer({ fetchBytes: async () => bank, ...dependencies });
  synth.setPlan(timeline);
}

afterEach(() => {
  synth?.release();
  vi.restoreAllMocks();
});

it('skips parsing entirely when the user stops while a bank fingerprint is pending', async () => {
  const parse = vi.spyOn(SoundBankLoader, 'fromArrayBuffer');
  const hash = vi.fn(async () => {
    synth.cancelPreparation();
    return 'bass';
  });
  setup({ hash });
  await expect(synth.prepare(configuration)).rejects.toThrow('已取消');
  expect(hash).toHaveBeenCalledOnce();
  expect(parse).not.toHaveBeenCalled();
  expect(synth.groupCount).toBe(0);
});

it('keeps the new bank and routing when a superseded preparation finishes late', async () => {
  let complete!: (value: string) => void;
  let ready!: () => void;
  const pending = new Promise<string>(resolve => { complete = resolve; });
  const started = new Promise<void>(resolve => { ready = resolve; });
  const hash = vi.fn(async () => 'bass').mockImplementationOnce(() => { ready(); return pending; });
  setup({ hash, fetchBytes: async url => url === 'bass' ? bank : bank.slice(0) });
  const older = synth.prepare(configuration, playback.sampleRate);
  await started;
  await synth.prepare({ ...configuration, soundfont: { ...configuration.soundfont, sf2Url: 'copy' } }, playback.sampleRate);
  complete('bass');
  await expect(older).rejects.toThrow('已取消');
  expect(synth.groupCount).toBe(1);
  await synth.start(playback);
  expect(synth.render(4096).left.some(value => value !== 0)).toBe(true);
});

it('aborts outstanding requests in a failed batch and does not reuse broken bank bytes', async () => {
  let signal: AbortSignal | undefined;
  const fetchBytes = vi.fn(async (_url: string, _signal: AbortSignal) => bank)
    .mockImplementationOnce(async () => { throw new Error('unavailable'); })
    .mockImplementationOnce((_url, current) => new Promise((_resolve, reject) => {
      signal = current;
      current.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    }))
    .mockResolvedValueOnce(new ArrayBuffer(8));
  setup({ fetchBytes }, { ...plan, partIds: [1, 2] });
  const twoBanks = { ...configuration, trackSoundfonts: {
    2: { ...configuration.soundfont, sf2Url: 'second', bank: 0, program: 0 },
  } };
  await expect(synth.prepare(twoBanks)).rejects.toThrow('unavailable');
  expect(signal?.aborted).toBe(true);
  await expect(synth.prepare(configuration)).rejects.toThrow();
  await synth.prepare(configuration);
  expect(fetchBytes).toHaveBeenCalledTimes(4);
  expect(synth.groupCount).toBe(1);
});

it('can retry a failed fingerprint without losing the active processor', async () => {
  const hash = vi.fn(async () => 'bass').mockRejectedValueOnce(new Error('digest unavailable'));
  const destroy = vi.spyOn(SpessaSynthProcessor.prototype, 'destroySynthProcessor');
  setup({ hash });
  await expect(synth.prepare(configuration)).rejects.toThrow('digest unavailable');
  await synth.prepare(configuration, playback.sampleRate);
  await synth.prepare(configuration, playback.sampleRate);
  expect(hash).toHaveBeenCalledTimes(2);
  expect(destroy).not.toHaveBeenCalled();
  synth.release();
  expect(destroy).toHaveBeenCalledOnce();
});

it('rolls back a failed prewarm and disposes only the uncommitted processor', async () => {
  const destroy = vi.spyOn(SpessaSynthProcessor.prototype, 'destroySynthProcessor');
  setup();
  await synth.prepare(configuration, playback.sampleRate);
  const invalid = SoundBankLoader.fromArrayBuffer(bank);
  for (const sample of invalid.samples)
    vi.spyOn(sample, 'getAudioData').mockImplementation(() => { throw new Error('bad sample'); });
  vi.spyOn(SoundBankLoader, 'fromArrayBuffer').mockReturnValueOnce(invalid);
  await expect(synth.prepare(configuration, 48000)).rejects.toThrow('bad sample');
  expect(destroy).toHaveBeenCalledOnce();
  expect(synth.groupCount).toBe(1);
  await synth.start(playback);
  expect(synth.render(4096).left.some(value => value !== 0)).toBe(true);
  synth.release();
  expect(destroy).toHaveBeenCalledTimes(2);
});

it('rejects a count-in WAV ending inside an audio frame instead of silently clipping it', () => {
  const broken = count.slice(0);
  const data = Buffer.from(broken).indexOf('data') + 4;
  const view = new DataView(broken);
  view.setUint32(data, view.getUint32(data, true) - 1, true);
  expect(() => decodeCountSample(broken)).toThrow('采样不完整');
});

it('retries invalid count-in data and reuses only the active set across mix changes', async () => {
  let broken = true;
  const fetchBytes = vi.fn(async (url: string) => {
    if (url === 'bass') return bank;
    if (broken && url === 'count-4') return new ArrayBuffer(8);
    return count;
  });
  setup({ fetchBytes });
  const settings = { ...configuration, countSamples: Array.from({ length: 8 }, (_, i) => 'count-' + i) };
  const request = { ...playback, countIn: true };
  await synth.prepare(settings, playback.sampleRate);
  await expect(synth.start(request)).rejects.toThrow('PCM WAV');
  broken = false;
  await synth.start(request);
  const first = synth.render(2048);
  expect(first.countInMilliseconds).toBeGreaterThan(0);
  synth.stop();
  fetchBytes.mockClear();
  await synth.prepare({ ...settings, mix: [{ volume: 75, muted: false, solo: false }] }, playback.sampleRate);
  await synth.start(request);
  expect(synth.render(2048).left).toEqual(first.left);
  expect(fetchBytes).not.toHaveBeenCalled();
  synth.stop();
  await synth.prepare({ ...settings, countSamples: settings.countSamples.map(id => id + '-new') });
  await synth.start(request);
  expect(fetchBytes).toHaveBeenCalledTimes(8);
  synth.release();
  await synth.prepare(settings);
  await synth.start(request);
  expect(fetchBytes).toHaveBeenCalledTimes(17);
});

const note = (tick: number, endTick: number, key = 43) =>
  ({ type: 'note' as const, partId: 1, channel: 0, velocity: 80, key, tick, endTick });

it.each([200, 85])('starts the score on the next exact frame after count-in at %i percent', async speed => {
  const sampleRate = 48000;
  const frames = Math.ceil(2 * sampleRate * 100 / speed);
  const settings = { ...configuration, countSamples: Array.from({ length: 8 }, (_, i) => 'count-' + i) };
  const render = async (block: number) => {
    setup({ fetchBytes: async url => url === 'bass' ? bank : count });
    await synth.prepare(settings, sampleRate);
    await synth.start({ ...playback, sampleRate, speed, countIn: true });
    const samples = new Float32Array(frames);
    for (let i = 0; i < frames; i += block) samples.set(synth.render(Math.min(block, frames - i)).left, i);
    expect(synth.position).toBe(0);
    const start = synth.render(1);
    expect(start.songPosition).toBeCloseTo(1000 * speed / (sampleRate * 100), 8);
    expect(start.countInMilliseconds).toBeCloseTo(frames * 1000 / sampleRate, 8);
    synth.release();
    return Buffer.from(samples.buffer);
  };
  expect(Buffer.compare(await render(128), await render(4096))).toBe(0);
});

it.each([
  [48000, 480, 12000],
  [44100, 192, 4410],
  [22050, 480, 5513], // 250 ms falls halfway between two samples.
])('places an attack on the same frame across render boundaries at %i Hz', async (sampleRate, tick, onset) => {
  const render = async (split: boolean) => {
    const attack = { ...note(tick, 960), get velocity() { return 80; } };
    setup({}, { ...plan, events: [attack] });
    await synth.prepare(configuration, sampleRate);
    await synth.start({ ...playback, sampleRate });
    const velocity = vi.spyOn(attack, 'velocity', 'get');
    if (split) {
      synth.render(onset);
      expect(velocity).not.toHaveBeenCalled();
    }
    const samples = synth.render(split ? 512 : onset + 512).left.slice(-512);
    expect(velocity).toHaveBeenCalled();
    synth.release();
    expect(samples.some(value => value !== 0)).toBe(true);
    return Buffer.from(samples.buffer);
  };
  expect(Buffer.compare(await render(false), await render(true))).toBe(0);
});

it('does not send a skipped attack’s release into a newer held note of the same pitch on seek', async () => {
  const render = async (events: PerformancePlan['events']) => {
    setup({}, { ...plan, events });
    await synth.prepare(configuration, playback.sampleRate);
    await synth.start({ ...playback, position: 375 });
    const pcm = synth.render(1024);
    synth.release();
    expect(pcm.left.some(value => Math.abs(value) > 0.0001)).toBe(true);
    return Buffer.from(pcm.left.buffer);
  };
  const later = note(240, 960);
  expect(Buffer.compare(await render([note(0, 480), later]), await render([later]))).toBe(0);
});

it('does not rescan finished notes on each return to a short passage at the end of a long score', async () => {
  let reads = 0;
  const events = Array.from({ length: 4096 }, (_, index) => ({
    ...note(index * 960, 0),
    get endTick() { reads++; return index * 960 + 480; },
  }));
  const start = events.length * 500;
  setup({}, { ...plan, events, duration: start + 500, endTick: (events.length + 1) * 960 });
  await synth.prepare(configuration, playback.sampleRate);
  reads = 0;
  await synth.start({ ...playback, position: start, loop: [start, start + 100] });
  const result = synth.render(14000);
  expect(result.finished).toBe(false);
  expect(result.songPosition).toBeCloseTo(start + (14000 * 1000 / playback.sampleRate) % 100, 5);
  expect(reads).toBe(0);
});

it.each([100, 50, 150])('seeks into overlapping sustains at speed %i with the same PCM as continuous playback', async speed => {
  // A short inner note, a later release, a controller and a tempo change
  // exercise the exact reset state. Supply events out of tick order.
  const timeline: PerformancePlan = {
    ...plan, duration: 1200, endTick: 1344,
    tempos: [...plan.tempos, { tick: 384, milliseconds: 200, bpm: 60 }],
    events: [
      note(288, 960, 48), note(192, 336, 46), note(0, 1152),
      { type: 'control', tick: 144, controller: 10, value: 39, channel: 0, partId: 1 },
    ],
  };
  const position = 300;
  const frames = position * playback.sampleRate / (10 * speed);
  const render = async (seek: boolean) => {
    setup({}, timeline);
    await synth.prepare(configuration, playback.sampleRate);
    await synth.start({ ...playback, position: seek ? position : 0, speed });
    if (!seek) synth.render(frames);
    const { left, right } = synth.render(512);
    synth.release();
    return [...left, ...right];
  };
  const reference = await render(false);
  expect(reference.some(value => Math.abs(value) > 0.0001)).toBe(true);
  const located = await render(true);
  const difference = Math.max(...reference.map((sample, i) => Math.abs(sample - located[i])));
  expect(difference).toBeLessThan(0.000001);
});

it('restores earlier controls, leaves an exact release silent and includes attacks at the seek boundary', async () => {
  const control = { type: 'control' as const, tick: 24, controller: 10, value: 10, channel: 0, partId: 1 };
  const render = async (events: PerformancePlan['events']) => {
    setup({}, { ...plan, events });
    await synth.prepare(configuration, playback.sampleRate);
    await synth.start({ ...playback, position: 250 });
    const { left, right } = synth.render(2048);
    synth.release();
    return { left, right };
  };
  const silent = await render([note(0, 480), note(48, 480)]);
  expect(silent.left.every(value => value === 0)).toBe(true);
  const current = await render([note(0, 480), control, note(480, 960)]);
  const atBoundary = await render([{ ...control, tick: 480 }, note(480, 960)]);
  const centered = await render([note(480, 960)]);
  expect(current.left.some(value => value !== 0)).toBe(true);
  expect(Buffer.compare(Buffer.from(current.left.buffer), Buffer.from(atBoundary.left.buffer))).toBe(0);
  expect(Buffer.compare(Buffer.from(current.right.buffer), Buffer.from(centered.right.buffer))).not.toBe(0);
});

it('keeps a non-integer loop aligned to the output clock across render blocks at practice speed', async () => {
  setup({}, { ...plan, events: [], bars: [
    { sourceMeasure: 0, start: 0, end: 500, numerator: 4, denominator: 4, clicks: [0, 125, 250, 375] },
  ] });
  await synth.prepare(configuration, playback.sampleRate);
  const position = 125, length = 136.7, speed = 135;
  await synth.start({ ...playback, speed, position, loop: [position, position + length], metronome: true });
  let frames = 0;
  for (const size of [8192, 16384, 512, 16384]) {
    const block = synth.render(size);
    frames += size;
    const cursor = position + ((frames * 1000 / playback.sampleRate) * speed / 100) % length;
    expect(block.songPosition).toBeCloseTo(cursor, 6);
    expect(synth.position).toBeCloseTo(cursor, 6);
    expect(block.left.some(value => value !== 0)).toBe(true);
  }
});

it.each([4096, 4100, 1])('ends a %i-frame score on the last written frame without padding a silent block', async frames => {
  const duration = frames * 1000 / playback.sampleRate;
  setup({}, { ...plan, events: [], duration });
  await synth.prepare(configuration, playback.sampleRate);
  await synth.start(playback);
  const first = synth.render(4096);
  expect(first.finished).toBe(frames <= 4096);
  const last = frames > 4096 ? synth.render(4096) : first;
  expect(last.finished).toBe(true);
  expect(last.left.length).toBe((frames - 1) % 4096 + 1);
  expect(last.right.length).toBe(last.left.length);
  expect(last.songPosition).toBeCloseTo(duration, 6);
});

it('keeps the last frame exact after thousands of synthesis blocks at 44.1 kHz', async () => {
  const sampleRate = 44100;
  const duration = 30000;
  setup({}, { ...plan, events: [], duration, endTick: 57600 });
  await synth.prepare(configuration, sampleRate);
  await synth.start({ ...playback, sampleRate });
  let frames = 0;
  for (let i = 0; i < 100; i++) {
    const chunk = synth.render(16384);
    frames += chunk.left.length;
    if (chunk.finished) break;
  }
  expect(frames).toBe(30 * sampleRate);
  expect(synth.position).toBe(duration);
});

it('rejects invalid loop boundaries before entering the worker render loop', async () => {
  setup();
  await synth.prepare(configuration, playback.sampleRate);
  for (const loop of [[100, 100], [0, Number.NaN], [100, 5], [-5, 100], [0, plan.duration + 1]] as [number, number][])
    await expect(synth.start({ ...playback, loop })).rejects.toThrow('循环时间无效');
});
