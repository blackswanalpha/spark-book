/* ============================================================
   sparkBook · src/editor/ImageEditor/output.ts
   Which bytes belong in which file.

   The name decides the type. A canvas writes PNG, JPEG and WebP at
   most, and quietly gives PNG for anything else, so asking for a type
   is not enough to know that it was written.
   ============================================================ */
import { basename } from "@store/documents";
import { extname } from "@bridge/commands";
import { stripDataUri } from "@lib/binary";
import { compose, ctx2d, makeCanvas, type ImageDoc } from "./model";
import type { EncodeJob, Encoded } from "./encode.worker";

export const FORMATS = [
  { mime: "image/png",  label: "PNG",  exts: ["png"],         lossy: false },
  { mime: "image/jpeg", label: "JPEG", exts: ["jpg", "jpeg"], lossy: true },
  { mime: "image/webp", label: "WebP", exts: ["webp"],        lossy: true },
];

/** True when this webview's canvas really writes `mime`. */
export function canEncode(mime: string): boolean {
  return makeCanvas(1, 1).toDataURL(mime).startsWith(`data:${mime}`);
}

/** The format `name` asks for. A name with no extension asks for none, and
    gets PNG, which loses nothing. */
const formatOf = (name: string) => FORMATS.find((f) => f.exts.includes(extname(name) || "png"));

/** The type a file called `name` holds, or null when the editor cannot
    write that type. */
export function writableMime(name: string): string | null {
  const mime = formatOf(name)?.mime;
  return mime && canEncode(mime) ? mime : null;
}

/** What people call the type of `name`: "GIF", "JPEG". */
export const typeLabel = (name: string) => formatOf(name)?.label ?? extname(name).toUpperCase();

/** `name` with the extension `mime` is saved under. */
export function renamedFor(name: string, mime: string): string {
  const ext = FORMATS.find((f) => f.mime === mime)?.exts[0] ?? "png";
  return `${basename(name).replace(/\.[^.]+$/, "")}.${ext}`;
}

/** `image` flattened, as a file of type `mime` holds it. */
function flatFor(image: ImageDoc, mime: string): HTMLCanvasElement {
  const flat = makeCanvas(image.width, image.height);
  compose(image, flat);
  if (mime !== "image/jpeg") return flat;
  // JPEG has no alpha: without a matte, transparency renders black.
  const out = makeCanvas(image.width, image.height);
  const c = ctx2d(out);
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, image.width, image.height);
  c.drawImage(flat, 0, 0);
  return out;
}

/** `image` flattened and written as `mime`, in base64. Throws when the
    canvas is too large to encode or gives back another type. */
export function encodeImage(image: ImageDoc, mime: string, quality: number): string {
  const url = flatFor(image, mime).toDataURL(mime, quality);
  if (!url.startsWith(`data:${mime}`)) throw new Error(`Could not encode ${mime}`);
  return stripDataUri(url);
}

/** `encodeImage` without holding up the page. `done` gives null when this
    webview cannot do that. Null at once when it has no workers at all. */
export function encodeAside(image: ImageDoc, mime: string, quality: number): { done: Promise<string | null>; stop: () => void } | null {
  if (typeof Worker === "undefined") return null;
  const { width, height } = image;
  const pixels = ctx2d(flatFor(image, mime)).getImageData(0, 0, width, height).data.buffer as ArrayBuffer;
  const worker = new Worker(new URL("./encode.worker.ts", import.meta.url), { type: "module" });
  const done = new Promise<string | null>((resolve) => {
    worker.onerror = () => resolve(null);
    worker.onmessage = ({ data }: MessageEvent<Encoded>) => {
      if (!data) { resolve(null); return; }
      const reader = new FileReader();
      reader.onload = () => resolve(stripDataUri(String(reader.result)));
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(data);
    };
  });
  void done.then(() => worker.terminate());
  worker.postMessage({ pixels, width, height, mime, quality } satisfies EncodeJob, [pixels]);
  return { done, stop: () => worker.terminate() };
}
