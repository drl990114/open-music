import {
  SoundBankLoader,
  SPESSASYNTH_GAIN_FACTOR,
  SpessaLog,
  SpessaSynthProcessor,
  type BasicSample,
  type BasicSoundBank,
} from "spessasynth_core";
import type { Soundfont, TrackSoundfont } from "../runtime/protocol.ts";
import type {
  AudioConfiguration,
  IndependentMix,
  PcmChunk,
  PlaybackRequest,
} from "./audio-protocol.ts";
import {
  tickToMilliseconds,
  type PerformanceEvent,
  type PerformancePlan,
} from "./performance.ts";

interface Group {
  key: string;
  synth: SpessaSynthProcessor;
  bank: BasicSoundBank;
  channels: Set<number>;
  decoded: Set<BasicSample>;
  decodedBytes: number;
  left: Float32Array;
  right: Float32Array;
}
interface Route {
  group: Group;
  font: Soundfont | TrackSoundfont;
  channels: Set<number>;
  mix: IndependentMix;
  drums: boolean;
}
interface Scheduled {
  time: number;
  event: PerformanceEvent;
  off?: boolean;
}
interface Sample {
  data: Float32Array;
  sampleRate: number;
}
export interface SynthesisDependencies {
  fetchBytes?: (url: string, signal: AbortSignal) => Promise<ArrayBuffer>;
  hash?: (bytes: ArrayBuffer) => Promise<string>;
}
const defaultFetch = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, { signal });
  if (!response.ok)
    throw new Error(`音源加载失败 (${response.status}): ${url}`);
  return response.arrayBuffer();
};
const defaultHash = async (bytes: ArrayBuffer) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
export const SYNTHESIS_BUDGET = Object.freeze({
  groups: 16,
  encodedBytes: 512 * 1024 * 1024,
  decodedBytes: 256 * 1024 * 1024,
  voicesPerGroup: 256,
});
const silentMix = (): IndependentMix => ({
  volume: 100,
  muted: false,
  solo: false,
});

/** Strict RIFF PCM decoder used for locally supplied, provenance-reviewed count samples. */
export function decodeCountSample(buffer: ArrayBuffer): Sample {
  const bytes = new Uint8Array(buffer),
    view = new DataView(buffer);
  const ascii = (offset: number, length: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (bytes.length < 12 || ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WAVE")
    throw new Error("数字预备拍需提供 PCM WAV 采样");
  let format = 0,
    channels = 0,
    sampleRate = 0,
    bits = 0,
    start = 0,
    size = 0;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const length = view.getUint32(offset + 4, true),
      body = offset + 8;
    if (body + length > bytes.length) throw new Error("数字预备拍采样不完整");
    if (ascii(offset, 4) === "fmt " && length >= 16) {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    }
    if (ascii(offset, 4) === "data") {
      start = body;
      size = length;
    }
    offset = body + length + (length % 2);
  }
  if (
    ![1, 2].includes(channels) ||
    sampleRate < 8000 ||
    sampleRate > 192000 ||
    !size ||
    !((format === 1 && bits === 16) || (format === 3 && bits === 32))
  )
    throw new Error("数字预备拍仅支持 16-bit PCM 或 Float32 WAV");
  const width = bits / 8,
    count = Math.floor(size / (channels * width)),
    data = new Float32Array(count);
  for (let frame = 0; frame < count; frame++)
    for (let channel = 0; channel < channels; channel++) {
      const offset = start + (frame * channels + channel) * width;
      const value =
        format === 1
          ? view.getInt16(offset, true) / 32768
          : view.getFloat32(offset, true);
      if (!Number.isFinite(value)) throw new Error("数字预备拍包含无效采样");
      data[frame] += value / channels;
    }
  return { data, sampleRate };
}

/** A Worker-owned bank pool: each unique bank/config owns exactly one synthesizer. */
export class IndependentSynthesizer {
  private groups = new Map<string, Group>();
  private routes = new Map<number, Route>();
  private cache = new Map<string, ArrayBuffer>();
  private loading = new Map<string, Promise<ArrayBuffer>>();
  private hashes = new WeakMap<ArrayBuffer, Promise<string>>();
  private channelsByPart = new Map<number, Set<number>>();
  private counts: Sample[] = [];
  private abort = new AbortController();
  private generation = 0;
  private plan?: PerformancePlan;
  private configuration?: AudioConfiguration;
  private playback?: PlaybackRequest;
  private scheduled: Scheduled[] = [];
  private eventIndex = 0;
  private songPosition = 0;
  private countRemaining = 0;
  private countDuration = 0;
  private countStep = 0;
  private sampleRate = 48000;
  private clickTimes: { time: number; accent: boolean }[] = [];
  private clickIndex = 0;
  private readonly mixedLeft = new Float32Array(128);
  private readonly mixedRight = new Float32Array(128);
  private fetchBytes: NonNullable<SynthesisDependencies["fetchBytes"]>;
  private hash: NonNullable<SynthesisDependencies["hash"]>;
  constructor(dependencies: SynthesisDependencies = {}) {
    this.fetchBytes = dependencies.fetchBytes ?? defaultFetch;
    this.hash = dependencies.hash ?? defaultHash;
    SpessaLog.setLogLevel(false, false, false);
  }
  get groupCount() {
    return this.groups.size;
  }
  get position() {
    return this.songPosition;
  }
  setPlan(plan: PerformancePlan) {
    this.plan = plan;
    this.channelsByPart.clear();
    for (const event of plan.events) {
      const channels =
        this.channelsByPart.get(event.partId) ?? new Set<number>();
      channels.add(event.channel);
      this.channelsByPart.set(event.partId, channels);
    }
    this.clickTimes = plan.bars.flatMap((bar) =>
      bar.clicks.map((time, i) => ({ time, accent: i === 0 })),
    );
    this.scheduled = plan.events
      .flatMap((event) => {
        const first: Scheduled = {
          time: tickToMilliseconds(plan.tempos, event.tick),
          event,
        };
        return event.type === "note"
          ? [
              first,
              {
                time: tickToMilliseconds(plan.tempos, event.endTick),
                event,
                off: true,
              },
            ]
          : [first];
      })
      .sort((a, b) => a.time - b.time || Number(!!b.off) - Number(!!a.off));
    this.playback = undefined;
  }
  private bytes(url: string): Promise<ArrayBuffer> {
    const cached = this.cache.get(url);
    if (cached) {
      this.cache.delete(url);
      this.cache.set(url, cached);
      return Promise.resolve(cached);
    }
    const pending = this.loading.get(url);
    if (pending) return pending;
    const signal = this.abort.signal;
    const result = this.fetchBytes(url, signal)
      .then((bytes) => {
        if (signal.aborted) throw new Error("音源准备已取消");
        this.cache.set(url, bytes);
        return bytes;
      })
      .finally(() => {
        if (this.loading.get(url) === result) this.loading.delete(url);
      });
    this.loading.set(url, result);
    return result;
  }
  cancelPreparation() {
    this.generation++;
    this.abort.abort();
    this.abort = new AbortController();
    this.loading.clear();
  }
  async prepare(
    configuration: AudioConfiguration,
    sampleRate = 48000,
  ): Promise<void> {
    if (!this.plan) throw new Error("尚未载入曲谱时间线");
    this.cancelPreparation();
    const generation = this.generation;
    const previousGroups = this.groups;
    const nextGroups = new Map<string, Group>(),
      nextRoutes = new Map<number, Route>();
    const owned: Group[] = [];
    const activeUrls = new Set<string>();
    try {
      // Downloads overlap; parsing and bank ownership remain serialized below.
      const entries = await Promise.all(
        this.plan.partIds.map(async (partId, index) => {
          const font =
            configuration.trackSoundfonts[partId] ?? configuration.soundfont;
          activeUrls.add(font.sf2Url);
          return { partId, index, font, bytes: await this.bytes(font.sf2Url) };
        }),
      );
      const uniqueBytes = new Set(entries.map((entry) => entry.bytes));
      if (
        [...uniqueBytes].reduce((sum, bytes) => sum + bytes.byteLength, 0) >
        SYNTHESIS_BUDGET.encodedBytes
      )
        throw new Error("活动音源超过 512 MiB 内存预算");
      for (const entry of entries) {
        if (generation !== this.generation) throw new Error("音源准备已取消");
        let fingerprint = this.hashes.get(entry.bytes);
        if (!fingerprint) {
          fingerprint = this.hash(entry.bytes);
          this.hashes.set(entry.bytes, fingerprint);
        }
        const key = `${await fingerprint}:${sampleRate}:default-effects-v1`;
        let group = nextGroups.get(key) ?? previousGroups.get(key);
        if (!group) {
          if (nextGroups.size >= SYNTHESIS_BUDGET.groups)
            throw new Error("活动音源超过 16 个独立音源组预算");
          const bank = SoundBankLoader.fromArrayBuffer(entry.bytes);
          const synth = new SpessaSynthProcessor(sampleRate, {
            eventsEnabled: false,
          });
          synth.soundBankManager.addSoundBank(bank, key);
          await synth.processorInitialized;
          // Font gains were calibrated without Spessa's built-in attenuation.
          // Restore that contract globally; the output worklet limits peaks.
          synth.setSystemParameter("gain", 1 / SPESSASYNTH_GAIN_FACTOR);
          synth.setSystemParameter("autoAllocateVoices", true);
          synth.setSystemParameter("voiceCap", SYNTHESIS_BUDGET.voicesPerGroup);
          group = {
            key,
            synth,
            bank,
            channels: new Set(),
            decoded: new Set(),
            decodedBytes: 0,
            left: new Float32Array(128),
            right: new Float32Array(128),
          };
          owned.push(group);
        }
        nextGroups.set(key, group);
        const channels = new Set(this.channelsByPart.get(entry.partId) ?? []);
        const drums = this.plan.drumPartIds.includes(entry.partId);
        for (const channel of channels) {
          while (group.synth.midiChannels.length <= channel)
            group.synth.createMIDIChannel();
          group.channels.add(channel);
        }
        nextRoutes.set(entry.partId, {
          group,
          font: { ...entry.font },
          channels,
          mix: { ...(configuration.mix[entry.index] ?? silentMix()) },
          drums,
        });
      }
      if (generation !== this.generation) throw new Error("音源准备已取消");
      this.groups = nextGroups;
      this.routes = nextRoutes;
      this.configuration = configuration;
      this.sampleRate = sampleRate;
      for (const [key, group] of previousGroups)
        if (!nextGroups.has(key)) group.synth.destroySynthProcessor();
      this.configureChannels();
      this.evictBytes(activeUrls, configuration);
      // Decode only voices used in the first short window, without starting sound.
      this.prewarm(0, 2000);
    } catch (error) {
      for (const group of owned)
        if (!previousGroups.has(group.key)) {
          group.synth.destroySynthProcessor();
          this.groups.delete(group.key);
        }
      this.configuration = undefined;
      throw error;
    }
  }
  private evictBytes(active: Set<string>, configuration: AudioConfiguration) {
    let total = [...this.cache.values()].reduce(
      (sum, bytes) => sum + bytes.byteLength,
      0,
    );
    for (const [url, bytes] of this.cache)
      if (
        !active.has(url) &&
        (configuration.soundfontCache === "active" ||
          total > configuration.soundfontCacheBytes)
      ) {
        this.cache.delete(url);
        total -= bytes.byteLength;
      }
  }
  private configureChannels() {
    const solo = [...this.routes.values()].some((route) => route.mix.solo);
    for (const route of this.routes.values())
      for (const index of route.channels) {
        const channel = route.group.synth.midiChannels[index];
        channel.setSystemParameter("presetLock", false);
        channel.setDrums(route.drums);
        // The mixer stores MIDI units. Preserve the SoundFont's CC7 loudness
        // curve; applying volume as linear gain makes 75 -> 125 half as audible.
        channel.setSystemParameter("gain", route.font.gain);
        channel.lockController(7, false);
        channel.lockController(39, false);
        route.group.synth.controllerChange(
          index,
          7,
          Math.max(0, Math.min(127, Math.round(route.mix.volume))),
        );
        route.group.synth.controllerChange(index, 39, 0);
        channel.lockController(7, true);
        channel.lockController(39, true);
        channel.setSystemParameter(
          "isMuted",
          route.mix.muted ||
            route.mix.volume === 0 ||
            (solo && !route.mix.solo),
        );
        if ("program" in route.font) {
          route.group.synth.controllerChange(index, 0, route.font.bank);
          route.group.synth.controllerChange(index, 32, 0);
          route.group.synth.programChange(index, route.font.program);
          channel.setSystemParameter("presetLock", true);
        }
      }
  }
  private prewarm(start: number, length: number) {
    for (const item of this.scheduled) {
      if (item.time > start + length) break;
      if (item.event.type !== "note") {
        this.event(item);
        continue;
      }
      if (item.time < start || item.off) continue;
      const route = this.routes.get(item.event.partId);
      if (!route) continue;
      const preset = route.group.synth.midiChannels[item.event.channel].preset;
      for (const voice of preset?.getVoiceParameters(
        item.event.key,
        item.event.velocity,
      ) ?? [])
        this.decode(route.group, voice.sample);
    }
  }
  private decode(group: Group, sample: BasicSample) {
    if (group.decoded.has(sample)) return;
    const data = sample.getAudioData();
    group.decoded.add(sample);
    group.decodedBytes += data.byteLength;
    if (
      [...this.groups.values()].reduce(
        (sum, item) => sum + item.decodedBytes,
        0,
      ) > SYNTHESIS_BUDGET.decodedBytes
    )
      throw new Error("活动音源采样超过 256 MiB 解码预算");
  }
  private event(item: Scheduled) {
    const event = item.event,
      route = this.routes.get(event.partId);
    if (!route) return;
    const synth = route.group.synth;
    if (event.type === "note") {
      if (item.off) synth.noteOff(event.channel, event.key);
      else {
        for (const voice of synth.midiChannels[
          event.channel
        ].preset?.getVoiceParameters(event.key, event.velocity) ?? [])
          this.decode(route.group, voice.sample);
        synth.noteOn(event.channel, event.key, event.velocity);
      }
    } else if (event.type === "program") {
      if (!("program" in route.font))
        synth.programChange(event.channel, event.program);
    } else if (event.type === "control") {
      if (
        event.controller !== 7 &&
        event.controller !== 39 &&
        (!("program" in route.font) || ![0, 32].includes(event.controller))
      )
        synth.controllerChange(
          event.channel,
          event.controller as Parameters<
            SpessaSynthProcessor["controllerChange"]
          >[1],
          event.value,
        );
    } else synth.pitchWheel(event.channel, event.value, event.key);
  }
  private resetAt(position: number) {
    for (const group of this.groups.values()) {
      group.synth.stopAllChannels(true);
      group.synth.reset();
    }
    this.configureChannels();
    // Restore controls first; active held notes are then rendered from their actual
    // onset, so seeking into a sustain does not retrigger its attack at the cursor.
    const active = this.scheduled.filter(
      (item) =>
        !item.off &&
        item.event.type === "note" &&
        item.time < position &&
        tickToMilliseconds(this.plan!.tempos, item.event.endTick) > position,
    );
    const from = Math.min(position, ...active.map((item) => item.time));
    this.eventIndex = 0;
    while (
      this.eventIndex < this.scheduled.length &&
      this.scheduled[this.eventIndex].time < from
    ) {
      const item = this.scheduled[this.eventIndex++];
      if (item.event.type !== "note") this.event(item);
    }
    this.songPosition = from;
    this.clickIndex = 0;
    while (
      this.clickIndex + 1 < this.clickTimes.length &&
      this.clickTimes[this.clickIndex + 1].time <= from
    )
      this.clickIndex++;
    const l = new Float32Array(128),
      r = new Float32Array(128);
    while (this.songPosition + 0.001 < position) {
      const frames = Math.min(
        128,
        Math.max(
          1,
          Math.ceil(((position - this.songPosition) * this.sampleRate) / 1000),
        ),
      );
      this.renderMusic(l, r, 0, frames, 1, position);
    }
    this.songPosition = position;
  }
  async start(playback: PlaybackRequest) {
    if (!this.plan || !this.configuration || this.groups.size === 0)
      throw new Error("音源尚未准备完成");
    if (!(playback.speed >= 25 && playback.speed <= 200))
      throw new Error("播放速度须为 25–200%");
    this.playback = undefined;
    const start = playback.loop
      ? Math.max(
          playback.loop[0],
          Math.min(playback.position, playback.loop[1]),
        )
      : Math.min(this.plan.duration, Math.max(0, playback.position));
    this.resetAt(start);
    this.countDuration = this.countRemaining = 0;
    if (playback.countIn) {
      if (this.configuration.countSamples.length !== 8)
        throw new Error("数字预备拍需要八份已授权的 WAV 采样");
      const generation = this.generation;
      this.counts = await Promise.all(
        this.configuration.countSamples.map(async (url) =>
          decodeCountSample(await this.bytes(url)),
        ),
      );
      if (generation !== this.generation) throw new Error("预备拍准备已取消");
      const bar =
        this.plan.bars.find((bar) => start >= bar.start && start < bar.end) ??
        this.plan.bars[0];
      const beats = Math.max(1, bar?.numerator ?? 4);
      const tempo =
        [...this.plan.tempos]
          .reverse()
          .find((tempo) => tempo.milliseconds <= start)?.bpm ?? 120;
      this.countStep =
        ((((60000 / tempo) * 4) / (bar?.denominator ?? 4)) * 100) /
        playback.speed;
      this.countDuration = this.countRemaining = beats * this.countStep;
    }
    this.playback = playback;
  }
  private renderMusic(
    left: Float32Array,
    right: Float32Array,
    offset: number,
    frames: number,
    rate: number,
    end: number,
  ) {
    let written = 0;
    while (written < frames) {
      while (
        this.eventIndex < this.scheduled.length &&
        this.scheduled[this.eventIndex].time <= this.songPosition + 0.00001
      )
        this.event(this.scheduled[this.eventIndex++]);
      const until = Math.min(
        end,
        this.scheduled[this.eventIndex]?.time ?? Infinity,
      );
      const step = Math.min(
        128,
        frames - written,
        Math.max(
          1,
          Math.ceil(
            ((until - this.songPosition) * this.sampleRate) / (1000 * rate),
          ),
        ),
      );
      const mixedL = this.mixedLeft,
        mixedR = this.mixedRight;
      mixedL.fill(0, 0, step);
      mixedR.fill(0, 0, step);
      for (const group of this.groups.values()) {
        const l = group.left,
          r = group.right;
        l.fill(0, 0, step);
        r.fill(0, 0, step);
        group.synth.process(l, r, 0, step);
        for (let i = 0; i < step; i++) {
          mixedL[i] += l[i];
          mixedR[i] += r[i];
        }
      }
      for (let i = 0; i < step; i++) {
        const click = this.playback?.metronome
          ? this.clickAt(
              this.songPosition + (i * 1000 * rate) / this.sampleRate,
              rate,
            )
          : 0;
        left[offset + written + i] = mixedL[i] + click;
        right[offset + written + i] = mixedR[i] + click;
      }
      written += step;
      this.songPosition += (step * 1000 * rate) / this.sampleRate;
    }
  }
  private clickAt(time: number, rate: number) {
    while (
      this.clickIndex + 1 < this.clickTimes.length &&
      this.clickTimes[this.clickIndex + 1].time <= time
    )
      this.clickIndex++;
    const click = this.clickTimes[this.clickIndex];
    if (!click || click.time > time) return 0;
    const phase = (time - click.time) / rate / 1000;
    if (phase > 0.025) return 0;
    const accent = click.accent;
    return (
      Math.sin(phase * 2 * Math.PI * (accent ? 1760 : 1320)) *
      Math.exp(-phase * 180) *
      (accent ? 0.16 : 0.1)
    );
  }
  render(frames: number): PcmChunk {
    if (!this.playback || !this.plan) throw new Error("尚未开始播放");
    if (!Number.isInteger(frames) || frames < 1 || frames > 16384)
      throw new Error("PCM 请求超出有界缓冲区");
    const left = new Float32Array(frames),
      right = new Float32Array(frames);
    const rate = this.playback.speed / 100;
    let offset = 0,
      finished = false;
    while (offset < frames) {
      if (this.countRemaining > 0) {
        const step = Math.min(
          frames - offset,
          Math.ceil((this.countRemaining * this.sampleRate) / 1000),
        );
        for (let i = 0; i < step; i++) {
          const elapsed =
            this.countDuration -
            this.countRemaining +
            (i * 1000) / this.sampleRate;
          const index = Math.floor(elapsed / this.countStep) % 8,
            sample = this.counts[index];
          const position = Math.floor(
            ((elapsed % this.countStep) * sample.sampleRate) / 1000,
          );
          left[offset + i] = right[offset + i] =
            (sample.data[position] ?? 0) * 0.7;
        }
        this.countRemaining = Math.max(
          0,
          this.countRemaining - (step * 1000) / this.sampleRate,
        );
        offset += step;
        continue;
      }
      const end = this.playback.loop?.[1] ?? this.plan.duration;
      if (this.songPosition >= end - 0.00001) {
        if (this.playback.loop) {
          this.resetAt(this.playback.loop[0]);
          continue;
        }
        finished = true;
        break;
      }
      const step = Math.min(
        frames - offset,
        Math.max(
          1,
          Math.ceil(
            ((end - this.songPosition) * this.sampleRate) / (1000 * rate),
          ),
        ),
      );
      this.renderMusic(left, right, offset, step, rate, end);
      offset += step;
    }
    return {
      left,
      right,
      finished,
      songPosition: this.songPosition,
      countInMilliseconds: this.countDuration,
    };
  }
  /** Drain note releases and effects after the written timeline without restarting notes. */
  renderTail(frames: number): { left: Float32Array; right: Float32Array } {
    if (!this.playback || !this.plan) throw new Error("尚未开始播放");
    if (!Number.isInteger(frames) || frames < 1 || frames > 16384) throw new Error("PCM 请求超出有界缓冲区");
    const left = new Float32Array(frames), right = new Float32Array(frames);
    this.renderMusic(left, right, 0, frames, 1, Infinity);
    return { left, right };
  }
  stop() {
    this.playback = undefined;
    for (const group of this.groups.values()) group.synth.stopAllChannels(true);
  }
  release() {
    this.cancelPreparation();
    this.stop();
    for (const group of this.groups.values())
      group.synth.destroySynthProcessor();
    this.groups.clear();
    this.routes.clear();
    this.cache.clear();
    this.counts = [];
  }
}
