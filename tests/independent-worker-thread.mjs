import { parentPort, workerData } from "node:worker_threads";

// Run the actual Worker dependency graph in an isolated thread. These browser
// globals intentionally let third-party modules detect the Worker environment;
// importing the default alphaTab entry would register its unrelated protocols.
const listeners = [];
globalThis.WorkerGlobalScope = class {};
globalThis.self = globalThis;
globalThis.addEventListener = (type, listener) => {
  if (type === "message") listeners.push(listener);
};
globalThis.postMessage = (message, options) =>
  parentPort.postMessage(message, options?.transfer ?? []);

await import(workerData.entry);
parentPort.on("message", (data) => {
  const event = { data };
  for (const listener of listeners) listener(event);
  globalThis.onmessage?.(event);
});
parentPort.postMessage({ ready: true, listeners: listeners.length });
