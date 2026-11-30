import { compilePerformance } from "./performance.ts";
import { PerformanceDocumentReplica } from "./performance-document.ts";
import { IndependentSynthesizer } from "./synthesis.ts";
import type {
  AudioEnvelope,
  AudioReply,
  AudioResponse,
} from "./audio-protocol.ts";

const synth = new IndependentSynthesizer();
const document = new PerformanceDocumentReplica();
let serial = Promise.resolve();
self.addEventListener("message", (message: MessageEvent<AudioEnvelope>) => {
  const { id, request } = message.data;
  // Cancellation must interrupt downloads even while the serial queue is awaiting them.
  if (
    request.type === "stop" ||
    request.type === "release" ||
    request.type === "compile"
  )
    synth.cancelPreparation();
  serial = serial.then(async () => {
    try {
      let result: AudioResponse = null;
      if (request.type === "compile") {
        if (!document.apply(request)) result = { type: "snapshotRequired" };
        else {
          const plan = compilePerformance(document.song!);
          synth.setPlan(plan);
          const { events, ...timeline } = plan;
          void events;
          result = {
            type: "compiled",
            session: request.session,
            revision: request.revision,
            plan: timeline,
          };
        }
      } else if (request.type === "prepare")
        await synth.prepare(request.configuration, request.sampleRate);
      else if (request.type === "start") await synth.start(request.playback);
      else if (request.type === "render") result = synth.render(request.frames);
      else if (request.type === "release") synth.release();
      else synth.stop();
      const reply: AudioReply = { id, result };
      if (result && "left" in result)
        self.postMessage(reply, {
          transfer: [result.left.buffer, result.right.buffer],
        });
      else self.postMessage(reply);
    } catch (error) {
      const reply: AudioReply = {
        id,
        error: error instanceof Error ? error.message : String(error),
      };
      self.postMessage(reply);
    }
  });
});
