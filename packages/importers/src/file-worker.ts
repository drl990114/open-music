import { decodeFile } from './decode-file';
self.onmessage = async (
  event: MessageEvent<{ name: string; bytes: ArrayBuffer }>,
) => {
  try {
    self.postMessage({
      song: await decodeFile(event.data.name, event.data.bytes),
    });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
