import type { RawPart, SongDocument } from "../model/score.ts";
import type { ChangeSet } from "../core/types.ts";
import { freeze } from "immer";
import type { ScoreSelection } from "../document.ts";
import {
  validateSoundfont,
  validateTrackSoundfont,
  type PlayerAssets,
} from "../runtime/assets.ts";
import type { Soundfont, TrackSoundfonts } from "../runtime/protocol.ts";
import { validatePlaybackLoop } from "./audio-protocol.ts";
import type {
  AudioEnvelope,
  AudioReply,
  AudioRequest,
  AudioResponse,
  AudioConfiguration,
  IndependentMix,
  PcmChunk,
  CompileReply,
} from "./audio-protocol.ts";
import {
  performanceMeasureLoop,
  performancePositionAt,
  performanceTimeAt,
  type PerformanceTimeline,
} from "./performance.ts";

interface Endpoint {
  postMessage(message: AudioEnvelope): void;
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<AudioReply>) => void,
  ): void;
  addEventListener(type: "error", listener: (event: ErrorEvent) => void): void;
  terminate(): void;
}
export interface IndependentAudioAssets extends PlayerAssets {
  createIndependentAudioWorker?: () => Endpoint;
}
export interface IndependentAudioOptions {
  speed?: number;
  metronome?: boolean;
  countIn?: boolean;
  loop?: [number, number] | null;
  mix?: IndependentMix[];
  soundfont?: Soundfont;
  trackSoundfonts?: TrackSoundfonts;
}

function validateSpeed(speed: number | undefined) {
  if (speed !== undefined && (!Number.isFinite(speed) || speed < 25 || speed > 200))
    throw new Error("播放速度须为 25–200%");
}

class AudioClient {
  private sequence = 0;
  private failure?: Error;
  private pending = new Map<
    number,
    { resolve: (result: AudioResponse) => void; reject: (error: Error) => void }
  >();
  constructor(private endpoint: Endpoint) {
    endpoint.addEventListener("message", (event) => {
      const reply = event.data,
        pending = this.pending.get(reply.id);
      if (!pending) return;
      this.pending.delete(reply.id);
      if (reply.error) pending.reject(new Error(reply.error));
      else pending.resolve(reply.result ?? null);
    });
    endpoint.addEventListener("error", (event) =>
      this.fail(new Error(event.message || "音频 Worker 失败")),
    );
  }
  call(request: AudioRequest) {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<AudioResponse>((resolve, reject) => {
      const id = ++this.sequence;
      this.pending.set(id, { resolve, reject });
      try {
        this.endpoint.postMessage({ id, request });
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }
  private fail(error: Error) {
    this.failure = error;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
  destroy() {
    this.fail(new Error("音频资源已释放"));
    this.endpoint.terminate();
  }
}
const explicitVolume = (song: SongDocument, part: RawPart) => {
  const volume =
    part.midiVolume ?? (song.source === "file" ? part.volume : undefined);
  return typeof volume === "number" && Number.isFinite(volume)
    ? Math.min(127, Math.max(0, Math.round(volume)))
    : undefined;
};
const focusedVolume = (part: RawPart, selected: number, focused = true) =>
  !focused ? 100 : part.partId === selected
    ? part.instrumentId >= 32 && part.instrumentId <= 39
      ? 125
      : 100
    : part.instrumentId === 1024
      ? 85
      : 75;
const initialMix = (song: SongDocument, selected: number): IndependentMix[] =>
  song.parts.map((part) => ({
    volume: explicitVolume(song, part) ?? focusedVolume(part, selected),
    muted: false,
    solo: false,
  }));
const sameInstrument = (previous: RawPart, next: RawPart) =>
  previous.instrumentId === next.instrumentId &&
  previous.strings === next.strings &&
  (previous.tuning?.length ?? 0) === (next.tuning?.length ?? 0) &&
  (previous.tuning ?? []).every((pitch, index) => pitch === next.tuning?.[index]);

/** Host-facing audio state; all score compilation, bank parsing and synthesis run in a Worker. */
export class IndependentAudioPlayer extends EventTarget {
  song?: SongDocument;
  mix: IndependentMix[] = [];
  position = { cursor: 0, loopStart: 0, loopEnd: 0 };
  private defaultSpeed = 100;
  get speed() { return this.contextLoop?.speed ?? this.defaultSpeed; }
  get scoreSpeed() { return this.defaultSpeed; }
  get speedIsLoopOnly() { return this.contextLoop?.speed !== undefined; }
  metronome = false;
  countIn = false;
  playing = false;
  status = "等待载入";
  duration = 0;
  outputLevel = 0;
  private selected: number = -1;
  private focused = true;
  private autoVolumes: boolean[] = [];
  private font: Soundfont;
  private fonts: TrackSoundfonts = {};
  private client?: AudioClient;
  private context?: AudioContext;
  private node?: AudioWorkletNode;
  private contextReady?: Promise<void>;
  private plan?: PerformanceTimeline;
  private revision = 0;
  private documentRevision = 0;
  private workerRevision = -1;
  private session = 0;
  private sourceSession?: number;
  private patches: ChangeSet[] = [];
  private compiledRevision = -1;
  private compileRunning?: Promise<void>;
  private epoch = 0;
  private preparedKey = "";
  private preparation?: Promise<void>;
  private preparationEpoch = -1;
  private preparationTimer?: ReturnType<typeof setTimeout>;
  private released = false;
  private disposed = false;
  private origin = 0;
  private countMilliseconds = 0;
  private renderedFrames = 0;
  private credits = 0;
  private pumpingEpoch?: number;
  private finished = false;
  // A saved passage may override the speed without replacing the score's setting.
  private contextLoop?: { speed?: number };
  // Commit a requested loop only once output has actually started.
  private rollbackPendingLoop?: () => void;
  // Remains true while a live configuration change is preparing its next output.
  private playbackRequested = false;
  private startup?: Promise<void>;
  get starting() { return this.playbackRequested && !this.playing; }
  constructor(private assets: IndependentAudioAssets) {
    super();
    this.font = { ...assets.soundfont };
  }
  get soundfont() {
    return { ...this.font };
  }
  get trackSoundfonts(): TrackSoundfonts {
    return Object.fromEntries(
      Object.entries(this.fonts).map(([id, font]) => [id, { ...font }]),
    );
  }
  get cursor() {
    return this.position.cursor;
  }
  private change(status?: string) {
    if (status) this.status = status;
    this.dispatchEvent(new Event("change"));
  }
  private getClient() {
    if (!this.client)
      this.client = new AudioClient(
        this.assets.createIndependentAudioWorker?.() ??
          this.assets.createPerformanceWorker?.() ??
          new Worker(new URL("./audio-worker.ts", import.meta.url), {
            type: "module",
          }),
      );
    return this.client;
  }
  private configuration(): AudioConfiguration {
    return {
      soundfont: this.font,
      trackSoundfonts: this.fonts,
      mix: this.mix,
      countSamples: this.assets.samples.counts,
      soundfontCache: this.assets.soundfontCache ?? "active",
      soundfontCacheBytes: this.assets.soundfontCacheBytes ?? 128 * 1024 * 1024,
    };
  }
  private assertAlive() {
    if (this.disposed) throw new Error("播放器已销毁");
  }
  async setSong(song: SongDocument) {
    this.assertAlive();
    this.pause();
    this.song = freeze(song, true);
    this.session++;
    this.sourceSession = undefined;
    this.documentRevision = 0;
    this.workerRevision = -1;
    this.patches = [];
    this.selected = song.defaultTrack;
    this.focused = true;
    this.mix = initialMix(song, this.selected);
    this.autoVolumes = song.parts.map(
      (part) => explicitVolume(song, part) === undefined,
    );
    this.fonts = {};
    this.duration = 0;
    this.position = { cursor: 0, loopStart: 0, loopEnd: 0 };
    this.contextLoop = undefined;
    this.revision++;
    this.preparedKey = "";
    this.released = false;
    await this.ensureCompiled();
    if (this.disposed || this.released || this.song !== song) return;
    this.schedulePreparation();
    this.change("曲谱已载入");
  }
  async updateSong(
    song: SongDocument,
    change: { playback?: boolean; changes?: ChangeSet; session?: number } = {},
  ) {
    this.assertAlive();
    this.reconcileTracks(song);
    this.song = freeze(song, true);
    if (
      change.session !== undefined &&
      this.sourceSession !== undefined &&
      change.session !== this.sourceSession
    ) {
      this.session++;
      this.workerRevision = -1;
      this.patches = [];
    }
    this.sourceSession = change.session ?? this.sourceSession;
    if (
      change.changes &&
      change.changes.baseRevision === this.documentRevision
    ) {
      this.patches.push(change.changes);
      this.documentRevision = change.changes.revision;
      if (this.patches.length > 128) {
        this.patches = [];
        this.workerRevision = -1;
      }
    } else {
      this.documentRevision =
        change.changes?.revision ?? this.documentRevision + 1;
      this.workerRevision = -1;
      this.patches = [];
    }
    if (change.playback === false) return;
    this.restorePendingLoop();
    if (this.contextLoop) {
      this.position.loopStart = this.position.loopEnd = 0;
      this.contextLoop = undefined;
    }
    this.pause();
    this.revision++;
    this.preparedKey = "";
    this.schedulePreparation();
    this.change("曲谱已更新");
  }
  private reconcileTracks(song: SongDocument) {
    const previous = this.song;
    const tracks = new Map(
      previous?.parts.map((part, index) => [part.partId, { part, index }]),
    );
    if (!song.parts.some((part) => part.partId === this.selected))
      this.selected = song.parts.some((part) => part.partId === song.defaultTrack)
        ? song.defaultTrack
        : (song.parts[0]?.partId ?? -1);
    const automatic: boolean[] = [];
    const fonts: TrackSoundfonts = {};
    const mix = song.parts.map((part) => {
      const prior = tracks.get(part.partId);
      const explicit = explicitVolume(song, part);
      const volume = explicit ?? focusedVolume(part, this.selected, this.focused);
      if (prior && sameInstrument(prior.part, part) && this.mix[prior.index]) {
        const track = this.mix[prior.index];
        // Authored gains follow the score until the user changes that gain.
        // Match by ID so reordering never moves a solo, mute or bank to another track.
        const followsScore =
          this.autoVolumes[prior.index] ||
          track.volume === explicitVolume(previous!, prior.part);
        automatic.push(followsScore && explicit === undefined);
        if (this.fonts[part.partId]) fonts[part.partId] = this.fonts[part.partId];
        return { ...track, volume: followsScore ? volume : track.volume };
      }
      automatic.push(explicit === undefined);
      return { volume, muted: false, solo: false };
    });
    this.mix = mix;
    this.autoVolumes = automatic;
    this.fonts = fonts;
  }
  /** One active job; edits arriving during it replace the single pending revision. */
  private async ensureCompiled(): Promise<void> {
    if (this.compileRunning) {
      const client = this.client;
      await this.compileRunning;
      // releaseAudio invalidates the compiled revision. A waiter from the
      // old session must not interpret that as a new document to compile.
      if (this.disposed || client !== this.client) return;
      if (this.compiledRevision !== this.revision) return this.ensureCompiled();
      return;
    }
    const work = async () => {
      while (this.song && this.compiledRevision !== this.revision) {
        const revision = this.revision,
          client = this.getClient(),
          song = this.song;
        const session = this.session,
          documentRevision = this.documentRevision;
        const changes = this.patches.filter(
          (change) =>
            change.revision > this.workerRevision &&
            change.revision <= documentRevision,
        );
        let base = this.workerRevision;
        const contiguous =
          base >= 0 &&
          changes.every((change) => {
            const valid = change.baseRevision === base;
            base = change.revision;
            return valid;
          }) &&
          base === documentRevision;
        let reply = (await client.call(
          contiguous
            ? {
                type: "compile",
                session,
                revision: documentRevision,
                baseRevision: this.workerRevision,
                patches: changes.flatMap((change) => [
                  ...change.documentPatches,
                ]),
              }
            : { type: "compile", session, revision: documentRevision, song },
        )) as CompileReply;
        if (this.disposed || client !== this.client) return;
        if (reply.type === "snapshotRequired")
          reply = (await client.call({
            type: "compile",
            session,
            revision: documentRevision,
            song,
          })) as CompileReply;
        if (reply.type !== "compiled") throw new Error("音频曲谱快照同步失败");
        if (session === this.session && client === this.client) {
          this.workerRevision = documentRevision;
          this.patches = this.patches.filter(
            (change) => change.revision > documentRevision,
          );
        }
        const result = reply.plan;
        if (this.disposed || client !== this.client) return;
        if (revision !== this.revision) continue;
        this.plan = result;
        this.compiledRevision = revision;
        this.duration = result.duration;
        this.position.cursor = Math.min(this.position.cursor, this.duration);
        if (this.position.loopEnd > this.duration) {
          this.position.loopStart = this.position.loopEnd = 0;
          this.contextLoop = undefined;
        }
      }
    };
    const pending = work();
    this.compileRunning = pending;
    try {
      await pending;
    } finally {
      if (this.compileRunning === pending) this.compileRunning = undefined;
    }
  }
  private schedulePreparation() {
    clearTimeout(this.preparationTimer);
    if (this.released || this.disposed) return;
    this.preparationTimer = setTimeout(() => {
      const epoch = this.epoch;
      void this.prepareAudio().catch((error) => {
        // A foreground play request may have joined this exact preparation.
        // Let it reject and roll back the loop instead of pausing it here.
        if (epoch === this.epoch && !this.playbackRequested && !this.released && !this.disposed) this.failure(error);
      });
    }, 200);
  }
  /** Compile the document timeline without opening audio output or loading banks. */
  async synchronizeTimeline(): Promise<void> {
    this.assertAlive();
    await this.ensureCompiled();
    this.change();
  }
  async prepareAudio(): Promise<void> {
    this.assertAlive();
    this.released = false;
    clearTimeout(this.preparationTimer);
    if (!this.song) return;
    const requestEpoch = this.epoch;
    if (this.preparation) {
      const preparationEpoch = this.preparationEpoch;
      try {
        await this.preparation;
      } catch (error) {
        // A new selection may be waiting for the previous preparation that its
        // stop message cancelled. Only a failure owned by this request is fatal.
        if (
          preparationEpoch === requestEpoch &&
          requestEpoch === this.epoch &&
          !this.released &&
          !this.disposed
        )
          throw error;
      }
      if (requestEpoch !== this.epoch || this.released || this.disposed) return;
      return this.prepareAudio();
    }
    const work = async () => {
      await this.ensureCompiled();
      if (requestEpoch !== this.epoch || this.released || this.disposed) return;
      const sampleRate = this.context?.sampleRate ?? 48000;
      const configuration = this.configuration(),
        key = JSON.stringify([
          this.compiledRevision,
          sampleRate,
          configuration,
        ]);
      if (this.preparedKey === key) return;
      // A cancelled replacement may reach the worker before its reply. From
      // here on, only a confirmed preparation can describe the active pool.
      this.preparedKey = "";
      const epoch = this.epoch,
        client = this.getClient();
      await client.call({ type: "prepare", configuration, sampleRate });
      if (epoch === this.epoch && client === this.client)
        this.preparedKey = key;
    };
    const pending = work();
    this.preparation = pending;
    this.preparationEpoch = requestEpoch;
    try {
      await pending;
    } catch (error) {
      if (requestEpoch === this.epoch && !this.released && !this.disposed)
        throw error;
    } finally {
      if (this.preparation === pending) this.preparation = undefined;
    }
  }
  async selectTrack(partId: number, focused = true) {
    this.assertAlive();
    if (!this.song?.parts.some((part) => part.partId === partId))
      throw new Error("音轨不存在");
    if (this.selected === partId && this.focused === focused) return;
    const restart = this.playbackRequested;
    this.stopOutput();
    this.selected = partId;
    this.focused = focused;
    this.mix = this.mix.map((track, index) => ({
      ...track,
      volume: this.autoVolumes[index]
        ? focusedVolume(this.song!.parts[index], partId, focused)
        : track.volume,
    }));
    this.change();
    if (restart) await this.start(false);
    else this.schedulePreparation();
  }
  positionAt(milliseconds: number, partId = this.selected) {
    return this.plan
      ? performancePositionAt(this.plan, milliseconds, partId)
      : undefined;
  }
  timeAt(selection: ScoreSelection) {
    return this.plan ? performanceTimeAt(this.plan, selection) : 0;
  }
  measureLoop(startMeasure: number, endMeasure: number) {
    return this.plan && performanceMeasureLoop(this.plan, startMeasure, endMeasure);
  }
  async playMeasureLoop(startMeasure: number, endMeasure: number, speed?: number) {
    await this.restoreMeasureLoop(startMeasure, endMeasure, 0, true, { countIn: this.countIn, speed });
  }
  async restoreMeasureLoop(startMeasure: number, endMeasure: number, progress: number, resume: boolean,
    { countIn = false, speed }: { countIn?: boolean; speed?: number } = {}) {
    this.assertAlive();
    validateSpeed(speed);
    const loop = this.measureLoop(startMeasure, endMeasure);
    if (!loop) throw new Error("选中的小节在演奏顺序中无法连续播放");
    // An idle prewarm owns no output and can supply this passage as-is.
    if (this.playbackRequested) this.pause();
    const previousPosition = { ...this.position };
    const previousContextLoop = this.contextLoop;
    if (resume) this.rollbackPendingLoop = () => {
      this.position = previousPosition;
      this.contextLoop = previousContextLoop;
    };
    this.contextLoop = { speed };
    this.position.loopStart = loop[0];
    this.position.loopEnd = loop[1];
    const fraction = Number.isFinite(progress) ? Math.max(0, Math.min(progress, 1)) : 0;
    this.position.cursor = loop[0] + fraction * (loop[1] - loop[0]);
    this.constrainCursor();
    this.change();
    if (resume) await this.start(countIn);
  }
  async configure(options: IndependentAudioOptions) {
    this.assertAlive();
    validateSpeed(options.speed);
    validatePlaybackLoop(options.loop, this.duration);
    if (
      options.mix &&
      (options.mix.length !== (this.song?.parts.length ?? 0) ||
        options.mix.some(
          (mix) =>
            !Number.isFinite(mix.volume) || mix.volume < 0 || mix.volume > 127,
        ))
    )
      throw new Error("音轨混音无效");
    if (options.soundfont) validateSoundfont(options.soundfont);
    for (const [id, font] of Object.entries(options.trackSoundfonts ?? {})) {
      validateTrackSoundfont(font);
      if (!this.song?.parts.some((part) => part.partId === Number(id)))
        throw new Error("音轨音源引用不存在的音轨");
    }
    // Tempo, loop and click are start parameters, independent of bank loading.
    // Count-in belongs to the next explicit play, never to a live restart.
    const banksChanged = !!(options.mix || options.soundfont || options.trackSoundfonts);
    const restart = this.playbackRequested && (
      banksChanged ||
      options.loop !== undefined ||
      (options.speed !== undefined && options.speed !== this.speed) ||
      (options.metronome !== undefined && options.metronome !== this.metronome)
    );
    if (options.loop !== undefined) this.restorePendingLoop();
    if (restart || banksChanged) this.stopOutput();
    if (options.metronome !== undefined) this.metronome = options.metronome;
    if (options.countIn !== undefined) this.countIn = options.countIn;
    if (options.loop !== undefined) {
      const [start, end] = options.loop ?? [0, 0];
      this.contextLoop = undefined;
      this.position.loopStart = start;
      this.position.loopEnd = end;
      this.constrainCursor();
    }
    if (options.speed !== undefined) {
      if (this.contextLoop?.speed !== undefined) this.contextLoop.speed = options.speed;
      else this.defaultSpeed = options.speed;
    }
    if (options.mix) {
      this.autoVolumes = this.autoVolumes.map(
        (automatic, index) =>
          automatic && options.mix![index].volume === this.mix[index].volume,
      );
      this.mix = options.mix.map((mix) => ({ ...mix }));
    }
    if (options.soundfont) this.font = { ...options.soundfont };
    if (options.trackSoundfonts)
      this.fonts = Object.fromEntries(
        Object.entries(options.trackSoundfonts).map(([id, font]) => [
          id,
          { ...font },
        ]),
      );
    this.change();
    // A live restart continues the score; only an explicit play requests a count-in.
    if (restart) await this.start(false);
    else if (banksChanged) this.schedulePreparation();
  }
  private constrainCursor() {
    const { cursor, loopStart, loopEnd } = this.position;
    if (loopEnd > loopStart && (cursor < loopStart || cursor >= loopEnd))
      this.position.cursor = loopStart;
  }
  async play() {
    await this.start(this.countIn);
  }
  private start(countIn: boolean): Promise<void> {
    if (this.playbackRequested) return this.startup ?? Promise.resolve();
    const pending = this.startOutput(countIn);
    this.startup = pending;
    if (this.starting) this.change("正在准备播放…");
    return pending;
  }
  private async startOutput(countIn: boolean) {
    this.assertAlive();
    if (!this.song) return;
    this.playbackRequested = true;
    this.released = false;
    clearTimeout(this.preparationTimer);
    // A new output is invalidated by stopOutput. Merely pressing play must
    // not disown an in-flight preparation for the same score and sample rate.
    const epoch = this.epoch;
    try {
      this.context ??= new AudioContext({ latencyHint: "interactive" });
      const context = this.context;
      const resumed = context.resume();
      this.contextReady ??= context.audioWorklet.addModule(this.assets.playbackWorklet).catch(error => {
        // A transient module failure must not poison every retry on this context.
        if (context === this.context) this.contextReady = undefined;
        throw error;
      });
      await Promise.all([resumed, this.contextReady, this.prepareAudio()]);
      if (epoch !== this.epoch || this.disposed) return;
      const loop: [number, number] | null =
        this.position.loopEnd > this.position.loopStart
          ? [this.position.loopStart, this.position.loopEnd]
          : null;
      this.constrainCursor();
      this.origin = loop
        ? this.position.cursor
        : this.position.cursor >= this.duration
          ? 0
          : this.position.cursor;
      const client = this.getClient();
      await client.call({
        type: "start",
        playback: {
          position: this.origin,
          speed: this.speed,
          loop,
          metronome: this.metronome,
          countIn,
          sampleRate: context.sampleRate,
        },
      });
      if (epoch !== this.epoch || this.disposed) return;
      const node = new AudioWorkletNode(context, "independent-score-pcm", {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      this.node = node;
      this.renderedFrames = 0;
      this.finished = false;
      this.credits = 3;
      this.countMilliseconds = 0;
      node.port.onmessage = (
        event: MessageEvent<{
          type: string;
          frames?: number;
          peak?: number;
          message?: string;
        }>,
      ) => {
        if (epoch !== this.epoch || node !== this.node) return;
        const message = event.data;
        if (message.type === "credit") {
          this.credits++;
          void this.pump(epoch).catch((error) => {
            if (epoch === this.epoch) this.failure(error);
          });
        } else if (message.type === "position" || message.type === "end") {
          this.renderedFrames = message.frames ?? this.renderedFrames;
          const elapsed =
            (Math.max(
              0,
              (this.renderedFrames * 1000) / context.sampleRate -
                this.countMilliseconds,
            ) *
              this.speed) /
            100;
          let cursor = this.origin + elapsed;
          if (loop && cursor >= loop[1])
            cursor = loop[0] + ((cursor - loop[0]) % (loop[1] - loop[0]));
          this.position.cursor = Math.min(this.duration, cursor);
          this.outputLevel = message.peak ?? 0;
          this.dispatchEvent(new Event("position"));
          if (message.type === "end") {
            this.position.cursor = this.duration;
            this.pause();
            this.change("播放完成");
          }
        } else if (message.type === "error")
          this.failure(new Error(message.message));
      };
      node.onprocessorerror = () => {
        if (epoch === this.epoch && node === this.node)
          this.failure(new Error("音频输出失败"));
      };
      await this.pump(epoch);
      if (epoch !== this.epoch) return;
      node.connect(context.destination);
      node.port.postMessage({ type: "begin" });
      this.rollbackPendingLoop = undefined;
      this.playing = true;
      this.change("正在播放");
    } catch (error) {
      if (epoch !== this.epoch || this.disposed) return;
      this.pause();
      throw error;
    }
  }
  private async pump(epoch: number) {
    if (this.pumpingEpoch === epoch) return;
    this.pumpingEpoch = epoch;
    try {
      while (
        this.credits > 0 &&
        !this.finished &&
        epoch === this.epoch &&
        this.node
      ) {
        this.credits--;
        const chunk = (await this.getClient().call({
          type: "render",
          frames: 4096,
        })) as PcmChunk;
        if (epoch !== this.epoch || !this.node) return;
        this.countMilliseconds = chunk.countInMilliseconds;
        this.finished = chunk.finished;
        this.node.port.postMessage({ type: "block", ...chunk }, [
          chunk.left.buffer,
          chunk.right.buffer,
        ]);
      }
    } finally {
      if (this.pumpingEpoch === epoch) this.pumpingEpoch = undefined;
    }
  }
  private failure(error: unknown) {
    this.pause();
    const value = error instanceof Error ? error : new Error(String(error));
    this.change(value.message);
    this.dispatchEvent(new CustomEvent("error", { detail: value }));
  }
  pause() {
    this.restorePendingLoop();
    this.stopOutput();
  }
  private restorePendingLoop() {
    this.rollbackPendingLoop?.();
    this.rollbackPendingLoop = undefined;
  }
  /** A live restart replaces the output but keeps the requested passage. */
  private stopOutput() {
    this.playbackRequested = false;
    this.startup = undefined;
    this.epoch++;
    clearTimeout(this.preparationTimer);
    this.playing = false;
    this.outputLevel = 0;
    this.credits = 0;
    if (this.node) {
      this.node.port.postMessage({ type: "stop" });
      this.node.port.onmessage = null;
      this.node.disconnect();
      this.node.port.close();
      this.node = undefined;
    }
    if (this.client) void this.client.call({ type: "stop" }).catch(() => {});
    this.change("已暂停");
  }
  async seek(milliseconds: number) {
    if (!Number.isFinite(milliseconds)) throw new Error("定位时间无效");
    const restart = this.playbackRequested;
    if (restart) this.stopOutput();
    this.position.cursor = Math.max(0, Math.min(this.duration, milliseconds));
    this.constrainCursor();
    this.change();
    if (restart) await this.start(false);
  }
  async releaseAudio() {
    this.pause();
    this.released = true;
    this.preparedKey = "";
    this.compiledRevision = -1;
    this.workerRevision = -1;
    this.compileRunning = undefined;
    this.preparation = undefined;
    const client = this.client;
    this.client = undefined;
    client?.destroy();
    const context = this.context;
    this.context = undefined;
    this.contextReady = undefined;
    if (context && context.state !== "closed") await context.close();
  }
  async destroy() {
    if (this.disposed) return;
    this.disposed = true;
    await this.releaseAudio();
  }
}
