/* ============================================================
   sparkBook · src/studio/takes.ts
   The versions kept of a file, and the one that is compared with it.
   ============================================================ */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { announceChange } from "@bridge/events";
import { hostErrorMessage } from "@bridge/checkpoint";
import { takeKeep, takeList, takeRestore, type Take } from "@bridge/library";
import { isUnder } from "@store/explorer";
import { useThreads } from "@store/threads";
import { nameOf } from "./kinds";
import { partsOf } from "./stage/parts";
import { useVersion } from "./stage/version";

interface Takes {
  /** Goes up when the takes of a file may have changed. */
  looks: Record<string, number>;
  comparing: { path: string; take: Take } | null;
  changed: (paths: string[]) => void;
  compare: (path: string, take: Take) => void;
  close: () => void;
}

export const useTakes = create<Takes>((set) => ({
  looks: {},
  comparing: null,
  changed: (paths) => set((s) => ({ looks: { ...s.looks, ...Object.fromEntries(paths.map((p) => [p, (s.looks[p] ?? 0) + 1])) } })),
  compare: (path, take) => set({ comparing: { path, take } }),
  close: () => set({ comparing: null }),
}));

const NONE: Take[] = [];

/** What `path` was before, latest first. */
export function useTakesOf(path: string | null): Take[] {
  const look = useTakes((s) => (path ? s.looks[path] ?? 0 : 0));
  // What was the file itself is an earlier version once another is written.
  const version = useVersion(path);
  const [found, setFound] = useState<{ path: string; takes: Take[] } | null>(null);
  useEffect(() => {
    if (!path) return;
    let gone = false;
    takeList(path).then((all) => { if (!gone) setFound({ path, takes: all.filter((t) => !t.current) }); }, () => {});
    return () => { gone = true; };
  }, [path, look, version]);
  return found && found.path === path ? found.takes : NONE;
}

/** Keep files as they are now. Says for which that did not work, and why:
    null when one is too large or has no room. `asked` when a message is about
    them, which may push out older versions. */
export async function keepAll(paths: string[], asked: boolean): Promise<Map<string, unknown>> {
  const failed = new Map<string, unknown>();
  const all: string[] = [];
  // Parts first, so that no take of a model is older than those of its parts.
  for (const path of paths) all.push(...(await partsOf(path)), path);
  const files = [...new Set(all)];
  for (const path of files) {
    try {
      if (!(await takeKeep(path, asked ? files : undefined))) failed.set(path, null);
    } catch (e) {
      // It can be gone by now, and then there is nothing to lose.
      if ((e as { kind?: string } | null)?.kind !== "NotFound") failed.set(path, e);
    }
  }
  useTakes.getState().changed(files);
  return failed;
}

/** What a part of a model was when `take` was kept of the model. */
export async function partAt(part: string, take: Take): Promise<Take | null> {
  return (await takeList(part)).find((t) => t.at <= take.at) ?? null;
}

const atWork = (path: string) => useThreads.getState().threads
  .find((t) => (t.stand === "working" || t.stand === "waiting") && isUnder(path, t.root));

export async function goBackTo(path: string, take: Take): Promise<void> {
  const busy = atWork(path);
  if (busy) {
    window.dispatchEvent(new CustomEvent("spark:toast:info", {
      detail: { title: `${nameOf(path)} stays as it is for now`, body: `“${busy.title}” is at work in this project and could write over it. Go back when it is done, or stop it first.` },
    }));
    return;
  }
  try {
    await takeRestore(path, take.id);
    const files = [path];
    for (const part of await partsOf(path)) {
      const was = await partAt(part, take);
      if (was && !was.current) { await takeRestore(part, was.id); files.push(part); }
    }
    useTakes.getState().close();
    files.forEach(announceChange);
    useTakes.getState().changed(files);
    window.dispatchEvent(new CustomEvent("spark:toast:success", {
      detail: { title: `${nameOf(path)} is back as it was at ${clock(take.at)}`, body: "The version it replaced is kept too." },
    }));
  } catch (e) {
    window.dispatchEvent(new CustomEvent("spark:toast:error", { detail: { title: `Could not go back to that version of ${nameOf(path)}`, body: hostErrorMessage(e) } }));
  }
}

/** `14:32`, with the day when it was not today. */
export function clock(at: number, now = new Date()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${time}`;
}
