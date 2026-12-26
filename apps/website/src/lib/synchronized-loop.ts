/** Bar index in a two-bar excerpt. An unset index plays both bars. */
export type LoopBar = 0 | 1;

// Subtracting a scheduled start from the audio clock can land a few ulps
// below a downbeat. A nanosecond is far shorter than a single audio frame.
const clockTolerance = 1e-9;

export class SynchronizedLoop<Part extends string> {
  private readonly context = new AudioContext();
  private readonly abort = new AbortController();
  private loading?: Promise<AudioBuffer[]>;
  private voices: { source: AudioBufferSourceNode; gain: GainNode }[] = [];
  // A bar switch retires voices before their short fade has finished.
  private readonly connected = new Set<() => void>();
  private requested = false;
  private startTime = 0;
  private offset = 0;
  private loopLength = 0;
  private bar?: LoopBar;
  private selected: Part;
  private tracking?: { refresh(): void; stop(): void };

  constructor(
    private readonly takes: readonly Part[],
    private readonly sourceFor: (part: Part) => string,
    private readonly selection: { start: number; end: number } | 'full',
    initial: Part,
  ) {
    this.selected = initial;
  }

  async prepare() {
    const { signal } = this.abort;
    signal.throwIfAborted();
    // Resume inside the user's click, before awaiting network or decoding work.
    this.requested = true;
    const unlocked = this.context.resume();
    this.loading ??= Promise.all(this.takes.map(async version => {
      const response = await fetch(this.sourceFor(version), { signal });
      signal.throwIfAborted();
      if (!response.ok) throw new Error('Could not load the score audio');
      const bytes = await response.arrayBuffer();
      signal.throwIfAborted();
      return this.context.decodeAudioData(bytes);
    })).catch((error: unknown) => {
      this.loading = undefined;
      throw error;
    });
    const [buffers] = await Promise.all([this.loading, unlocked]);
    signal.throwIfAborted();
    return buffers;
  }

  select(part: Part) {
    if (part === this.selected) return;
    this.selected = part;
    const when = Math.max(this.startTime, this.context.currentTime);
    this.voices.forEach(({ gain }, index) => {
      gain.gain.setTargetAtTime(this.takes[index] === part ? 1 : 0, when, .004);
    });
  }

  focusBar(bar?: LoopBar) {
    if (this.abort.signal.aborted || bar === this.bar) return;
    this.bar = bar;
    this.offset = 0;
    if (!this.voices.length) return;
    // Switch every take at the same downbeat, reusing the decoded recordings.
    const buffers = this.voices.map(({ source }) => source.buffer!);
    const when = this.context.currentTime + .015;
    this.fadeOut(when, .004);
    this.schedule(buffers, when);
    this.tracking?.refresh();
  }

  start(buffers: AudioBuffer[]) {
    this.schedule(buffers, this.context.currentTime + .015);
  }

  private schedule(buffers: AudioBuffer[], when: number) {
    this.abort.signal.throwIfAborted();
    const first = buffers[0];
    if (!first || buffers.length !== this.takes.length) throw new Error('Incomplete score audio');
    // For full recordings follow the decoded frame count, including device resampling.
    if (this.selection === 'full' && (!first.length || buffers.some(buffer => buffer.length !== first.length))) {
      throw new Error('Mismatched score recordings');
    }
    const selection = this.selection === 'full' ? { start: 0, end: first.duration } : this.selection;
    if (!(selection.start >= 0 && selection.end > selection.start) ||
      buffers.some(buffer => !Number.isFinite(buffer.duration) || buffer.duration < selection.end)) {
      throw new Error('Incomplete score audio');
    }
    if (this.voices.length) return;
    const duration = selection.end - selection.start;
    const start = selection.start + (this.bar === 1 ? duration / 2 : 0);
    const end = this.bar === 0 ? selection.start + duration / 2 : selection.end;
    this.loopLength = end - start;
    this.requested = true;
    // All takes run on one sample clock. Changing the mix never seeks or restarts a take.
    this.startTime = when;
    try {
      for (const [index, buffer] of buffers.entries()) {
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.loopStart = start;
        source.loopEnd = end;
        const gain = this.context.createGain();
        gain.gain.value = 0;
        gain.gain.setTargetAtTime(this.takes[index] === this.selected ? 1 : 0, this.startTime, .004);
        const disconnect = () => {
          if (!this.connected.delete(disconnect)) return false;
          source.onended = null;
          source.disconnect();
          gain.disconnect();
          return true;
        };
        this.connected.add(disconnect);
        source.onended = () => {
          if (!disconnect()) return;
          // A quick bar change can leave multiple generations fading together.
          // Suspend only when all are silent and no new resume is in flight.
          if (!this.connected.size && !this.requested && !this.abort.signal.aborted)
            void this.context.suspend().catch(() => {});
        };
        try {
          source.connect(gain).connect(this.context.destination);
          source.start(this.startTime, start + this.offset);
        } catch (error) {
          disconnect();
          throw error;
        }
        this.voices.push({ source, gain });
      }
    } catch (error) {
      this.pause();
      throw error;
    }
  }

  private positionAt(now: number) {
    const elapsed = Math.max(0, now - this.startTime);
    const position = (this.offset + elapsed) % this.loopLength;
    return position < clockTolerance || this.loopLength - position < clockTolerance ? 0 : position;
  }

  // The timer only wakes the view. Read the audio clock again on every beat
  // so switching takes or a late timer never shifts the score away from the sound.
  watchSteps(count: number, onStep: (step: number) => void) {
    this.tracking?.stop();
    if (!this.voices.length || !Number.isInteger(count) || count < 1) return;
    let timer: ReturnType<typeof setTimeout>;
    let previous = -1;
    const update = () => {
      const excerptLength = this.bar === undefined ? this.loopLength : this.loopLength * 2;
      const stepLength = excerptLength / count;
      const now = this.context.currentTime;
      const local = this.positionAt(now);
      const position = local + (this.bar === 1 ? this.loopLength : 0);
      const step = Math.min(count - 1, Math.floor((position + clockTolerance) / stepLength));
      const delay = Math.min((step + 1) * stepLength - position, this.loopLength - local)
        + Math.max(0, this.startTime - now);
      timer = setTimeout(update, Math.max(16, Math.ceil(delay * 1000)));
      if (step !== previous) onStep(step);
      previous = step;
    };
    const stop = () => {
      clearTimeout(timer);
      if (this.tracking?.stop === stop) this.tracking = undefined;
    };
    this.tracking = { stop, refresh() { clearTimeout(timer); update(); } };
    update();
    return stop;
  }

  pause() {
    this.requested = false;
    this.tracking?.stop();
    if (!this.voices.length) return;
    const now = this.context.currentTime;
    this.offset = this.positionAt(now);
    this.fadeOut(now, .003);
  }

  private fadeOut(now: number, release: number) {
    for (const { source, gain } of this.voices) {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, release);
      source.stop(now + .02);
    }
    this.voices = [];
  }

  dispose() {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    this.loading = undefined;
    this.pause();
    // Closing a context can stop its clock before pending ends are delivered.
    for (const disconnect of this.connected) disconnect();
    void this.context.close().catch(() => {});
  }
}
