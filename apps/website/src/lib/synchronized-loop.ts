export class SynchronizedLoop<Part extends string> {
  private readonly context = new AudioContext();
  private readonly abort = new AbortController();
  private loading?: Promise<AudioBuffer[]>;
  private voices: { source: AudioBufferSourceNode; gain: GainNode }[] = [];
  private startTime = 0;
  private offset: number;
  private selected: Part;

  constructor(
    private readonly takes: readonly Part[],
    private readonly sourceFor: (part: Part) => string,
    private readonly selection: { start: number; end: number },
    initial: Part,
  ) {
    this.offset = selection.start;
    this.selected = initial;
  }

  prepare() {
    // Resume inside the user's click, before awaiting network or decoding work.
    const unlocked = this.context.resume();
    this.loading ??= Promise.all(this.takes.map(async version => {
      const response = await fetch(this.sourceFor(version), { signal: this.abort.signal });
      if (!response.ok) throw new Error('Could not load the score audio');
      return this.context.decodeAudioData(await response.arrayBuffer());
    })).catch((error: unknown) => {
      this.loading = undefined;
      throw error;
    });
    return Promise.all([this.loading, unlocked]).then(([buffers]) => buffers);
  }

  select(part: Part) {
    this.selected = part;
    const when = Math.max(this.startTime, this.context.currentTime);
    this.voices.forEach(({ gain }, index) => {
      gain.gain.setTargetAtTime(this.takes[index] === part ? 1 : 0, when, .004);
    });
  }

  start(buffers: AudioBuffer[]) {
    const { selection } = this;
    if (buffers.some(buffer => buffer.duration < selection.end)) throw new Error('Incomplete score audio');
    // All takes run on one sample clock. Changing the mix never seeks or restarts a take.
    this.startTime = this.context.currentTime + .015;
    this.voices = buffers.map((buffer, index) => {
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = selection.start;
      source.loopEnd = selection.end;
      const gain = this.context.createGain();
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(this.takes[index] === this.selected ? 1 : 0, this.startTime, .004);
      source.connect(gain).connect(this.context.destination);
      source.onended = () => { source.disconnect(); gain.disconnect(); };
      source.start(this.startTime, this.offset);
      return { source, gain };
    });
  }

  pause() {
    const { selection } = this;
    if (!this.voices.length) return;
    const now = this.context.currentTime;
    const elapsed = Math.max(0, now - this.startTime);
    this.offset = selection.start + (this.offset - selection.start + elapsed) % (selection.end - selection.start);
    for (const { source, gain } of this.voices) {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, .003);
      source.stop(now + .02);
    }
    this.voices = [];
  }

  dispose() {
    this.abort.abort();
    this.pause();
    void this.context.close().catch(() => {});
  }
}
