/** Independent bounded PCM sink. The producer is driven by consumed-buffer credits. */
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(
  name: string,
  processor: typeof AudioWorkletProcessor,
): void;
interface Block {
  left: Float32Array;
  right: Float32Array;
  finished: boolean;
}
class IndependentPcmSink extends AudioWorkletProcessor {
  private blocks: Block[] = [];
  private offset = 0;
  private frames = 0;
  private report = 0;
  private audible = false;
  private enabled = false;
  private stopped = false;
  private gain = 1;
  constructor() {
    super();
    this.port.onmessage = (
      event: MessageEvent<{ type: string } & Partial<Block>>,
    ) => {
      const message = event.data;
      if (message.type === "block" && message.left && message.right) {
        if (this.blocks.length >= 4) {
          this.port.postMessage({ type: "error", message: "PCM 队列已满" });
          return;
        }
        this.blocks.push({
          left: message.left,
          right: message.right,
          finished: !!message.finished,
        });
      } else if (message.type === "begin") this.enabled = true;
      else if (message.type === "stop") {
        this.stopped = true;
        this.blocks = [];
      }
    };
  }
  process(_input: Float32Array[][], output: Float32Array[][]) {
    if (this.stopped) return false;
    const channels = output[0];
    if (!channels?.length || !this.enabled) return true;
    if (!this.blocks.length) {
      // Underflow outputs silence. Publish the transition once without
      // advancing the musical clock or requesting another block.
      if (this.audible) {
        this.port.postMessage({ type: "position", frames: this.frames, peak: 0 });
        this.audible = false;
      }
      return true;
    }
    let peak = 0;
    for (let i = 0; i < channels[0].length; i++) {
      const block = this.blocks[0];
      if (!block) break;
      if (block.finished && !block.left.length) {
        this.blocks.shift();
        this.port.postMessage({ type: "end", frames: this.frames });
        this.enabled = false;
        break;
      }
      const l = block.left[this.offset] ?? 0,
        r = block.right[this.offset] ?? l;
      const magnitude = Math.max(Math.abs(l), Math.abs(r));
      const target = magnitude > 0.95 ? 0.95 / magnitude : 1;
      this.gain =
        target < this.gain
          ? target
          : Math.min(target, this.gain + (1 - this.gain) / (sampleRate * 0.1));
      channels[0][i] = l * this.gain;
      if (channels[1]) channels[1][i] = r * this.gain;
      peak = Math.max(
        peak,
        Math.abs(channels[0][i]),
        Math.abs(channels[1]?.[i] ?? 0),
      );
      this.offset++;
      this.frames++;
      this.report++;
      if (this.offset === block.left.length) {
        this.blocks.shift();
        this.offset = 0;
        if (block.finished) {
          this.port.postMessage({ type: "end", frames: this.frames });
          this.enabled = false;
          break;
        } else this.port.postMessage({ type: "credit" });
      }
    }
    if (this.enabled && this.report >= 1024) {
      this.port.postMessage({ type: "position", frames: this.frames, peak });
      this.audible = peak > 0;
      this.report = 0;
    }
    return true;
  }
}
registerProcessor("independent-score-pcm", IndependentPcmSink);
export {};
