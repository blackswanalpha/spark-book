/* ============================================================
   sparkBook · src/editor/ImageEditor/encode.worker.ts
   Writes one picture as a file, away from the page. A PNG of a photo
   takes the webview seconds, and the page would stand still for them.
   ============================================================ */
export interface EncodeJob { pixels: ArrayBuffer; width: number; height: number; mime: string; quality: number }

/** The file, or null when this webview cannot write it here. */
export type Encoded = Blob | null;

self.onmessage = async ({ data }: MessageEvent<EncodeJob>) => {
  let file: Encoded = null;
  try {
    const canvas = new OffscreenCanvas(data.width, data.height);
    canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(data.pixels), data.width, data.height), 0, 0);
    const blob = await canvas.convertToBlob({ type: data.mime, quality: data.quality });
    if (blob.type === data.mime) file = blob;
  } catch { /* The page writes it itself. */ }
  self.postMessage(file);
};
