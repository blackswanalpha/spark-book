/* ============================================================
   sparkBook · src/studio/stage/version.ts
   Goes up each time a file was written, once it is written to the end.
   Counted for the file and not for who shows it: an address with the same
   number brings back the old picture.
   ============================================================ */
import { useEffect } from "react";
import { create } from "zustand";
import { stat } from "@bridge/commands";
import { onFileChanged } from "@bridge/events";
import { isUnder } from "@store/explorer";

const SETTLE = 350;

const useVersions = create<Record<string, number>>(() => ({}));
/** When each was last written, as far as is known. */
const times = new Map<string, string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** What is on screen, and how often. */
const shown = new Map<string, number>();
/** Files that one is made of besides itself. */
const parts = new Map<string, string[]>();

const up = (path: string) => useVersions.setState((s) => ({ [path]: (s[path] ?? 0) + 1 }));

/** Say what `path` is made of, so that it is new when one of those is. */
export const madeOf = (path: string, files: string[]) => void parts.set(path, files);

async function look(path: string, changed: boolean): Promise<void> {
  const mtime = await stat(path).then((s) => s.mtime, () => null);
  const was = times.get(path);
  if (mtime) times.set(path, mtime);
  if (changed || (mtime && was && mtime !== was)) up(path);
}

/** Ask the disk about what is on screen: nobody watches folders for output. */
export const lookAgain = () => { for (const path of shown.keys()) void look(path, false); };

let hears = false;
function hear() {
  if (hears) return;
  hears = true;
  void onFileChanged((ev) => {
    if (ev.kind === "removed") return;
    for (const path of Object.keys(useVersions.getState())) {
      const files = [path, ...(parts.get(path) ?? [])];
      if (ev.kind === "bulk" ? !isUnder(path, ev.path) : !files.includes(ev.path)) continue;
      clearTimeout(timers.get(path));
      timers.set(path, setTimeout(() => void look(path, true), SETTLE));
    }
  });
  window.addEventListener("focus", lookAgain);
}

export function useVersion(path: string | null): number {
  useEffect(() => {
    if (!path) return;
    hear();
    if (!(path in useVersions.getState())) useVersions.setState({ [path]: 0 });
    shown.set(path, (shown.get(path) ?? 0) + 1);
    void look(path, false);
    return () => { const n = shown.get(path)! - 1; if (n) shown.set(path, n); else shown.delete(path); };
  }, [path]);
  return useVersions((s) => (path ? s[path] ?? 0 : 0));
}
