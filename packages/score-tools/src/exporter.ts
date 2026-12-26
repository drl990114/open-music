import { exporter, type io, midi, Settings } from "@coderline/alphatab/core";
import { projectSong } from "@local-score/engine/independent/projection";
import { compilePerformance } from "@local-score/engine/independent/performance";
import { IndependentSynthesizer } from "@local-score/engine/independent/synthesis";
import { validateSong } from "@local-score/importers";
import type { SongDocument } from "@local-score/engine/model";

export const EXPORT_FORMATS = {
  json: { mimeType: "application/json", extension: "json" },
  gp: { mimeType: "application/octet-stream", extension: "gp" },
  midi: { mimeType: "audio/midi", extension: "mid" },
  mid: { mimeType: "audio/midi", extension: "mid" },
  wav: { mimeType: "audio/wav", extension: "wav" },
} as const;
export const AUDIO_EXPORT_DEFAULTS = { sampleRate: 44100, gain: 0.59, tailSeconds: 8, silenceThreshold: 0.00001, silenceSeconds: 0.5 } as const;
export interface ScoreExport { bytes: Uint8Array; mimeType: string; extension: string; warnings: string[] }

// alphaTab writes the performance events. Add the SMF track name at tick zero for DAWs.
class MidiTrackName extends midi.MidiEvent {
  private readonly bytes: Uint8Array;
  constructor(track: number, name: string) {
    super(track, 0, midi.MidiEventType.Meta);
    this.bytes = new TextEncoder().encode(name);
  }
  writeTo(output: io.IWriteable) {
    output.writeByte(0xff);
    output.writeByte(0x03);
    midi.MidiFile.writeVariableInt(output, this.bytes.length);
    output.write(this.bytes, 0, this.bytes.length);
  }
}

/** Always exports the current document; generated alphaTex is not used as stale source. */
export function exportScore(song: SongDocument, options: { format: "json" | "gp" | "midi" | "mid" }): ScoreExport {
  const source = validateSong(song);
  if (options.format === "json") return { bytes: new TextEncoder().encode(JSON.stringify(source, null, 2) + "\n"), ...EXPORT_FORMATS.json, warnings: [] };
  const projection = projectSong(source);
  const errors = projection.diagnostics.filter((item) => item.severity === "error");
  if (errors.length) throw new Error(errors.map((item) => item.message).join("\n"));
  const warnings = projection.diagnostics.map((item) => item.message);
  const settings = new Settings();
  if (options.format === "gp") {
    if (projection.hasIndependentDynamics)
      warnings.push("Guitar Pro 导出按拍记录力度。与拍上标记不同的单音力度可通过 MIDI 或 JSON 保留。");
    return { bytes: new exporter.Gp7Exporter().export(projection.score, settings), ...EXPORT_FORMATS.gp, warnings };
  }
  const channels = Array.from({ length: 16 }, (_, index) => index).filter((channel) => channel !== 9);
  let drums = false;
  for (const track of projection.score.tracks) {
    const percussion = track.staves.every((staff) => staff.isPercussion);
    if (percussion && drums) throw new Error("MIDI 导出只支持一个鼓轨，请先合并鼓声部");
    const channel = percussion ? 9 : channels.shift();
    if (channel === undefined) throw new Error("标准 MIDI 最多支持 15 个旋律音轨和 1 个鼓轨");
    drums ||= percussion;
    track.playbackInfo.primaryChannel = channel;
    track.playbackInfo.secondaryChannel = channel;
  }
  const file = new midi.MidiFile();
  file.format = midi.MidiFileFormat.MultiTrack;
  for (const track of projection.score.tracks) {
    if (track.name) file.addEvent(new MidiTrackName(track.index, track.name));
  }
  new midi.MidiFileGenerator(projection.score, settings, new midi.AlphaSynthMidiFileHandler(file, true)).generate();
  warnings.push("标准 MIDI 每轨共用通道；同轨同时发生的独立推弦与滑音可能与实时试听不同。");
  return { bytes: file.toBinary(), ...EXPORT_FORMATS.midi, warnings };
}
export interface TrackAudioSource { bytes: Uint8Array; name?: string; gain?: number; bank?: number; program?: number }
export interface WavExportOptions {
  soundfont: Uint8Array;
  sampleRate?: number;
  gain?: number;
  signal?: AbortSignal;
  mix?: readonly { partId: number; volume: number; muted: boolean; solo: boolean }[];
  trackSoundfonts?: Record<number, TrackAudioSource>;
  /** Maximum release tail. Silence for half a second ends it earlier. */
  tailSeconds?: number;
}
/** Same performance and synth as playback, including its linked stereo limiter; no normalization. */
export async function renderScoreWav(song: SongDocument, options: WavExportOptions): Promise<ScoreExport> {
  validateSong(song);
  const sampleRate = options.sampleRate ?? AUDIO_EXPORT_DEFAULTS.sampleRate;
  const tailSeconds = options.tailSeconds ?? AUDIO_EXPORT_DEFAULTS.tailSeconds;
  const gain = options.gain ?? AUDIO_EXPORT_DEFAULTS.gain;
  if (![22050, 44100, 48000].includes(sampleRate) || !Number.isFinite(tailSeconds) || tailSeconds < 0 || tailSeconds > 8 || !Number.isFinite(gain) || gain < 0 || gain > 16) throw new Error("音频导出参数无效");
  options.signal?.throwIfAborted();
  const plan = compilePerformance(song);
  if (!Number.isFinite(plan.duration) || plan.duration <= 0 || plan.duration > 1_200_000) throw new Error("WAV 导出支持 20 分钟以内的作品");
  const musicFrames = Math.ceil(plan.duration * sampleRate / 1000 - 1e-7);
  const maxFrames = musicFrames + Math.ceil(tailSeconds * sampleRate);
  if (maxFrames * 4 > 256 * 1024 * 1024) throw new Error("WAV 导出超过 256 MiB 上限");
  const banks = new Map<string, Uint8Array>([["memory:default", options.soundfont]]);
  const trackSoundfonts: Record<number, { name: string; sf2Url: string; gain: number; bank: number; program: number }> = {};
  for (const [partId, bank] of Object.entries(options.trackSoundfonts ?? {})) {
    if (!song.parts.some((part) => part.partId === Number(partId))) throw new Error("音源指定了不存在的音轨");
    if (![bank.bank ?? 0, bank.program ?? 0].every((value) => Number.isInteger(value) && value >= 0 && value <= 127) || !Number.isFinite(bank.gain ?? gain) || (bank.gain ?? gain) < 0) throw new Error("音轨音源参数无效");
    const url = `memory:part-${partId}`;
    banks.set(url, bank.bytes);
    trackSoundfonts[Number(partId)] = { name: bank.name ?? `Track ${partId}`, sf2Url: url, gain: bank.gain ?? gain, bank: bank.bank ?? 0, program: bank.program ?? 0 };
  }
  const bytesByUrl = new Map<string, ArrayBuffer>();
  const synth = new IndependentSynthesizer({ fetchBytes: async (url) => {
    options.signal?.throwIfAborted();
    const existing = bytesByUrl.get(url);
    if (existing) return existing;
    const bytes = banks.get(url);
    if (!bytes?.byteLength) throw new Error("缺少离线音源数据");
    const buffer = new Uint8Array(bytes).buffer;
    bytesByUrl.set(url, buffer);
    return buffer;
  } });
  // SpessaSynth's audioToWav accepts complete Float32 channel arrays. Keeping
  // those plus its new PCM16 WAV would retain three full-song buffers and makes
  // encoding a single uncancellable loop. We reuse its synth and 16-bit RIFF
  // representation, but write bounded chunks straight into one PCM16 buffer.
  // The output view below does not copy it; no normalization pass is performed.
  const output = new Uint8Array(44 + maxFrames * 4);
  const view = new DataView(output.buffer);
  let frames = 0, limiterGain = 1, silenceFrames = 0, lastYield = Date.now();
  const append = (chunk: { left: Float32Array; right: Float32Array }, tail: boolean) => {
    for (let i = 0; i < chunk.left.length; i++) {
      const left = chunk.left[i], right = chunk.right[i];
      if (!Number.isFinite(left) || !Number.isFinite(right)) throw new Error("音频合成产生无效采样");
      const peak = Math.max(Math.abs(left), Math.abs(right));
      const target = peak > 0.95 ? 0.95 / peak : 1;
      limiterGain = target < limiterGain ? target : Math.min(target, limiterGain + (1 - limiterGain) / (sampleRate * 0.1));
      view.setInt16(44 + frames * 4, Math.round(left * limiterGain * 32767), true);
      view.setInt16(46 + frames * 4, Math.round(right * limiterGain * 32767), true);
      frames++;
      if (tail) silenceFrames = peak < AUDIO_EXPORT_DEFAULTS.silenceThreshold ? silenceFrames + 1 : 0;
    }
  };
  try {
    synth.setPlan(plan);
    const mix = song.parts.map((part) => {
      const configured = options.mix?.find((item) => item.partId === part.partId);
      const value = configured ?? { volume: part.volume ?? 100, muted: false, solo: false };
      if (!Number.isFinite(value.volume) || value.volume < 0 || value.volume > 127) throw new Error("混音音量须为 0–127");
      return { volume: value.volume, muted: value.muted, solo: value.solo };
    });
    await synth.prepare({ soundfont: { name: "Offline GM", sf2Url: "memory:default", gain }, trackSoundfonts, mix, countSamples: [], soundfontCache: "active", soundfontCacheBytes: 256 * 1024 * 1024 }, sampleRate);
    await synth.start({ position: 0, speed: 100, loop: null, metronome: false, countIn: false, sampleRate });
    while (frames < musicFrames) {
      options.signal?.throwIfAborted();
      const chunk = synth.render(Math.min(4096, musicFrames - frames));
      append(chunk, false);
      if (chunk.finished) break;
      if (Date.now() - lastYield >= 50) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        lastYield = Date.now();
      }
    }
    const silenceLimit = Math.ceil(sampleRate * AUDIO_EXPORT_DEFAULTS.silenceSeconds);
    while (frames < maxFrames && silenceFrames < silenceLimit) {
      options.signal?.throwIfAborted();
      append(synth.renderTail(Math.min(4096, maxFrames - frames, silenceLimit - silenceFrames)), true);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    options.signal?.throwIfAborted();
  } finally { synth.release(); }
  const ascii = (offset: number, text: string) => { for (let i = 0; i < text.length; i++) output[offset + i] = text.charCodeAt(i); };
  ascii(0, "RIFF"); view.setUint32(4, 36 + frames * 4, true); ascii(8, "WAVE"); ascii(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true); ascii(36, "data"); view.setUint32(40, frames * 4, true);
  return { bytes: output.subarray(0, 44 + frames * 4), ...EXPORT_FORMATS.wav, warnings: silenceFrames < sampleRate * AUDIO_EXPORT_DEFAULTS.silenceSeconds && tailSeconds > 0 ? ["尾音达到导出上限，较长混响可能被截断。"] : [] };
}
