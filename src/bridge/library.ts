/* ============================================================
   sparkBook · src/bridge/library.ts
   Typed bridge to the media of a project (src-tauri/src/library.rs) and
   to the takes kept of a file (src-tauri/src/takes.rs). In a browser tab
   both work over the files in memory.
   ============================================================ */
import { invoke } from "@tauri-apps/api/core";
import { isTauri, listProjectFiles, readFileBase64, stat, writeFileBase64 } from "@bridge/commands";

export interface Media { path: string; size: number; /** Epoch ms. */ modified: number }
export interface Take { id: string; /** Where it can be looked at. */ path: string; /** Epoch ms. */ at: number; size: number; /** The file is still the same as this. */ current: boolean }

/** The media under `root`, what was written last first. */
export async function mediaList(root: string): Promise<Media[]> {
  if (isTauri) return invoke<Media[]>("media_list", { root });
  const { files } = await listProjectFiles(root);
  const base = root.replace(/\/$/, "");
  const all = await Promise.all(files.map(async (f) => {
    const s = await stat(`${base}/${f}`);
    return { path: `${base}/${f}`, size: s.size, modified: Date.parse(s.mtime) || 0 };
  }));
  return all.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path));
}

const kept = new Map<string, Take[]>();

/** Keep `path` as it is now. Null when it is too large, or when there is no
    room. `withFiles` are those that the same message is about, itself among
    them, and none of them goes to make room. Without it this is the result of
    a turn, which pushes out only what is old. */
export async function takeKeep(path: string, withFiles?: string[]): Promise<Take | null> {
  if (isTauri) return invoke<Take | null>("take_keep", { path, with: withFiles });
  const bytes = await readFileBase64(path);
  const takes = kept.get(path) ?? [];
  if (takes[0] && (await readFileBase64(takes[0].path)) === bytes) return takes[0];
  const at = Math.max(Date.now(), (takes[0]?.at ?? 0) + 1);
  const id = `${at}.${path.split(".").pop()}`;
  const take = { id, path: `/.takes/${id}`, at, size: bytes.length, current: true };
  await writeFileBase64(take.path, bytes);
  kept.set(path, [take, ...takes]);
  return take;
}

/** The takes of `path`, latest first. */
export async function takeList(path: string): Promise<Take[]> {
  if (isTauri) return invoke<Take[]>("take_list", { path });
  const now = await readFileBase64(path).catch(() => null);
  return Promise.all((kept.get(path) ?? []).map(async (t, i) => ({ ...t, current: i === 0 && (await readFileBase64(t.path)) === now })));
}

/** Put a take back. What is there now is kept first. */
export async function takeRestore(path: string, id: string): Promise<void> {
  if (isTauri) return invoke("take_restore", { path, id });
  const take = kept.get(path)?.find((t) => t.id === id);
  if (!take) throw new Error("This version is no longer kept.");
  const bytes = await readFileBase64(take.path);
  await takeKeep(path);
  await writeFileBase64(path, bytes);
}
