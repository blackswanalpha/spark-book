/* ============================================================
   sparkBook · src/editor/shared/text/pictures.ts

   Pictures a Markdown document shows: where the webview can load one
   from, and keeping one that is pasted or dropped. A kept picture goes
   to `images/` beside the document, so the two can move together.
   ============================================================ */
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  deletePath, extname, imageMime, isTauri, joinPath, mediaAllow, mkdir, readFileBase64, writeFileBase64,
} from "@bridge/commands";
import { base64ToObjectUrl, bytesToBase64 } from "@lib/binary";
import { createNew, isPicture, relativeTo } from "@editor/Storyboard/frames";

export { isPicture };

const urls = new Map<string, Promise<string>>();

const readWhole = async (path: string) => base64ToObjectUrl(await readFileBase64(path), imageMime(path));

async function load(path: string): Promise<string> {
  if (!isTauri) return readWhole(path);
  await mediaAllow(path);
  // The same address would show the cached picture after the file changed.
  return `${convertFileSrc(path)}?t=${Date.now()}`;
}

/** Look every picture up again: it may have been edited in another tab. */
export const forgetPictures = (): void => urls.clear();

/** Shows the picture at `path` in `img`. The engine can refuse the
    streamed address of a file that it would show from memory. */
export async function showPicture(img: HTMLImageElement, path: string): Promise<void> {
  const url = await pictureUrl(path);
  img.addEventListener("error", () => {
    if (!url.startsWith("blob:")) readWhole(path).then((whole) => { img.src = whole; }, () => {});
  }, { once: true });
  img.src = url;
}

/** An address the webview can load the picture at `path` from. */
function pictureUrl(path: string): Promise<string> {
  let url = urls.get(path);
  if (!url) {
    url = load(path);
    urls.set(path, url);
    url.catch(() => urls.delete(path));
  }
  return url;
}

/** The picture a paste or a drop brings, or null when it brings text. A
    word processor sends a picture of the text along with it. */
export function pictureIn(data: DataTransfer | null): File | null {
  if (!data || data.getData("text/plain")) return null;
  return [...data.files].find((f) => f.type.startsWith("image/")) ?? null;
}

const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "") || "/";
const stemOf = (name: string) => name.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, "");

/** Markdown that shows (`!`) or opens the file at `path`. */
export function markdownLink(docPath: string, path: string): string {
  const address = relativeTo(docPath, path).split("/").map(encodeURIComponent).join("/").replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
  const name = (isPicture(path) ? stemOf(path) : path.split(/[\\/]/).pop()!).replace(/[[\]\\]/g, "");
  return `${isPicture(path) ? "!" : ""}[${name}](${address})`;
}

async function keep(docPath: string, name: string, ext: string, base64: string): Promise<string> {
  const folder = joinPath(folderOf(docPath), "images");
  await mkdir(folder);
  const path = await createNew(folder, stemOf(name).replace(/[<>:"|?*\p{Cc}]+/gu, "-") || "image", ext);
  try {
    await writeFileBase64(path, base64);
  } catch (e) {
    await deletePath(path, true).catch(() => {});
    throw e;
  }
  return markdownLink(docPath, path);
}

const EXTENSION_OF: Record<string, string> = { "image/jpeg": "jpg", "image/svg+xml": "svg" };

/** Saves a picture that has no file yet. Returns Markdown that shows it. */
export async function keepPicture(docPath: string, file: File): Promise<string> {
  const ext = isPicture(file.name) ? extname(file.name) : EXTENSION_OF[file.type] ?? file.type.replace(/^image\//, "");
  return keep(docPath, file.name, ext, bytesToBase64(new Uint8Array(await file.arrayBuffer())));
}

/** Markdown for a file on disk. A picture from outside the project is
    copied in first. */
export async function linkFile(docPath: string, path: string, root: string | null): Promise<string> {
  const homes = [folderOf(docPath), ...(root ? [root] : [])].map((home) => `${home.replace(/[\\/]+$/, "")}/`);
  const at = path.replaceAll("\\", "/");
  if (!isPicture(path) || homes.some((home) => at.startsWith(home.replaceAll("\\", "/")))) return markdownLink(docPath, path);
  return keep(docPath, path, extname(path), await readFileBase64(path));
}
