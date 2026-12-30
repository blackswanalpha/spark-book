/* ============================================================
   sparkBook · src/studio/library/media.ts
   The media of the project in front, kept up to date.
   ============================================================ */
import { useEffect } from "react";
import { create } from "zustand";
import { onFileChanged } from "@bridge/events";
import { mediaList, type Media } from "@bridge/library";
import { isUnder } from "@store/explorer";
import { kindOf } from "../kinds";

/** Changes come in bursts. Read once they settle. */
const SETTLE = 500;

interface Found {
  /** Null while it is read for the first time. */
  media: Media[] | null;
  /** Why it could not be read, or null. */
  error: unknown;
}
interface Library {
  /** By project: two can be on screen, in the sidebar and in a new thread. */
  roots: Record<string, Found>;
  look: (root: string) => Promise<void>;
  /** A list that was read for another reason. */
  put: (root: string, media: Media[]) => void;
}

const NONE: Found = { media: null, error: null };

export const useLibrary = create<Library>((set, get) => {
  const keep = (root: string, found: Found) => set((s) => ({ roots: { ...s.roots, [root]: found } }));
  return {
    roots: {},
    look: async (root) => {
      try {
        get().put(root, await mediaList(root));
      } catch (error) {
        keep(root, { media: [], error });
      }
    },
    put: (root, all) => {
      const { media: was, error } = get().roots[root] ?? NONE;
      const media = all.filter((m) => kindOf(m.path));
      const same = was?.length === media.length && media.every((m, i) => m.path === was[i].path && m.modified === was[i].modified);
      if (!same || error) keep(root, { media, error: null });
    },
  };
});

/** The file at `path` as the library has it. `modified` is for one that it does not. */
export function useFile(path: string, modified: number): Media {
  const known = useLibrary((s) => Object.values(s.roots).flatMap((r) => r.media ?? []).find((m) => m.path === path));
  return known ?? { path, size: 0, modified };
}

/** The media under `root`, and what changes there. */
export function useMedia(root: string | null): Found {
  useEffect(() => {
    if (!root) return;
    const look = () => void useLibrary.getState().look(root);
    look();
    let left = false;
    let off: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void onFileChanged((ev) => {
      if (ev.kind !== "bulk" && (!isUnder(ev.path, root) || !kindOf(ev.path))) return;
      clearTimeout(timer);
      timer = setTimeout(look, SETTLE);
    }).then((un) => { if (left) un(); else off = un; });
    // Renders go to folders that nobody watches.
    window.addEventListener("focus", look);
    return () => { left = true; clearTimeout(timer); off?.(); window.removeEventListener("focus", look); };
  }, [root]);
  return useLibrary((s) => (root ? s.roots[root] : null)) ?? NONE;
}
