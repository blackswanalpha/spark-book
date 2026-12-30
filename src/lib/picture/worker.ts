/* sparkBook · src/lib/picture/worker.ts · decode.ts, off the page. */
import { Unreadable } from "./colour";
import { decodePicture, toBmp } from "./decode";

self.onmessage = async ({ data: { bytes, ending } }: MessageEvent<{ bytes: Uint8Array; ending: string }>) => {
  try {
    const file = toBmp(await decodePicture(bytes, ending));
    self.postMessage({ file }, { transfer: [file.buffer] });
  } catch (e) {
    // What a library says is for its makers.
    self.postMessage({ why: (e instanceof Unreadable ? e : new Unreadable()).message });
  }
};
