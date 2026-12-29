/* ============================================================
   sparkBook · src/editor/Storyboard/frames.ts
   Pictures of a storyboard: finding, showing and saving them, and
   writing new files next to the storyboard under names that are free.
   ============================================================ */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  createFile, deletePath, extname, imageMime, isTauri, joinPath, mediaAllow, mkdir, readFileBase64,
  writeFileBase64, IMAGE_EXTENSIONS,
} from "@bridge/commands";
import type { FileChangeEvent } from "@bridge/events";
import { base64ToObjectUrl, bytesToBase64 } from "@lib/binary";
import { resolveFrom } from "../shared/text/links";

export const PICTURE_EXTENSIONS: string[] = [...IMAGE_EXTENSIONS, "svg"];
export const isPicture = (path: string) => PICTURE_EXTENSIONS.includes(extname(path));

/* ---------- Paths ---------- */

const REMOTE = /^(https?:|data:)/i;
export const isRemote = (frame: string) => REMOTE.test(frame);

/** Where the picture named in the file is, or null while an unsaved
    storyboard has no folder to look in. */
export function framePath(docPath: string | null, frame: string): string | null {
  if (!frame || isRemote(frame)) return null;
  return docPath ? resolveFrom(docPath, frame) : null;
}

const parts = (path: string) => path.split(/[\\/]+/).filter(Boolean);
const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "") || "/";

const isWithin = (folder: string, path: string) => {
  const outer = parts(folder);
  return outer.every((p, i) => parts(path)[i] === p);
};

/** `path` as a storyboard at `docPath` writes it. */
export function relativeTo(docPath: string, path: string): string {
  const from = parts(folderOf(docPath));
  const to = parts(path);
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...from.slice(same).map(() => ".."), ...to.slice(same)].join("/");
}

/* ---------- Showing ---------- */

interface Picture { url: string | null; missing: boolean }

const pictures = new Map<string, Picture>();
const watching = new Set<() => void>();
const NOTHING: Picture = { url: null, missing: false };

function show(path: string, picture: Picture) {
  const old = pictures.get(path)?.url;
  if (old?.startsWith("blob:")) URL.revokeObjectURL(old);
  pictures.set(path, picture);
  watching.forEach((f) => f());
}

const fromBytes = async (path: string) => base64ToObjectUrl(await readFileBase64(path), imageMime(path));

/** Loads a picture. One already on screen stays there until it has. */
async function load(path: string): Promise<void> {
  const before = pictures.get(path);
  if (!before) pictures.set(path, NOTHING);
  try {
    if (isTauri) {
      await mediaAllow(path);
      // The same address would show the cached picture after it changed.
      show(path, { url: `${convertFileSrc(path)}?t=${Date.now()}`, missing: false });
    } else {
      show(path, { url: await fromBytes(path), missing: false });
    }
  } catch {
    show(path, { url: null, missing: true });
  }
}

/** Reload what changed on disk, so a frame rendered again shows at once. */
export function refreshFrames(event: FileChangeEvent): void {
  const paths = event.kind === "bulk" ? [...pictures.keys()] : [event.path, event.from ?? ""];
  for (const path of paths) if (pictures.has(path)) void load(path);
}

const subscribe = (f: () => void) => {
  watching.add(f);
  return () => { watching.delete(f); };
};

export function useFrame(docPath: string | null, frame: string): Picture & { onError: () => void } {
  const path = framePath(docPath, frame);
  const picture = useSyncExternalStore(subscribe, () => (path ? pictures.get(path) ?? NOTHING : NOTHING));
  useEffect(() => { if (path && !pictures.has(path)) void load(path); }, [path]);

  /* The engine can refuse the streamed address of a file it would show
     from memory. When it refuses that too, the file is no picture. */
  const onError = useCallback(() => {
    if (!path) return;
    const lost = () => show(path, { url: null, missing: true });
    if (pictures.get(path)?.url?.startsWith("blob:")) lost();
    else fromBytes(path).then((url) => show(path, { url, missing: false }), lost);
  }, [path]);

  if (isRemote(frame)) return { url: frame, missing: false, onError };
  return { ...picture, missing: picture.missing || (!!frame && !path), onError };
}

/* ---------- Saving ---------- */

/** Creates `folder/stem.ext`, or `stem-2.ext` and so on when that is
    taken. The host refuses to create a file that exists, so two saves at
    once cannot land on one name either. */
export async function createNew(folder: string, stem: string, ext: string, text = ""): Promise<string> {
  for (let n = 1; ; n++) {
    const path = joinPath(folder, `${stem}${n > 1 ? `-${n}` : ""}.${ext}`);
    try {
      await createFile(path, text);
      return path;
    } catch (e) {
      if ((e as { kind?: string } | null)?.kind !== "AlreadyExists" || n > 999) throw e;
    }
  }
}

const slug = (text: string) => text.toLowerCase().normalize("NFKD")
  .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 48);

/** Saves a picture in `frames/` next to the storyboard. Returns how the
    storyboard names it. */
async function saveFrame(docPath: string, name: string, ext: string, base64: string): Promise<string> {
  const folder = joinPath(folderOf(docPath), "frames");
  await mkdir(folder);
  const path = await createNew(folder, slug(name) || "frame", ext);
  try {
    await writeFileBase64(path, base64);
  } catch (e) {
    await deletePath(path, true).catch(() => {});
    throw e;
  }
  return relativeTo(docPath, path);
}

const EXT_OF: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
  "image/bmp": "bmp", "image/avif": "avif", "image/svg+xml": "svg",
};

/** Keeps a pasted or dropped picture. */
export async function keepFile(docPath: string, file: File, name: string): Promise<string> {
  const ext = isPicture(file.name) ? extname(file.name) : EXT_OF[file.type];
  if (!ext) throw new Error(`${file.name || "That"} is not a picture.`);
  // The clipboard calls every picture "image.png".
  const own = /^(image)?\.?\w*$/i.test(file.name) ? "" : file.name.replace(/\.[^.]+$/, "");
  return saveFrame(docPath, own || name, ext, bytesToBase64(new Uint8Array(await file.arrayBuffer())));
}

/** Uses a picture on disk: as it is when it belongs to the project, and
    as a copy when it does not, so the project can move. */
export async function keepPath(docPath: string, path: string, root: string | null): Promise<string> {
  if (!isPicture(path)) throw new Error("Choose a PNG, JPEG, GIF, WebP, AVIF, BMP, ICO or SVG picture.");
  const homes = [folderOf(docPath), ...(root && isWithin(root, docPath) ? [root] : [])];
  if (homes.some((home) => isWithin(home, path))) return relativeTo(docPath, path);
  const stem = parts(path).pop()!.replace(/\.[^.]+$/, "");
  return saveFrame(docPath, stem, extname(path), await readFileBase64(path));
}

/** The picture on the clipboard, for a menu or a webview whose paste
    event carries none. */
export async function clipboardPicture(): Promise<File | null> {
  if (isTauri) {
    try {
      const { readImage } = await import("@tauri-apps/plugin-clipboard-manager");
      const image = await readImage();
      const [pixels, { width, height }] = await Promise.all([image.rgba(), image.size()]);
      const canvas = document.createElement("canvas");
      Object.assign(canvas, { width, height });
      canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
      if (blob) return new File([blob], "image.png", { type: "image/png" });
    } catch { /* no picture there, or no permission: try the web way */ }
  }
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => EXT_OF[t]);
      if (type) return new File([await item.getType(type)], `image.${EXT_OF[type]}`, { type });
    }
  } catch { /* nothing readable */ }
  return null;
}
