/* sparkBook · src/editor/MediaPlayer/paths.ts
   Paths of files that stand beside the one being played. */
import { basename } from "@store/documents";

/** Parent directory of `path`, keeping the separator style of the input. */
export function dirOf(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (i < 0) return ".";
  if (i === 0) return path[0];
  const dir = path.slice(0, i);
  return /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir;
}

export function sibling(path: string, name: string): string {
  const dir = dirOf(path);
  const sep = path.includes("\\") && !path.includes("/") ? "\\" : "/";
  return dir.endsWith(sep) ? `${dir}${name}` : `${dir}${sep}${name}`;
}

/** `path` as seen from the folder of `beside`: its name when it is in there. */
export function fromFolderOf(path: string, beside: string | null): string {
  return beside && dirOf(path) === dirOf(beside) ? basename(path) : path;
}
