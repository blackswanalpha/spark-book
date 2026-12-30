/* ============================================================
   sparkBook · src/lib/picture/index.ts
   An address the engine can show a picture from, whatever its format. The
   engine goes first: some show TIFF and HEIC, and WebKitGTK no AVIF.
   ============================================================ */
import { extname, imageMime } from "@bridge/commands";
import { loadImage } from "../binary";
import { Unreadable } from "./colour";

const blobUrl = (bytes: Uint8Array, type: string) => URL.createObjectURL(new Blob([bytes as BlobPart], { type }));

const LONGEST = 90_000;

/** A picture that the engine cannot show, at its full size. Rejects with what
    is wrong in words. The caller lets go of the address. */
export function decodedUrl(bytes: Uint8Array, name: string, until?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    // One for each picture: what it took of the memory goes with it.
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const done = (go: () => void) => { clearTimeout(late); worker.terminate(); go(); };
    // A broken file can lead its reader round in circles.
    const late = setTimeout(() => done(() => reject(new Unreadable())), LONGEST);
    until?.addEventListener("abort", () => done(() => reject(new Unreadable())));
    worker.onmessage = ({ data }: MessageEvent<{ file?: Uint8Array; why?: string }>) => done(() => (data.file
      ? resolve(blobUrl(data.file, "image/bmp"))
      : reject(new Error(data.why))));
    worker.onerror = () => done(() => reject(new Unreadable()));
    worker.postMessage({ bytes, ending: extname(name) });
  });
}

export async function pictureUrl(bytes: Uint8Array, name: string): Promise<string> {
  const url = blobUrl(bytes, imageMime(name));
  try {
    await loadImage(url);
    return url;
  } catch {
    URL.revokeObjectURL(url);
    return decodedUrl(bytes, name);
  }
}
